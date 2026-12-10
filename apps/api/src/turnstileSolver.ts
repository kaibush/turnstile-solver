import { closeTemporaryContext, newFreshContext } from "@trawl/browser"
import {
  cookieMatchesUrl,
  normalizeProxy,
  type OrchestratorDeps,
  RequestBudget,
  RequestValidationError,
  ScrapeError,
  scrape,
} from "@trawl/tiers"
import type { BrowserHandle, Cookie, SolverDiagnostics } from "@trawl/types"
import { solveTurnstile } from "../../../packages/tiers/src/solvers/turnstile"
import type { ProxyObserver } from "./public-egress"
import { SolverTrace } from "./solverDiagnostics"

type SolverPage = Parameters<typeof solveTurnstile>[0]
type SolverContext = ReturnType<SolverPage["context"]>

export interface LocalSolverInput {
  url: string
  sitekey?: string
  action?: string
  cdata?: string
  proxy?: string
  userAgent?: string
  timeout: number
}

export interface LocalTurnstileResult {
  diagnostics?: SolverDiagnostics
  token: string
  elapsed: number
  attempts: number
  user_agent: string
  cf_clearance?: Cookie
}

export interface LocalClearanceResult {
  diagnostics?: SolverDiagnostics
  cf_clearance: Cookie
  user_agent: string
  proxy?: string
}

export class LocalSolverError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 422,
  ) {
    super(message)
    this.name = "LocalSolverError"
  }
}

export function parseLocalSolverInput(body: unknown, turnstile = true): LocalSolverInput {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new RequestValidationError("Request body must be a JSON object", 400)
  const input = body as Record<string, unknown>
  if (typeof input.url !== "string" || !input.url || input.url.length > 2083)
    throw new RequestValidationError("url must be a non-empty HTTP(S) URL", 400)
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    throw new RequestValidationError("url must be an absolute HTTP(S) URL", 400)
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    throw new RequestValidationError("url must use HTTP(S) without credentials", 400)
  url.hash = ""
  const text = (name: string, maximum: number, required = false) => {
    const value = input[name]
    if (value === undefined && !required) return undefined
    if (typeof value !== "string" || !value || value.length > maximum || !/^[A-Za-z0-9_-]+$/.test(value))
      throw new RequestValidationError(
        `${name} must contain 1-${maximum} letters, numbers, underscores or hyphens`,
        400,
      )
    return value
  }
  const sitekey = turnstile ? text("sitekey", 128, true) : undefined
  const action = text("action", 32)
  const cdata = text("cdata", 255)
  const timeout = input.timeout ?? 90
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 5 || timeout > 180)
    throw new RequestValidationError("timeout must be a number of seconds between 5 and 180", 400)
  if (input.proxy !== undefined && (typeof input.proxy !== "string" || !input.proxy.trim()))
    throw new RequestValidationError("proxy must be a non-empty proxy URL", 400)
  const proxy = normalizeProxy(input.proxy)
  for (const name of ["userAgent", "user_agent"] as const) {
    const value = input[name]
    if (
      value !== undefined &&
      (typeof value !== "string" || !value.trim() || value.length > 1024 || !/^[\x20-\x7e]+$/.test(value))
    )
      throw new RequestValidationError(`${name} must contain 1-1024 printable ASCII characters`, 400)
  }
  if (input.userAgent !== undefined && input.user_agent !== undefined && input.userAgent !== input.user_agent)
    throw new RequestValidationError("userAgent and user_agent must match when both are supplied", 400)
  const userAgent = (input.userAgent ?? input.user_agent) as string | undefined
  return { url: url.href, sitekey, action, cdata, proxy, userAgent, timeout }
}

function verifyUserAgent(actual: string, expected: string | undefined, trace: SolverTrace) {
  if (!actual || (expected !== undefined && actual !== expected)) {
    trace.details.reason = "user-agent-mismatch"
    throw new LocalSolverError(
      "ERROR_USER_AGENT_MISMATCH",
      "The browser User-Agent did not match the requested identity",
    )
  }
}

function verifyNetworkUserAgent(expected: string, trace: SolverTrace) {
  for (const resource of trace.details.network)
    if (resource.userAgent && resource.statusCode && resource.statusCode >= 200 && resource.statusCode < 300)
      verifyUserAgent(resource.userAgent, expected, trace)
}

export interface LocalSolverDeps {
  browser: () => OrchestratorDeps
  validateUrl: (url: string) => Promise<unknown>
  networkProxy: (upstream?: string, observer?: ProxyObserver) => Promise<string>
}

