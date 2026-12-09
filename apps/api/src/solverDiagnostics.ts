import { createHash } from "node:crypto"
import type { SolverDiagnostics, SolverStage } from "@trawl/types"
import type { solveTurnstile, TurnstileEvent } from "../../../packages/tiers/src/solvers/turnstile"
import { safeUrl } from "./logger"
import type { ProxyConnectionEvent } from "./public-egress"
import type { LocalSolverInput } from "./turnstileSolver"

type Page = Parameters<typeof solveTurnstile>[0]
type Response = NonNullable<Awaited<ReturnType<Page["goto"]>>>
type Request = ReturnType<Response["request"]>

const errorDetails = new WeakMap<object, SolverDiagnostics>()

export function attachSolverDiagnostics(error: unknown, details: SolverDiagnostics) {
  if (error && typeof error === "object") errorDetails.set(error, details)
}

export function solverErrorDiagnostics(error: unknown): SolverDiagnostics | undefined {
  return error && typeof error === "object" ? errorDetails.get(error) : undefined
}

export class SolverTrace {
  readonly details: SolverDiagnostics
  private readonly secrets: string[]
  private stop?: () => void
  private readonly started = performance.now()

  constructor(input: LocalSolverInput) {
    const proxy = input.proxy ? new URL(input.proxy) : undefined
    this.secrets = [input.cdata, proxy?.username, proxy?.password, ...new URL(input.url).searchParams.values()]
      .filter((value): value is string => Boolean(value))
      .flatMap((value) => {
        try {
          return [value, decodeURIComponent(value)]
        } catch {
          return [value]
        }
      })
    this.details = {
      version: 1,
      stage: "validate-url",
      input: {
        url: safeUrl(input.url),
        sitekey: input.sitekey,
        action: input.action,
        userAgent: input.userAgent,
        cdataPresent: Boolean(input.cdata),
        cdataLength: input.cdata?.length ?? 0,
        ...(input.cdata ? { cdataSha256: createHash("sha256").update(input.cdata).digest("hex") } : {}),
        timeoutMs: input.timeout * 1000,
        proxy: {
          configured: Boolean(proxy),
          ...(proxy ? { endpoint: `${proxy.protocol}//${proxy.host}` } : {}),
          hasCredentials: Boolean(proxy?.username || proxy?.password),
        },
      },
      network: [],
      console: [],
      stages: [],
    }
  }

