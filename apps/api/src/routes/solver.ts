import { randomUUID } from "node:crypto"
import { PoolExhaustedError } from "@trawl/browser"
import { RequestValidationError } from "@trawl/tiers"
import type { Cookie, SolverDiagnostics } from "@trawl/types"
import { Elysia } from "elysia"
import { type AuthContext, type AuthStore, enforceApiKey, recordApiUsage } from "../auth"
import { SOLVER_MAX_PENDING_TASKS, SOLVER_MAX_STORED_TASKS } from "../config"
import { getDeps, getPool, publicEgress, validatePublicUrl } from "../deps"
import { log, requestId, safeUrl } from "../logger"
import { type MetricsStore, metrics } from "../metrics"
import type { ProxyObserver } from "../public-egress"
import { attachSolverDiagnostics, SolverTrace, solverErrorDiagnostics } from "../solverDiagnostics"
import {
  LocalSolverError,
  type LocalSolverInput,
  type LocalTurnstileResult,
  parseLocalSolverInput,
  solveLocalClearance,
  solveLocalTurnstile,
} from "../turnstileSolver"

export interface SolverFailure {
  errorId: 1
  errorCode: string
  errorDescription: string
  requestId?: string
  diagnostics?: SolverDiagnostics
}

function failure(error: unknown): { status: number; body: SolverFailure } {
  if (error instanceof RequestValidationError)
    return {
      status: error.statusCode,
      body: { errorId: 1, errorCode: "ERROR_WRONG_PARAMETERS", errorDescription: error.message },
    }
  if (error instanceof LocalSolverError)
    return {
      status: error.statusCode,
      body: {
        errorId: 1,
        errorCode: error.code,
        errorDescription: error.message,
        diagnostics: solverErrorDiagnostics(error),
      },
    }
  if (error instanceof PoolExhaustedError)
    return {
      status: 429,
      body: {
        errorId: 1,
        errorCode: "ERROR_NO_SLOT_AVAILABLE",
        errorDescription: "The local browser pool is busy; retry shortly",
      },
    }
  return {
    status: 500,
    body: {
      errorId: 1,
      errorCode: "ERROR_CAPTCHA_UNSOLVABLE",
      errorDescription: "The local browser could not complete the solve",
    },
  }
}

type Runner = (input: LocalSolverInput, signal?: AbortSignal) => Promise<LocalTurnstileResult>

async function runLoggedSolver<T>(
  operation: "solve" | "cf_clearance",
  input: LocalSolverInput,
  run: () => Promise<T>,
  store: MetricsStore,
  method: string,
  id = requestId(),
): Promise<T> {
  const started = Date.now()
  const finish = store.startRequest(id, "solver", input.url, method)
  const kind = operation === "solve" ? "turnstile" : "cf-clearance"
  log("info", "solver", {
    event: "request.start",
    request: id,
    source: "solver",
    operation,
    method,
    target: safeUrl(input.url),
    sitekey: input.sitekey,
    action: input.action,
    hasCdata: Boolean(input.cdata),
    upstreamProxyRequested: Boolean(input.proxy),
    requestedUserAgent: input.userAgent,
    timeoutMs: input.timeout * 1000,
  })
  let failed: ReturnType<typeof failure> | undefined
  let caught: unknown
  const trace = new SolverTrace(input)
  trace.details.stage = "solver-run"
  let diagnostics = trace.details
  try {
    const result = await run()
    diagnostics = (result as { diagnostics?: SolverDiagnostics })?.diagnostics ?? trace.details
    diagnostics.stage = "complete"
    log("info", "solver", {
      event: "request.success",
      request: id,
      operation,
      totalMs: Date.now() - started,
      diagnostic: JSON.stringify(diagnostics),
    })
    return result
  } catch (error) {
    caught = error
    failed = failure(error)
    diagnostics = solverErrorDiagnostics(error) ?? trace.details
    if (!solverErrorDiagnostics(error)) trace.fail(new Error(failed.body.errorDescription))
    attachSolverDiagnostics(error, diagnostics)
    failed.body.diagnostics = diagnostics
    log("warn", "solver", {
      event: "request.failure",
      request: id,
      operation,
      totalMs: Date.now() - started,
      errorCode: failed.body.errorCode,
      statusCode: failed.status,
      failureStage: diagnostics.stage,
      reason: diagnostics.reason,
      cloudflareErrors: diagnostics.sdk?.errorCodes.join(","),
      sdkHttpStatus: diagnostics.sdk?.httpStatus,
      widgetRendered: diagnostics.widget?.rendered,
      frames: diagnostics.widget?.frameCount,
      tokenLength: diagnostics.widget?.tokenLength,
      diagnostic: JSON.stringify(diagnostics),
    })
    throw error
  } finally {
    const durationMs = Date.now() - started
    const status = !failed
      ? "success"
      : failed.body.errorCode === "ERROR_TIMEOUT"
        ? "timeout"
        : failed.status === 422 &&
            (failed.body.errorCode === "ERROR_CAPTCHA_UNSOLVABLE" ||
              failed.body.errorCode === "ERROR_CF_CLEARANCE_FAILED")
          ? "blocked"
          : "error"
    const reason = failed?.body.errorCode
    store.record({
      requestId: id,
      source: "solver",
      url: input.url,
      method,
      durationMs,
      statusCode: failed?.status ?? 200,
      error: caught,
      tier: 3,
      challenge: kind,
      attempts: [
        {
          tier: 3,
          status,
          durationMs,
          reason,
          ...(caught instanceof RequestValidationError || caught instanceof PoolExhaustedError
            ? {}
            : { captchas: [{ kind, outcome: failed ? "failed" : "solved" }] }),
        },
      ],
      diagnostics: {
        solver: diagnostics,
        operation,
        startedAt: new Date(started).toISOString(),
        challenges: [kind],
        timings: [{ tier: 3, status, durationMs, reason }],
        verification: [{ check: "engine-outcome", status: failed ? "failed" : "passed" }],
      },
    })
    finish?.()
  }
}