// The requested origin is retained so Cloudflare checks the sitekey's real domain.
// Only this document is synthesized; the SDK and its challenge frames come from Cloudflare.
function widgetDocument(input: LocalSolverInput): string {
  const attribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
  return `<!doctype html><html><head><meta charset="utf-8"><title>Turnstile</title>
<script>
window.__trawlTurnstileDiagnostics = {errorCodes: [], expiredCount: 0, timeoutCount: 0};
window.trawlTurnstileError = function(code) {
  if (window.__trawlTurnstileDiagnostics.errorCodes.length < 12)
    window.__trawlTurnstileDiagnostics.errorCodes.push(String(code));
  document.documentElement.dataset.trawlCfErrors = JSON.stringify(window.__trawlTurnstileDiagnostics.errorCodes);
  if (typeof window.__trawlSolverEvent === 'function') window.__trawlSolverEvent('error', String(code)).catch(function() {});
};
window.trawlTurnstileExpired = function() { document.documentElement.dataset.trawlExpiredCount = String(++window.__trawlTurnstileDiagnostics.expiredCount); if (typeof window.__trawlSolverEvent === 'function') window.__trawlSolverEvent('expired').catch(function() {}); };
window.trawlTurnstileTimeout = function() { document.documentElement.dataset.trawlTimeoutCount = String(++window.__trawlTurnstileDiagnostics.timeoutCount); if (typeof window.__trawlSolverEvent === 'function') window.__trawlSolverEvent('timeout').catch(function() {}); };
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" onload="document.documentElement.dataset.trawlSdkState='loaded'" onerror="document.documentElement.dataset.trawlSdkState='failed'" async defer></script>
</head><body><form><div class="cf-turnstile" data-error-callback="trawlTurnstileError" data-expired-callback="trawlTurnstileExpired" data-timeout-callback="trawlTurnstileTimeout" data-sitekey="${attribute(input.sitekey ?? "")}"${input.action ? ` data-action="${attribute(input.action)}"` : ""}${input.cdata ? ` data-cdata="${attribute(input.cdata)}"` : ""}></div></form></body></html>`
}