  redact(value: string, maximum = 500): string {
    let message = value.replace(/https?:\/\/[^\s"'<>]+/gi, (url) => safeUrl(url))
    for (const secret of this.secrets) message = message.replaceAll(secret, "[redacted]")
    return message.replace(/[A-Za-z0-9_-]{64,}/g, "[opaque]").slice(0, maximum)
  }

  async step<T>(stage: SolverStage, run: () => Promise<T>): Promise<T> {
    this.details.stage = stage
    const started = performance.now()
    let status: "success" | "error" = "success"
    try {
      return await run()
    } catch (error) {
      status = "error"
      throw error
    } finally {
      this.details.stages.push({ stage, durationMs: Math.max(0, Math.round(performance.now() - started)), status })
    }
  }

  observe = (event: TurnstileEvent, frameCount?: number) => {
    this.details.widget ??= { rendered: false, frameCount: null, tokenLength: null, clicks: 0 }
    if (frameCount !== undefined && ["rendered", "verified", "clicked", "not-rendered"].includes(event))
      this.details.widget.frameCount = frameCount
    if (event === "rendered" || event === "verified") this.details.widget.rendered = true
    if (event === "clicked") this.details.widget.clicks++
    if (event === "not-rendered") this.details.reason = "widget-not-rendered"
    if (event === "timeout") this.details.reason = "widget-timeout"
    if (event === "cancelled") this.details.reason = "request-cancelled"
  }

  callback = (kind: string, value?: string) => {
    this.details.sdk ??= { loaded: true, errorCodes: [], expiredCount: 0, timeoutCount: 0 }
    this.details.sdk.loaded = true
    if (kind === "error" && value && /^[0-9]{3,8}$/.test(value) && this.details.sdk.errorCodes.length < 12)
      this.details.sdk.errorCodes.push(value)
    if (kind === "expired") this.details.sdk.expiredCount++
    if (kind === "timeout") this.details.sdk.timeoutCount++
  }

  observeProxy = (event: ProxyConnectionEvent) => {
    this.details.proxyConnections ??= []
    const connections = this.details.proxyConnections
    if (connections.length >= 24) connections.shift()
    connections.push({ ...event, message: event.message ? this.redact(event.message) : undefined })
  }

  listen(page: Page) {
    const resource = (candidate: string) => {
      try {
        const url = new URL(candidate)
        if (url.hostname !== "challenges.cloudflare.com") return
        return {
          resource: /^\/turnstile\/v0\/(?:.*\/)?api\.js$/.test(url.pathname)
            ? ("sdk" as const)
            : ("challenge" as const),
          origin: url.origin,
        }
      } catch {
        return
      }
    }
    const response = (response: Response) => {
      const item = resource(response.url())
      if (!item) return
      const statusCode = response.status()
      const headers = response.headers()
      const userAgent = typeof response.request === "function" ? response.request().headers()["user-agent"] : undefined
      const cfRay = headers["cf-ray"]
      const proxyReason = /details="upstream-(proxy-authentication-failed|proxy-connection-failed)"/.exec(
        headers["proxy-status"] ?? "",
      )?.[1]
      if (this.details.network.length < 24)
        this.details.network.push({
          ...item,
          statusCode,
          ...(userAgent ? { userAgent } : {}),
          elapsedMs: Math.max(0, Math.round(performance.now() - this.started)),
          ...(/^[a-f0-9]{16}-[A-Z]{3}$/i.test(cfRay ?? "") ? { cfRay } : {}),
          ...(proxyReason
            ? { proxyError: proxyReason as "proxy-authentication-failed" | "proxy-connection-failed" }
            : {}),
        })
      if (item.resource === "sdk") {
        this.details.sdk ??= { loaded: false, errorCodes: [], expiredCount: 0, timeoutCount: 0 }
        this.details.sdk.httpStatus = statusCode
      }
    }
    const failed = (request: Request) => {
      const item = resource(request.url())
      if (item && this.details.network.length < 24)
        this.details.network.push({
          ...item,
          error: this.redact(request.failure()?.errorText ?? "request-failed"),
          elapsedMs: Math.max(0, Math.round(performance.now() - this.started)),
        })
    }
    const consoleMessage = (message: { type(): string; text(): string }) => {
      if (!["error", "warning"].includes(message.type())) return
      const code = /Turnstile.*?(?:Error|code)\D*([0-9]{3,8})/i.exec(message.text())?.[1]
      if (code) {
        this.details.sdk ??= { loaded: false, errorCodes: [], expiredCount: 0, timeoutCount: 0 }
        this.details.sdk.loaded = true
        if (this.details.sdk.errorCodes.length < 12 && !this.details.sdk.errorCodes.includes(code))
          this.details.sdk.errorCodes.push(code)
      }
      const text = this.redact(message.text())
      if (this.details.console.some((item) => item.level === message.type() && item.message === text)) return
      if (this.details.console.length >= 16) {
        if (message.type() === "warning") return
        const warning = this.details.console.findIndex((item) => item.level === "warning")
        this.details.console.splice(Math.max(warning, 0), 1)
      }
      this.details.console.push({
        level: message.type(),
        message: text,
        elapsedMs: Math.max(0, Math.round(performance.now() - this.started)),
      })
    }
    const pageError = (error: Error) => {
      if (this.details.console.length < 16)
        this.details.console.push({
          level: "pageerror",
          message: this.redact(error.message),
          stack: error.stack ? this.redact(error.stack, 2000) : undefined,
          elapsedMs: Math.max(0, Math.round(performance.now() - this.started)),
        })
    }
    page.on("response", response)
    page.on("requestfailed", failed)
    page.on("console", consoleMessage)
    page.on("pageerror", pageError)
    this.stop = () => {
      page.off("response", response)
      page.off("requestfailed", failed)
      page.off("console", consoleMessage)
      page.off("pageerror", pageError)
    }
  }

  async snapshot(page: Page): Promise<void> {
    // Diagnostics must stay bounded even when the browser or its evaluator has failed.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const state = await Promise.race([
        page.evaluate(() => {
          const state = window as unknown as {
            __trawlTurnstileDiagnostics?: { errorCodes: string[]; expiredCount: number; timeoutCount: number }
            turnstile?: unknown
          }
          return {
            loaded: document.documentElement.dataset.trawlSdkState === "loaded" || Boolean(state.turnstile),
            errorCodes: (JSON.parse(document.documentElement.dataset.trawlCfErrors ?? "[]") as string[]).concat(
              state.__trawlTurnstileDiagnostics?.errorCodes ?? [],
            ),
            expiredCount: Number(
              document.documentElement.dataset.trawlExpiredCount ??
                state.__trawlTurnstileDiagnostics?.expiredCount ??
                0,
            ),
            timeoutCount: Number(
              document.documentElement.dataset.trawlTimeoutCount ??
                state.__trawlTurnstileDiagnostics?.timeoutCount ??
                0,
            ),
            rendered: Boolean(document.querySelector('[name="cf-turnstile-response"]')),
            tokenLength: document.querySelector<HTMLInputElement>('[name="cf-turnstile-response"]')?.value.length ?? 0,
          }
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("diagnostic-snapshot-timeout")), 1000)
        }),
      ])
      this.details.sdk = {
        ...this.details.sdk,
        loaded: state.loaded,
        errorCodes: [...new Set([...(this.details.sdk?.errorCodes ?? []), ...state.errorCodes])]
          .filter((code) => /^[0-9]{3,8}$/.test(code))
          .slice(0, 12),
        expiredCount: state.expiredCount,
        timeoutCount: state.timeoutCount,
      }
      this.details.widget = {
        rendered: Boolean(this.details.widget?.rendered || state.rendered),
        frameCount: page.frames().filter((frame) => /challenges\.cloudflare\.com/.test(frame.url())).length,
        tokenLength: state.tokenLength,
        clicks: this.details.widget?.clicks ?? 0,
      }
    } catch (error) {
      if (this.details.console.length < 16)
        this.details.console.push({
          level: "diagnostic",
          message: this.redact(error instanceof Error ? error.message : "snapshot-failed"),
        })
    } finally {
      clearTimeout(timer)
    }
  }

  fail(error: unknown, termination?: "request-cancelled" | "deadline-exceeded") {
    const captchaConnection = this.details.proxyConnections?.findLast(
      (item) => item.hostname === "challenges.cloudflare.com",
    )
    const proxyFailure =
      (captchaConnection?.status === "error" ? captchaConnection.reason : undefined) ??
      this.details.network.findLast((item) => item.proxyError)?.proxyError
    const sdkFailure = this.details.network.some(
      // Firefox exposes its first internal proxy auth challenge as a response. A
      // lone 407 while the authenticated tunnel is pending is not an SDK failure.
      (item) => item.resource === "sdk" && (item.error || ((item.statusCode ?? 0) >= 400 && item.statusCode !== 407)),
    )
    this.details.reason = termination
      ? termination === "deadline-exceeded" && this.details.stage === "sdk-load" && !this.details.sdk?.loaded
        ? "sdk-load-timeout"
        : termination
      : this.details.reason === "user-agent-mismatch"
        ? "user-agent-mismatch"
        : this.details.sdk?.errorCodes.length
          ? "cloudflare-error"
          : proxyFailure
            ? proxyFailure
            : sdkFailure && !this.details.sdk?.loaded
              ? "sdk-load-failed"
              : (this.details.reason ?? `${this.details.stage}-failed`)
    this.details.message = this.redact(error instanceof Error ? error.message : "Unknown solver failure")
    if (error instanceof Error)
      this.details.exception = {
        name: error.name.slice(0, 80),
        message: this.details.message,
        stack: error.stack ? this.redact(error.stack, 4000) : undefined,
      }
    attachSolverDiagnostics(error, this.details)
  }

  dispose() {
    this.stop?.()
  }
}