export interface Task {
  controller: AbortController
  done: Promise<void>
  expiresAt: number
  ownerUserId?: string
  result:
    | { errorId: 0; status: "processing" }
    | {
        errorId: 0
        status: "ready"
        solution: { token: string; userAgent: string; user_agent: string; cf_clearance?: Cookie }
        elapsed_time: number
        diagnostics?: SolverDiagnostics
      }
    | SolverFailure
}

/** Bounded, request-independent jobs. Results live for ten minutes in this process. */
export class LocalSolverTasks {
  private readonly tasks = new Map<string, Task>()
  private closed = false
  constructor(
    private readonly run: Runner,
    private readonly maxPending = 8,
    private readonly maxStored = 200,
    private readonly retentionMs = 600_000,
    private readonly store: MetricsStore = metrics,
  ) {}

  private prune() {
    for (const [id, task] of this.tasks) if (task.expiresAt <= Date.now()) this.tasks.delete(id)
  }

  create(input: LocalSolverInput, method = "POST", ownerUserId?: string): string {
    this.prune()
    if (this.closed) throw new LocalSolverError("ERROR_SERVICE_UNAVAILABLE", "Local solver is stopping", 503)
    if (
      [...this.tasks.values()].filter((task) => task.result.errorId === 0 && task.result.status === "processing")
        .length >= this.maxPending
    )
      throw new LocalSolverError("ERROR_NO_SLOT_AVAILABLE", "Too many local solver tasks are pending", 429)
    if (this.tasks.size >= this.maxStored) {
      const completed = [...this.tasks].find(
        ([, task]) => task.result.errorId !== 0 || task.result.status !== "processing",
      )
      if (completed) this.tasks.delete(completed[0])
      else throw new LocalSolverError("ERROR_NO_SLOT_AVAILABLE", "Local solver task storage is full", 429)
    }
    const id = randomUUID()
    const task: Task = {
      controller: new AbortController(),
      expiresAt: Number.POSITIVE_INFINITY,
      ownerUserId,
      result: { errorId: 0, status: "processing" },
      done: Promise.resolve(),
    }
    this.tasks.set(id, task)
    task.done = Promise.resolve()
      .then(() =>
        runLoggedSolver("solve", input, () => this.run(input, task.controller.signal), this.store, method, id),
      )
      .then((result) => {
        task.result = {
          errorId: 0,
          status: "ready",
          solution: {
            token: result.token,
            userAgent: result.user_agent,
            user_agent: result.user_agent,
            ...(result.cf_clearance ? { cf_clearance: result.cf_clearance } : {}),
          },
          elapsed_time: result.elapsed,
          ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
        }
      })
      .catch((error) => {
        task.result = { ...failure(error).body, requestId: id, diagnostics: solverErrorDiagnostics(error) }
      })
      .finally(() => {
        task.expiresAt = Date.now() + this.retentionMs
      })
    return id
  }