export async function solveLocalTurnstile(
  input: LocalSolverInput,
  deps: LocalSolverDeps,
  signal?: AbortSignal,
): Promise<LocalTurnstileResult> {
  const started = Date.now()
  const budget = new RequestBudget(input.timeout * 1000, signal)
  const trace = new SolverTrace(input)
  const proxyObservation = new AbortController()
  let page: SolverPage | undefined
  let handle: BrowserHandle | undefined
  let owner: OrchestratorDeps | undefined
  let contextPromise: Promise<SolverContext> | undefined
  let cleaning: Promise<void> | undefined
  let releaseRetention: (() => void) | undefined
  const cleanup = () => {
    cleaning ??= closeTemporaryContext(contextPromise, handle?.requestBrowserReplacement)
    return cleaning
  }
  const disown = budget.own(cleanup)
  try {
    await trace.step("validate-url", () => budget.run(() => deps.validateUrl(input.url)))
    const proxy = await trace.step("proxy-setup", () =>
      budget.run(() =>
        deps.networkProxy(input.proxy, {
          onConnection: trace.observeProxy,
          signal: proxyObservation.signal,
        }),
      ),
    )
    trace.details.stage = "browser-acquire"
    owner = deps.browser()
    handle = await trace.step("browser-acquire", () =>
      budget.run(async () => {
        const acquired = await owner?.acquireBrowser(new URL(input.url).hostname, budget.remaining(), {
          signal: budget.signal,
        })
        if (!acquired) throw new LocalSolverError("ERROR_SERVICE_UNAVAILABLE", "Browser pool is unavailable", 503)
        if (budget.signal.aborted) {
          owner?.releaseBrowser(acquired)
          budget.signal.throwIfAborted()
        }
        return acquired
      }),
    )
    const browserDetails = { id: handle.id, headful: handle.headful, profileUserAgent: handle.fingerprint.userAgent }
    trace.details.browser = browserDetails
    releaseRetention = handle.retainBrowser?.()
    contextPromise = newFreshContext(handle.browser, {
      proxy,
      userAgent: input.userAgent,
      onCreated: handle.noteTemporaryContext,
      requestReplacement: handle.requestBrowserReplacement,
    }) as Promise<SolverContext>
    const context = await trace.step("context-create", () => budget.run(() => contextPromise as Promise<SolverContext>))
    const activePage = await budget.run(() => context.newPage())
    page = activePage
    trace.listen(activePage)
    const identity = await trace.step("browser-identity", async () => {
      const actual = await budget.run(() =>
        activePage.evaluate(() => ({
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })),
      )
      Object.assign(browserDetails, actual)
      verifyUserAgent(actual.userAgent, input.userAgent, trace)
      return actual
    })
    await budget.run(() => activePage.exposeFunction("__trawlSolverEvent", trace.callback))
    await activePage.route(
      (url) => url.href === input.url,
      async (route) => {
        if (route.request().isNavigationRequest() && route.request().frame() === activePage.mainFrame())
          await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: widgetDocument(input) })
        else await route.continue()
      },
    )
    await trace.step("page-load", () =>
      budget.run(() => activePage.goto(input.url, { waitUntil: "domcontentloaded", timeout: budget.remaining() })),
    )
    // The SDK is async: DOMContentLoaded does not mean it has arrived. In particular,
    // an authenticated upstream can still be negotiating its first tunnel. Start the
    // widget's render grace only after the SDK has loaded, within the request budget.
    await trace.step("sdk-load", () =>
      budget.run(async () => {
        const state = await activePage
          .waitForFunction(() => document.documentElement.dataset.trawlSdkState, undefined, {
            timeout: budget.remaining(),
          })
          .catch((error: unknown) => {
            if (error instanceof Error && error.name === "TimeoutError") {
              trace.details.reason = "sdk-load-timeout"
              throw new LocalSolverError("ERROR_TIMEOUT", "Turnstile SDK loading exceeded the request deadline", 504)
            }
            throw error
          })
        try {
          if ((await state.jsonValue()) !== "loaded") {
            trace.details.reason = "sdk-load-failed"
            throw new LocalSolverError("ERROR_SDK_LOAD_FAILED", "The Turnstile SDK could not be loaded")
          }
          trace.details.sdk ??= { loaded: true, errorCodes: [], expiredCount: 0, timeoutCount: 0 }
          trace.details.sdk.loaded = true
        } finally {
          await state.dispose().catch(() => {})
        }
      }),
    )
    await trace.step("widget-solve", async () => {
      verifyNetworkUserAgent(identity.userAgent, trace)
      const solved = await budget.run(() =>
        solveTurnstile(activePage, budget.remaining(), budget.signal, trace.observe),
      )
      if (!solved)
        throw new LocalSolverError(
          "ERROR_CAPTCHA_UNSOLVABLE",
          "The local browser could not solve this Turnstile widget",
        )
    })
    const result = await trace.step("token-read", async () => {
      const actual = await budget.run(() =>
        activePage.evaluate(() => ({
          token: document.querySelector<HTMLInputElement>('[name="cf-turnstile-response"]')?.value ?? "",
          user_agent: navigator.userAgent,
        })),
      )
      await trace.snapshot(activePage)
      verifyUserAgent(actual.user_agent, identity.userAgent, trace)
      verifyNetworkUserAgent(identity.userAgent, trace)
      if (!actual.token || actual.token.length <= 10 || actual.token.length > 65536) {
        trace.details.reason = "token-missing"
        throw new LocalSolverError("ERROR_CAPTCHA_UNSOLVABLE", "Turnstile did not return a token")
      }
      return actual
    })
    const cookie = await trace.step("clearance-read", async () => {
      const cookies = await budget.run(() => context.cookies(input.url))
      return cookies.find((entry) => entry.name === "cf_clearance" && entry.value)
    })
    trace.details.clearance = { cookieIssued: Boolean(cookie), userAgent: result.user_agent, attempts: [] }
    trace.details.stage = "complete"
    return {
      ...result,
      ...(cookie ? { cf_clearance: cookie } : {}),
      elapsed: (Date.now() - started) / 1000,
      attempts: 1,
      diagnostics: trace.details,
    }
  } catch (error) {
    if (page && !budget.signal.aborted) await trace.snapshot(page)
    if (budget.signal.aborted) {
      const timedOut = new LocalSolverError("ERROR_TIMEOUT", "Local solver deadline exceeded or request cancelled", 504)
      trace.fail(timedOut, signal?.aborted ? "request-cancelled" : "deadline-exceeded")
      throw timedOut
    }
    trace.fail(error)
    if (trace.details.reason === "proxy-authentication-failed" || trace.details.reason === "proxy-connection-failed") {
      const proxyError = new LocalSolverError(
        trace.details.reason === "proxy-authentication-failed"
          ? "ERROR_PROXY_AUTHENTICATION"
          : "ERROR_PROXY_CONNECTION_FAILED",
        trace.details.reason === "proxy-authentication-failed"
          ? "The upstream proxy rejected authentication"
          : "The proxy connection failed",
        // The selected proxy makes this solve unprocessable. Returning a gateway
        // error also lets front proxies replace our diagnostic JSON with plain text.
        422,
      )
      trace.fail(proxyError)
      throw proxyError
    }
    throw error
  } finally {
    proxyObservation.abort()
    trace.dispose()
    disown()
    await cleanup()
    releaseRetention?.()
    if (handle) owner?.releaseBrowser(handle)
    budget.dispose()
  }
}

