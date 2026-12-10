import { PoolExhaustedError } from "@trawl/browser"
import { normalizeProxy, RequestBudget, RequestValidationError, scrape, validateSessionId } from "@trawl/tiers"
import type { FlareSolverrRequest, FlareSolverrResponse, FlareSolverrScrapeRequest } from "@trawl/types"
import { Elysia } from "elysia"
import {
  buildScrapeRequestFromFlareSolverr,
  flareSolverrError,
  scrapeWithCookieFallback,
} from "../adapters/flaresolverr"
import { type AuthContext, type AuthStore, enforceApiKey, recordApiUsage } from "../auth"
import type { CaptureStore } from "../captureStore"
import { captures } from "../captures"
import { FLARESOLVERR_COOKIE_FALLBACK } from "../config"
import { getDeps, getPool } from "../deps"
import { requestId } from "../logger"
import { type MetricsStore, metrics } from "../metrics"
import { runLoggedScrape } from "../requestLogging"
import { requestUrl, validateFlareSolverrRequest } from "../validation"

// FlareSolverr v2 compat - always open (the v2 spec has no auth header)
interface V1RouteOptions {
  runScrape?: typeof scrape
  poolReady?: () => boolean
  orchestratorDeps?: typeof getDeps
  metricsStore?: MetricsStore
  cookieFallback?: boolean
  captureStore?: CaptureStore
  authStore?: AuthStore | null
}