  result(id: unknown, viewer?: { userId: string; isAdmin: boolean }): Task["result"] {
    this.prune()
    if (typeof id !== "string" || !this.tasks.has(id))
      throw new LocalSolverError(
        "ERROR_WRONG_CAPTCHA_ID",
        "Task is missing, expired, or was lost during a service restart",
        404,
      )
    const task = this.tasks.get(id) as Task
    if (viewer && task.ownerUserId && task.ownerUserId !== viewer.userId && !viewer.isAdmin) {
      throw new LocalSolverError(
        "ERROR_WRONG_CAPTCHA_ID",
        "Task is missing, expired, or was lost during a service restart",
        404,
      )
    }
    return task.result
  }

  async close(): Promise<void> {
    this.closed = true
    for (const task of this.tasks.values()) task.controller.abort()
    await Promise.allSettled([...this.tasks.values()].map((task) => task.done))
    this.tasks.clear()
  }
}

const localDeps = {
  browser: () => {
    if (!getPool()) throw new LocalSolverError("ERROR_SERVICE_UNAVAILABLE", "Browser pool is initializing", 503)
    return getDeps()
  },
  validateUrl: validatePublicUrl,
  networkProxy: (upstream?: string, observer?: ProxyObserver) => publicEgress.proxyFor(upstream, observer),
}
const runLocal: Runner = (input, signal) => solveLocalTurnstile(input, localDeps, signal)
export const localSolverTasks = new LocalSolverTasks(
  runLocal,
  SOLVER_MAX_PENDING_TASKS,
  Math.max(SOLVER_MAX_STORED_TASKS, SOLVER_MAX_PENDING_TASKS),
)