export async function solveLocalClearance(
  input: LocalSolverInput,
  deps: LocalSolverDeps,
  signal?: AbortSignal,
): Promise<LocalClearanceResult> {
  const trace = new SolverTrace(input)
  const proxyObservation = new AbortController()
  let snapshot: { userAgent: string; platform: string; locale: string; timezone: string } | undefined
  let snapshotError: unknown
  try {
    await trace.step("validate-url", () => deps.validateUrl(input.url))
    const browser = deps.browser()
    const result = await trace.step("page-load", () =>
      scrape(
        { url: input.url, proxy: input.proxy, skipHttp: true, maxTier: 3, maxTimeout: input.timeout * 1000 },
        {
          ...browser,
          minTier: 3,
          browserUserAgent: input.userAgent,
          signal,
          externalCaptcha: undefined,
          cfClearance: undefined,
          networkProxy: (upstream) =>
            deps.networkProxy(upstream, { onConnection: trace.observeProxy, signal: proxyObservation.signal }),
          observePage: (page, tier, identity, remaining) => {
            trace.details.browser = identity
            trace.listen(page)
            const stop = browser.observePage?.(page, tier, identity, remaining)
            return () => {
              stop?.()
              trace.dispose()
            }
          },
          captureHistory: async (page, tier, remaining, screenshot) => {
            try {
              snapshot = await trace.step("browser-identity", () =>
                page.evaluate(() => ({
                  userAgent: navigator.userAgent,
                  platform: navigator.platform,
                  locale: navigator.language,
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                })),
              )
              if (trace.details.browser)
                Object.assign(trace.details.browser, {
                  userAgent: snapshot.userAgent,
                  platform: snapshot.platform,
                  locale: snapshot.locale,
                  timezone: snapshot.timezone,
                })
              await trace.snapshot(page)
            } catch (error) {
              snapshotError = error
              throw error
            }
            await browser.captureHistory?.(page, tier, remaining, screenshot)
          },
          validateOutboundUrl: async (url) => {
            await deps.validateUrl(url)
          },
        },
      ),
    )
    const cookie = result.cookies.find(
      (entry) => entry.name === "cf_clearance" && entry.value && cookieMatchesUrl(entry, new URL(input.url)),
    )
    trace.details.clearance = {
      httpStatus: result.statusCode,
      cookieIssued: Boolean(cookie),
      userAgent: result.userAgent,
      attempts: result.timings.map(({ tier, status, durationMs, reason }) => ({
        tier,
        status,
        durationMs,
        reason: reason ? trace.redact(reason) : undefined,
      })),
    }
    if (snapshotError) throw snapshotError
    verifyUserAgent(result.userAgent, input.userAgent, trace)
    if (snapshot) {
      verifyUserAgent(result.userAgent, snapshot.userAgent, trace)
      verifyNetworkUserAgent(snapshot.userAgent, trace)
    }
    if (!cookie) {
      trace.details.reason = "clearance-not-issued"
      throw new LocalSolverError("ERROR_CF_CLEARANCE_FAILED", "The target did not issue a cf_clearance cookie")
    }
    trace.details.stage = "complete"
    return {
      cf_clearance: cookie,
      user_agent: result.userAgent,
      ...(input.proxy ? { proxy: input.proxy } : {}),
      diagnostics: trace.details,
    }
  } catch (error) {
    if (error instanceof ScrapeError)
      trace.details.clearance = {
        cookieIssued: false,
        attempts: error.timings.map(({ tier, status, durationMs, reason }) => ({
          tier,
          status,
          durationMs,
          reason: reason ? trace.redact(reason) : undefined,
        })),
      }
    trace.fail(error, signal?.aborted ? "request-cancelled" : undefined)
    throw error
  } finally {
    proxyObservation.abort()
    trace.dispose()
  }
}
