import { PoolExhaustedError } from "@trawl/browser"
import {
  CAPTCHA_TYPES,
  type CaptchaType,
  normalizeProxy,
  RequestBudget,
  RequestValidationError,
  validateSessionId,
} from "@trawl/tiers"
import type { CreateBrowserSession, SessionEvalRequest } from "@trawl/types"
import { Elysia } from "elysia"
import { type AuthContext, type AuthStore, enforceApiKey, recordApiUsage } from "../auth"
import { captures } from "../captures"
import { getDeps, getPool } from "../deps"
import { requestId } from "../logger"
import { metrics } from "../metrics"
import { restrictPublicSessionRequest } from "../publicSessions"
import { recordSessionEval } from "../sessionActivity"

function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    throw new RequestValidationError("Request body must be a JSON object", 400)
  return body as Record<string, unknown>
}

function maxTimeout(body: unknown): number | undefined {
  const value = (body as { maxTimeout?: unknown }).maxTimeout
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1)
    throw new RequestValidationError("maxTimeout must be a positive number", 400)
  return value
}

function optionalText(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !value.trim())
    throw new RequestValidationError(`${name} must be a non-empty string`, 400)
  return value
}

function optionalCoordinate(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new RequestValidationError(`${name} must be a non-negative number`, 400)
  return value
}