export function solverRoute(
  run: Runner = runLocal,
  tasks = localSolverTasks,
  clearance = (input: LocalSolverInput, signal?: AbortSignal) => solveLocalClearance(input, localDeps, signal),
  store: MetricsStore = metrics,
  auth: AuthStore | null = null,
) {
  const checkAuth = (
    request: Request,
    set: { status?: number | string; headers: Record<string, string | number> },
    endpoint: string,
    body?: unknown,
    query?: Record<string, unknown>,
    targetUrl?: string,
    id?: string,
    skipRateLimit = false,
  ): { denied: Record<string, unknown> } | { denied: null; ctx: AuthContext | null } => {
    if (!auth) return { denied: null, ctx: null }
    const gate = enforceApiKey({
      store: auth,
      request,
      body,
      query,
      scope: "solver",
      endpoint,
      targetUrl,
      requestId: id,
      skipRateLimit,
    })
    if (!gate.allowed) {
      set.status = gate.status
      if (gate.headers) {
        for (const [k, v] of Object.entries(gate.headers)) set.headers[k] = v
      }
      return { denied: gate.body }
    }
    return { denied: null, ctx: gate.auth }
  }

  const targetFrom = (value: unknown): string | undefined => {
    if (!value || typeof value !== "object") return undefined
    const record = value as Record<string, unknown>
    if (typeof record.url === "string") return record.url
    if (record.task && typeof record.task === "object") {
      const task = record.task as Record<string, unknown>
      if (typeof task.websiteURL === "string") return task.websiteURL
    }
    return undefined
  }

  const create = (
    body: unknown,
    method: string,
    request: Request,
    endpoint: string,
    ctx: AuthContext | null,
    id: string,
    rawRequestBody: unknown = body,
  ) => {
    const started = Date.now()
    try {
      const parsed = parseLocalSolverInput(body)
      const taskId = tasks.create(parsed, method, ctx?.user.id)
      const response = { errorId: 0, taskId }
      if (auth) {
        recordApiUsage({
          store: auth,
          auth: ctx,
          request,
          requestId: id,
          endpoint,
          targetUrl: parsed.url,
          statusCode: 200,
          outcome: "success",
          durationMs: Date.now() - started,
          quotaCost: ctx ? 1 : 0,
          requestBody: rawRequestBody,
          responseBody: response,
        })
      }
      return response
    } catch (error) {
      if (auth) {
        const fail = failure(error)
        const errorBody = { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) }
        recordApiUsage({
          store: auth,
          auth: ctx,
          request,
          requestId: id,
          endpoint,
          targetUrl: targetFrom(rawRequestBody) ?? targetFrom(body),
          statusCode: fail.status,
          outcome: "error",
          errorCode: fail.body.errorCode,
          errorMessage: fail.body.errorDescription,
          durationMs: Date.now() - started,
          quotaCost: 0,
          requestBody: rawRequestBody,
          responseBody: errorBody,
        })
      }
      throw error
    }
  }

  const clear = async (
    body: unknown,
    request: Request,
    id: string,
    endpoint: string,
    ctx: AuthContext | null,
    rawRequestBody: unknown = body,
  ) => {
    const started = Date.now()
    try {
      const input = parseLocalSolverInput(body, false)
      const result = await runLoggedSolver(
        "cf_clearance",
        input,
        () => clearance(input, request.signal),
        store,
        request.method,
        id,
      )
      const response = { errorId: 0 as const, status: "ready" as const, solution: result }
      if (auth) {
        recordApiUsage({
          store: auth,
          auth: ctx,
          request,
          requestId: id,
          endpoint,
          targetUrl: input.url,
          statusCode: 200,
          outcome: "success",
          durationMs: Date.now() - started,
          quotaCost: ctx ? 1 : 0,
          requestBody: rawRequestBody,
          responseBody: response,
        })
      }
      return response
    } catch (error) {
      if (auth) {
        const fail = failure(error)
        const errorBody = { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) }
        recordApiUsage({
          store: auth,
          auth: ctx,
          request,
          requestId: id,
          endpoint,
          targetUrl: targetFrom(rawRequestBody) ?? targetFrom(body),
          statusCode: fail.status,
          outcome: "error",
          errorCode: fail.body.errorCode,
          errorMessage: fail.body.errorDescription,
          durationMs: Date.now() - started,
          quotaCost: 0,
          requestBody: rawRequestBody,
          responseBody: errorBody,
        })
      }
      throw error
    }
  }

  return new Elysia()
    .onError(({ error, code, set }) => {
      const result = failure(
        code === "PARSE" || code === "VALIDATION"
          ? new RequestValidationError("Request body must be valid JSON", 400)
          : error,
      )
      set.status = result.status
      const id = String(set.headers["X-Trawl-Request-ID"] ?? requestId())
      set.headers["X-Trawl-Request-ID"] = id
      return { ...result.body, requestId: id, diagnostics: solverErrorDiagnostics(error) }
    })
    .post("/solve", async ({ body, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "POST /solve", body, undefined, targetFrom(body), id)
      if (gate.denied) return gate.denied
      const started = Date.now()
      try {
        const input = parseLocalSolverInput(body)
        const result = await runLoggedSolver(
          "solve",
          input,
          () => run(input, request.signal),
          store,
          request.method,
          id,
        )
        if (auth) {
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "POST /solve",
            targetUrl: input.url,
            statusCode: 200,
            outcome: "success",
            durationMs: Date.now() - started,
            quotaCost: gate.ctx ? 1 : 0,
            requestBody: body,
            responseBody: result,
          })
        }
        return result
      } catch (error) {
        if (auth) {
          const fail = failure(error)
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "POST /solve",
            targetUrl: targetFrom(body),
            statusCode: fail.status,
            outcome: "error",
            errorCode: fail.body.errorCode,
            errorMessage: fail.body.errorDescription,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: body,
            responseBody: { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) },
          })
        }
        throw error
      }
    })
    .get("/turnstile", ({ query, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "GET /turnstile", undefined, query, targetFrom(query), id)
      if (gate.denied) return gate.denied
      return create(
        { ...query, ...(query.timeout !== undefined ? { timeout: Number(query.timeout) } : {}) },
        "GET",
        request,
        "GET /turnstile",
        gate.ctx,
        id,
        query,
      )
    })
    .post("/turnstile", ({ body, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "POST /turnstile", body, undefined, targetFrom(body), id)
      if (gate.denied) return gate.denied
      return create(body, "POST", request, "POST /turnstile", gate.ctx, id, body)
    })
    .get("/result", ({ query, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "GET /result", undefined, query, undefined, id, true)
      if (gate.denied) return gate.denied
      const started = Date.now()
      const viewer = gate.ctx ? { userId: gate.ctx.user.id, isAdmin: gate.ctx.user.role === "admin" } : undefined
      try {
        const result = tasks.result(query.id, viewer)
        if (auth) {
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "GET /result",
            statusCode: 200,
            outcome: result.errorId === 0 ? "success" : "error",
            errorCode: result.errorId === 1 ? result.errorCode : null,
            errorMessage: result.errorId === 1 ? result.errorDescription : null,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: query,
            responseBody: result,
          })
        }
        return result
      } catch (error) {
        if (auth) {
          const fail = failure(error)
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "GET /result",
            statusCode: fail.status,
            outcome: "error",
            errorCode: fail.body.errorCode,
            errorMessage: fail.body.errorDescription,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: query,
            responseBody: { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) },
          })
        }
        throw error
      }
    })
    .post("/createTask", ({ body, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "POST /createTask", body, undefined, targetFrom(body), id)
      if (gate.denied) return gate.denied
      const started = Date.now()
      const task = (body as { task?: Record<string, unknown> } | null)?.task
      try {
        if (!task || !["TurnstileTaskProxyless", "TurnstileTask"].includes(String(task.type)))
          throw new RequestValidationError("task.type must be TurnstileTaskProxyless or TurnstileTask", 400)
        if (task.type === "TurnstileTask" && (typeof task.proxy !== "string" || !task.proxy))
          throw new RequestValidationError(
            "TurnstileTask requires proxy as a proxy URL; use TurnstileTaskProxyless without a proxy",
            400,
          )
      } catch (error) {
        if (auth) {
          const fail = failure(error)
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "POST /createTask",
            targetUrl: targetFrom(body),
            statusCode: fail.status,
            outcome: "error",
            errorCode: fail.body.errorCode,
            errorMessage: fail.body.errorDescription,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: body,
            responseBody: { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) },
          })
        }
        throw error
      }
      return create(
        {
          url: task.websiteURL,
          sitekey: task.websiteKey,
          action: task.action,
          cdata: task.data ?? task.cdata,
          proxy: task.proxy,
          userAgent: task.userAgent,
          user_agent: task.user_agent,
          timeout: task.timeout,
        },
        "POST",
        request,
        "POST /createTask",
        gate.ctx,
        id,
        body,
      )
    })
    .post("/getTaskResult", ({ body, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "POST /getTaskResult", body, undefined, undefined, id, true)
      if (gate.denied) return gate.denied
      const started = Date.now()
      const viewer = gate.ctx ? { userId: gate.ctx.user.id, isAdmin: gate.ctx.user.role === "admin" } : undefined
      try {
        const result = tasks.result((body as { taskId?: unknown } | null)?.taskId, viewer)
        if (auth) {
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "POST /getTaskResult",
            statusCode: 200,
            outcome: result.errorId === 0 ? "success" : "error",
            errorCode: result.errorId === 1 ? result.errorCode : null,
            errorMessage: result.errorId === 1 ? result.errorDescription : null,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: body,
            responseBody: result,
          })
        }
        return result
      } catch (error) {
        if (auth) {
          const fail = failure(error)
          recordApiUsage({
            store: auth,
            auth: gate.ctx,
            request,
            requestId: id,
            endpoint: "POST /getTaskResult",
            statusCode: fail.status,
            outcome: "error",
            errorCode: fail.body.errorCode,
            errorMessage: fail.body.errorDescription,
            durationMs: Date.now() - started,
            quotaCost: 0,
            requestBody: body,
            responseBody: { ...fail.body, requestId: id, diagnostics: solverErrorDiagnostics(error) },
          })
        }
        throw error
      }
    })
    .get("/cf_clearance", async ({ query, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "GET /cf_clearance", undefined, query, targetFrom(query), id)
      if (gate.denied) return gate.denied
      return clear(
        { ...query, ...(query.timeout !== undefined ? { timeout: Number(query.timeout) } : {}) },
        request,
        id,
        "GET /cf_clearance",
        gate.ctx,
        query,
      )
    })
    .post("/cf_clearance", async ({ body, request, set }) => {
      const id = requestId()
      set.headers["X-Trawl-Request-ID"] = id
      const gate = checkAuth(request, set, "POST /cf_clearance", body, undefined, targetFrom(body), id)
      if (gate.denied) return gate.denied
      return clear(body, request, id, "POST /cf_clearance", gate.ctx, body)
    })
}