export function v1Route({
  runScrape = scrape,
  poolReady = () => Boolean(getPool()),
  orchestratorDeps = getDeps,
  metricsStore = metrics,
  cookieFallback = FLARESOLVERR_COOKIE_FALLBACK,
  captureStore = captures,
  authStore = null,
}: V1RouteOptions = {}) {
  return new Elysia().post("/v1", async ({ body, set, request }) => {
    const startTimestamp = Date.now()
    const id = requestId()
    let finish: (() => void) | undefined
    let scraperStarted = false
    const command = typeof body === "object" && body !== null && "cmd" in body ? body.cmd : undefined
    const sessionCommand =
      command === "sessions.create" || command === "sessions.list" || command === "sessions.destroy"
    if (!sessionCommand) set.headers["X-Trawl-Request-ID"] = id

    let authCtx: AuthContext | null = null
    if (authStore) {
      const gate = enforceApiKey({
        store: authStore,
        request,
        body,
        scope: sessionCommand ? "sessions" : "scrape",
        endpoint: "POST /v1",
        targetUrl: requestUrl(body),
        requestId: id,
      })
      if (!gate.allowed) {
        set.status = gate.status
        if (gate.headers) {
          for (const [k, v] of Object.entries(gate.headers)) set.headers[k] = v
        }
        return gate.body
      }
      authCtx = gate.auth
    }

    try {
      validateFlareSolverrRequest(body)
      const req: FlareSolverrRequest = body
      const cmd = req.cmd ?? "request.get"

      if (!["request.get", "request.post", "sessions.create", "sessions.list", "sessions.destroy"].includes(cmd)) {
        set.status = 400
        const errorBody = flareSolverrError(requestUrl(req), `Unknown cmd: ${cmd}`)
        metricsStore.record({
          requestId: id,
          source: "flaresolverr",
          url: requestUrl(req),
          durationMs: Date.now() - startTimestamp,
          statusCode: 400,
        })
        if (authStore) {
          recordApiUsage({
            store: authStore,
            auth: authCtx,
            request,
            requestId: id,
            endpoint: "POST /v1",
            targetUrl: requestUrl(req),
            statusCode: 400,
            outcome: "error",
            errorCode: "ERROR_WRONG_PARAMETERS",
            errorMessage: `Unknown cmd: ${cmd}`,
            durationMs: Date.now() - startTimestamp,
            quotaCost: 0,
            requestBody: body,
            responseBody: errorBody,
          })
        }
        return errorBody
      }

      if (!poolReady()) {
        set.status = 503
        const errorBody = flareSolverrError(requestUrl(req), "Browser pool initializing, retry in a few seconds")
        if (!sessionCommand)
          metricsStore.record({
            requestId: id,
            source: "flaresolverr",
            url: requestUrl(req),
            durationMs: Date.now() - startTimestamp,
            statusCode: 503,
          })
        if (authStore) {
          recordApiUsage({
            store: authStore,
            auth: authCtx,
            request,
            requestId: id,
            endpoint: "POST /v1",
            targetUrl: requestUrl(req),
            statusCode: 503,
            outcome: "error",
            errorCode: "ERROR_SERVICE_UNAVAILABLE",
            errorMessage: "Browser pool initializing, retry in a few seconds",
            durationMs: Date.now() - startTimestamp,
            quotaCost: 0,
            requestBody: body,
            responseBody: errorBody,
          })
        }
        return errorBody
      }

      if (cmd.startsWith("sessions.")) {
        const sessions = orchestratorDeps().sessions
        if (!sessions) throw new RequestValidationError("Browser sessions are unavailable", 503)
        const envelope = { status: "ok", message: "", startTimestamp, endTimestamp: Date.now(), version: "2.0.0" }
        let responseBody: Record<string, unknown>
        if (cmd === "sessions.create") {
          if (req.proxy !== undefined && !normalizeProxy(req.proxy))
            throw new RequestValidationError("Invalid session proxy", 400)
          const created = await sessions.create({ id: req.session, proxy: normalizeProxy(req.proxy) }, true)
          responseBody = { ...envelope, message: "Session is ready.", endTimestamp: Date.now(), session: created.id }
        } else if (cmd === "sessions.list") {
          responseBody = { ...envelope, sessions: (await sessions.list()).map((session) => session.id) }
        } else {
          validateSessionId(req.session)
          await sessions.destroy(req.session)
          responseBody = { ...envelope, message: "The session has been removed.", endTimestamp: Date.now() }
        }
        if (authStore) {
          recordApiUsage({
            store: authStore,
            auth: authCtx,
            request,
            requestId: id,
            endpoint: "POST /v1",
            targetUrl: requestUrl(req),
            statusCode: 200,
            outcome: "success",
            durationMs: Date.now() - startTimestamp,
            quotaCost: 0,
            requestBody: body,
            responseBody,
          })
        }
        return responseBody
      }

      const scrapeRequest = buildScrapeRequestFromFlareSolverr(req as FlareSolverrScrapeRequest)
      let deps = orchestratorDeps()
      const scrapeReq = req as FlareSolverrScrapeRequest
      const sessionId = scrapeReq.session
      finish = metricsStore.startRequest(id, "flaresolverr", scrapeRequest.url, scrapeRequest.method ?? "GET")
      if (!sessionId && !scrapeRequest.proxy && deps.minTier !== 4 && deps.proxyPool?.size) {
        scrapeRequest.proxy = deps.proxyPool.next(URL.parse(scrapeRequest.url)?.hostname)
        if (!scrapeRequest.proxy) throw new RequestValidationError("proxy-connection-failed", 503)
        deps = { ...deps, proxyFromPool: true }
      }
      if (sessionId) {
        const sessions = deps.sessions
        if (!sessions) throw new RequestValidationError("Browser sessions are unavailable", 503)
        const budget = new RequestBudget(scrapeRequest.maxTimeout ?? deps.defaultMaxTimeout ?? 60_000)
        try {
          await budget.run(() =>
            sessions.ensure(
              sessionId,
              scrapeReq.session_ttl_minutes ? scrapeReq.session_ttl_minutes * 60_000 : undefined,
              budget,
            ),
          )
          budget.check()
          scrapeRequest.maxTimeout = budget.remaining()
        } finally {
          budget.dispose()
        }
      }
      scraperStarted = true
      const result = await runLoggedScrape(
        "flaresolverr",
        scrapeRequest,
        deps,
        cookieFallback ? (req, deps) => scrapeWithCookieFallback(req, deps, runScrape, id) : runScrape,
        id,
        metricsStore,
        undefined,
        finish,
        captureStore,
      )
      const response: FlareSolverrResponse = {
        status: "ok",
        message: "",
        startTimestamp,
        endTimestamp: Date.now(),
        version: "2.0.0",
        solution: {
          url: result.url,
          status: result.statusCode,
          headers: {},
          ...(!scrapeReq.returnOnlyCookies ? { response: result.html } : {}),
          ...(scrapeReq.returnScreenshot ? { screenshot: result.screenshot } : {}),
          cookies: result.cookies,
          userAgent: result.userAgent,
        },
      }
      if (authStore) {
        recordApiUsage({
          store: authStore,
          auth: authCtx,
          request,
          requestId: id,
          endpoint: "POST /v1",
          targetUrl: scrapeRequest.url,
          statusCode: 200,
          outcome: "success",
          durationMs: Date.now() - startTimestamp,
          quotaCost: authCtx ? 1 : 0,
          requestBody: body,
          responseBody: response,
        })
      }
      return response
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err)
      const status =
        err instanceof RequestValidationError ? err.statusCode : err instanceof PoolExhaustedError ? 429 : 500
      const errorBody = flareSolverrError(requestUrl(body), errorMessage)
      if (authStore) {
        recordApiUsage({
          store: authStore,
          auth: authCtx,
          request,
          requestId: id,
          endpoint: "POST /v1",
          targetUrl: requestUrl(body),
          statusCode: status,
          outcome: "error",
          errorCode: err instanceof PoolExhaustedError ? "ERROR_NO_SLOT_AVAILABLE" : "ERROR_V1_FAILED",
          errorMessage,
          durationMs: Date.now() - startTimestamp,
          quotaCost: 0,
          requestBody: body,
          responseBody: errorBody,
        })
      }
      set.status = status
      if (!scraperStarted && !sessionCommand)
        metricsStore.record({
          requestId: id,
          source: "flaresolverr",
          url: requestUrl(body),
          durationMs: Date.now() - startTimestamp,
          statusCode: status,
          error: err,
        })
      return errorBody
    } finally {
      finish?.()
    }
  })
}