export function sessionsRoute(deps = getDeps, poolReady: () => unknown = getPool, auth: AuthStore | null = null) {
  const sessions = (request?: Request, body?: unknown) => {
    if (request) restrictPublicSessionRequest(request, body, (id) => deps().sessions?.options(id))
    if (!poolReady()) throw new RequestValidationError("Browser pool initializing", 503)
    const manager = deps().sessions
    if (!manager) throw new RequestValidationError("Browser sessions are unavailable", 503)
    return manager
  }
  const checkAuth = (
    request: Request,
    set: { status?: number | string; headers: Record<string, string | number> },
    endpoint: string,
    body?: unknown,
    query?: Record<string, unknown>,
    id?: string,
  ): { denied: Record<string, unknown> } | { denied: null; ctx: AuthContext | null } => {
    if (!auth) return { denied: null, ctx: null }
    const gate = enforceApiKey({
      store: auth,
      request,
      body,
      query,
      scope: "sessions",
      endpoint,
      requestId: id,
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
  const sessionError = (error: unknown): { status: number; code: string; message: string; body: { error: string } } => {
    if (error instanceof RequestValidationError) {
      return {
        status: error.statusCode,
        code: "ERROR_WRONG_PARAMETERS",
        message: error.message,
        body: { error: error.message },
      }
    }
    if (error instanceof PoolExhaustedError) {
      return {
        status: 429,
        code: "ERROR_NO_SLOT_AVAILABLE",
        message: error.message,
        body: { error: error.message },
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return {
      status: 500,
      code: "ERROR_SESSION_FAILED",
      message,
      body: { error: message },
    }
  }
  const runLogged = async <T>(
    request: Request,
    set: { status?: number | string; headers: Record<string, string | number> },
    endpoint: string,
    options: {
      body?: unknown
      query?: Record<string, unknown>
      requestPayload?: unknown
      successStatus?: number
    },
    fn: () => Promise<T>,
  ): Promise<T | Record<string, unknown>> => {
    const id = requestId()
    const gate = checkAuth(request, set, endpoint, options.body, options.query, id)
    if (gate.denied) return gate.denied
    const started = Date.now()
    const loggedRequest =
      options.requestPayload !== undefined
        ? options.requestPayload
        : options.body !== undefined
          ? options.body
          : options.query && Object.keys(options.query).length > 0
            ? options.query
            : null
    const successStatus = options.successStatus ?? 200
    try {
      const response = await fn()
      if (successStatus !== 200) set.status = successStatus
      if (auth) {
        recordApiUsage({
          store: auth,
          auth: gate.ctx,
          request,
          requestId: id,
          endpoint,
          statusCode: successStatus,
          outcome: "success",
          durationMs: Date.now() - started,
          quotaCost: 0,
          requestBody: loggedRequest,
          responseBody: response,
        })
      }
      return response
    } catch (error) {
      if (auth) {
        const fail = sessionError(error)
        recordApiUsage({
          store: auth,
          auth: gate.ctx,
          request,
          requestId: id,
          endpoint,
          statusCode: fail.status,
          outcome: "error",
          errorCode: fail.code,
          errorMessage: fail.message,
          durationMs: Date.now() - started,
          quotaCost: 0,
          requestBody: loggedRequest,
          responseBody: fail.body,
        })
      }
      throw error
    }
  }
  return new Elysia()
    .onError(({ error, set }) => {
      if (error instanceof RequestValidationError || error instanceof PoolExhaustedError) {
        set.status = error instanceof RequestValidationError ? error.statusCode : 429
        return { error: error.message }
      }
      set.status = 500
      return { error: error instanceof Error ? error.message : String(error) }
    })
    .post("/sessions", ({ body, set, request }) =>
      runLogged(request, set, "POST /sessions", { body, successStatus: 201 }, async () => {
        if (typeof body !== "object" || body === null || Array.isArray(body))
          throw new RequestValidationError("Request body must be a JSON object", 400)
        const input = body as CreateBrowserSession
        if (input.id !== undefined) validateSessionId(input.id)
        for (const field of ["headful", "ignoreCertificateErrors", "keepPage", "publicOnly"] as const) {
          if (input[field] !== undefined && typeof input[field] !== "boolean")
            throw new RequestValidationError(`${field} must be a boolean`, 400)
        }
        if (input.proxy !== undefined && typeof input.proxy !== "string")
          throw new RequestValidationError("proxy must be a URL string", 400)
        if (input.proxy !== undefined && !input.proxy.trim())
          throw new RequestValidationError("proxy must not be empty", 400)
        return await sessions(request, body).create({
          id: input.id,
          proxy: normalizeProxy(input.proxy),
          headful: input.headful,
          ignoreCertificateErrors: input.ignoreCertificateErrors,
          keepPage: input.keepPage,
          publicOnly: input.publicOnly,
        })
      }),
    )
    .get("/sessions", ({ query, request, set }) =>
      runLogged(request, set, "GET /sessions", { query }, async () => ({
        sessions: await sessions(request).list(),
      })),
    )
    .post("/sessions/:id/eval", ({ params, body, request, set }) =>
      runLogged(request, set, "POST /sessions/:id/eval", { body }, async () => {
        if (typeof body !== "object" || body === null || Array.isArray(body))
          throw new RequestValidationError("Request body must be a JSON object", 400)
        const input = body as SessionEvalRequest
        if (typeof input.expression !== "string" || !input.expression.trim())
          throw new RequestValidationError("expression must be a non-empty string", 400)
        if (
          input.maxTimeout !== undefined &&
          (typeof input.maxTimeout !== "number" || !Number.isFinite(input.maxTimeout) || input.maxTimeout < 1)
        )
          throw new RequestValidationError("maxTimeout must be a positive number", 400)
        const budget = new RequestBudget(input.maxTimeout ?? deps().defaultMaxTimeout ?? 60_000)
        try {
          validateSessionId(params.id)
          let pageRequestId: string | undefined
          return {
            value: await recordSessionEval(
              metrics,
              captures,
              params.id,
              input.expression,
              () =>
                sessions(request).evaluate(params.id, input.expression, budget, (id) => {
                  pageRequestId = id
                }),
              () => pageRequestId,
            ),
          }
        } finally {
          budget.dispose()
        }
      }),
    )
    .get("/sessions/:id/cookies", ({ params, query, request, set }) =>
      runLogged(
        request,
        set,
        "GET /sessions/:id/cookies",
        { query, requestPayload: { sessionId: params.id, ...(Object.keys(query).length ? query : {}) } },
        async () => {
          const budget = new RequestBudget(deps().defaultMaxTimeout ?? 60_000)
          try {
            return { cookies: await sessions(request).cookies(params.id, budget) }
          } finally {
            budget.dispose()
          }
        },
      ),
    )
    .post("/sessions/:id/click", ({ params, body, request, set }) =>
      runLogged(request, set, "POST /sessions/:id/click", { body }, async () => {
        const input = objectBody(body) as { selector?: unknown; text?: unknown; x?: unknown; y?: unknown }
        const target = {
          selector: optionalText(input.selector, "selector"),
          text: optionalText(input.text, "text"),
          x: optionalCoordinate(input.x, "x"),
          y: optionalCoordinate(input.y, "y"),
        }
        if (!target.selector && !target.text && (target.x === undefined || target.y === undefined))
          throw new RequestValidationError("click requires selector, text, or x/y coordinates", 400)
        const budget = new RequestBudget(maxTimeout(body) ?? deps().defaultMaxTimeout ?? 30_000)
        try {
          await sessions(request).click(params.id, budget, target)
          return { status: "ok" }
        } finally {
          budget.dispose()
        }
      }),
    )
    .post("/sessions/:id/type", ({ params, body, request, set }) =>
      runLogged(request, set, "POST /sessions/:id/type", { body }, async () => {
        const input = objectBody(body) as { selector?: unknown; text?: unknown }
        const selector = optionalText(input.selector, "selector")
        if (!selector) throw new RequestValidationError("selector must be a non-empty string", 400)
        if (typeof input.text !== "string") throw new RequestValidationError("text must be a string", 400)
        const budget = new RequestBudget(maxTimeout(body) ?? deps().defaultMaxTimeout ?? 30_000)
        try {
          await sessions(request).type(params.id, budget, selector, input.text)
          return { status: "ok" }
        } finally {
          budget.dispose()
        }
      }),
    )
    .post("/sessions/:id/solveCaptchas", ({ params, body, request, set }) =>
      runLogged(request, set, "POST /sessions/:id/solveCaptchas", { body }, async () => {
        const input = (body === undefined ? {} : objectBody(body)) as { awaitTypes?: unknown }
        const known = CAPTCHA_TYPES as readonly unknown[]
        if (
          input.awaitTypes !== undefined &&
          (!Array.isArray(input.awaitTypes) || !input.awaitTypes.every((type) => known.includes(type)))
        )
          throw new RequestValidationError(`awaitTypes must be an array of: ${CAPTCHA_TYPES.join(", ")}`, 400)
        const budget = new RequestBudget(maxTimeout(input) ?? deps().defaultMaxTimeout ?? 180_000)
        try {
          const result = await sessions(request).solveCaptchas(
            params.id,
            budget,
            input.awaitTypes as CaptchaType[] | undefined,
          )
          return { attempted: result.attempted, solved: result.solved }
        } finally {
          budget.dispose()
        }
      }),
    )
    .delete("/sessions/:id", ({ params, query, request, set }) =>
      runLogged(
        request,
        set,
        "DELETE /sessions/:id",
        { query, requestPayload: { sessionId: params.id, ...(Object.keys(query).length ? query : {}) } },
        async () => {
          await sessions(request).destroy(params.id)
          return { status: "ok" }
        },
      ),
    )
}
