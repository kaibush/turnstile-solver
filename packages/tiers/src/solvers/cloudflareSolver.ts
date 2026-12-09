import type { Page } from "patchright"
import { RequestBudget, sleep } from "../utils/deadline"
// Cloudflare-style external solver (GET /turnstile, /recaptcha_v3, /recaptcha_enterprise,
// /cf_clearance, /result?id=, /balance). The provider solves the challenge on its own
// nodes and returns a token, a cf_clearance cookie object and the User-Agent the
// clearance is bound to.
//
// Two consumption paths:
//   * browser tiers - a Turnstile token is installed into the page widget, exactly
//     like the 2Captcha fallback.
//   * HTTP tiers - /cf_clearance returns a cookie that only works from the same
//     egress IP with the same User-Agent, so the orchestrator replays its own
//     request through the same proxy with that identity.

import { deliverWidgetToken, providerResponse, readWidget } from "./externalCaptcha"

export interface CloudflareSolverOptions {
  provider: "cloudflare"
  baseUrl: string
  apiKey: string
  maxTasks: number
  timeoutMs: number
  localTimeoutMs: number
}

export interface ClearanceCookie {
  name: string
  value: string
  domain?: string
  path?: string
  expires?: number
  httpOnly?: boolean
  secure?: boolean
}

export interface ClearanceResult {
  /** Ready-to-send `Cookie` header value, e.g. `cf_clearance=...`. */
  cookie: string
  userAgent: string
  proxy?: string
}

export interface TurnstileTask {
  url: string
  sitekey: string
  action?: string
  cdata?: string
  proxy?: string
  timeout?: number
}

export interface TurnstileSolution {
  status: "processing" | "ready"
  token?: string
  userAgent?: string
  clearance?: ClearanceCookie
}

export const DEFAULT_SOLVER_BASE_URL = "https://cloudflare.pigeonw.com"
// urllib's default User-Agent is blocked by the provider's own Cloudflare edge.
const SOLVER_USER_AGENT = "trawl/2.0 (+https://github.com/germondai/trawl)"
const DEFAULT_TASK_TIMEOUT_S = 90
const MIN_TASK_TIMEOUT_S = 10
const MAX_TASK_TIMEOUT_S = 180
const FATAL_CODES = new Set([
  "ERROR_KEY_DOES_NOT_EXIST",
  "ERROR_KEY_DENIED_ACCESS",
  "ERROR_ACCOUNT_EXPIRED",
  "ERROR_ZERO_BALANCE",
  "ERROR_DAILY_LIMIT",
])
const BUSY_CODES = new Set([
  "ERROR_RATE_LIMIT",
  "ERROR_CONCURRENCY_LIMIT",
  "ERROR_NO_SLOT_AVAILABLE",
  "ERROR_SERVICE_UNAVAILABLE",
])
const cooldowns = new WeakMap<CloudflareSolverOptions, number>()

/** A provider-side rejection. The code is a documented `errorCode`, never page data. */
export class SolverRejection extends Error {
  constructor(readonly code: string) {
    super(`External solver rejected the task: ${code}`)
    this.name = "SolverRejection"
  }
}

function cooldownFor(code: string | undefined): number {
  if (!code) return 0
  if (FATAL_CODES.has(code)) return 60_000
  if (BUSY_CODES.has(code)) return 5_000
  return 0
}

/** The provider only accepts HTTP(S) and SOCKS proxies as URLs. */
export function solverProxy(proxy?: string): string | undefined {
  if (!proxy) return undefined
  const url = new URL(proxy)
  if (!["http:", "https:", "socks4:", "socks4a:", "socks5:", "socks5h:"].includes(url.protocol))
    throw new Error("Unsupported external solver proxy protocol")
  return url.toString()
}

function boundTimeout(remainingMs: number): number {
  return Math.min(MAX_TASK_TIMEOUT_S, Math.max(MIN_TASK_TIMEOUT_S, Math.ceil(remainingMs / 1000)))
}

export class CloudflareSolverClient {
  constructor(
    private readonly options: CloudflareSolverOptions,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  get cooling(): boolean {
    return (cooldowns.get(this.options) ?? 0) > Date.now()
  }

  private async request(
    path: string,
    params: Record<string, string | number | undefined>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const url = new URL(path, this.options.baseUrl)
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined || value === "") continue
      url.searchParams.set(name, String(value))
    }
    const response = await this.fetcher(url, {
      method: "GET",
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        accept: "application/json",
        "user-agent": SOLVER_USER_AGENT,
      },
      redirect: "error",
      signal,
    })
    if (response.status === 429) cooldowns.set(this.options, Date.now() + 5000)
    if (!response.ok) {
      const payload = await providerResponse(response).catch(() => null)
      const code = typeof payload?.errorCode === "string" ? payload.errorCode : `http-${response.status}`
      const delay = cooldownFor(code)
      if (delay) cooldowns.set(this.options, Date.now() + delay)
      throw new SolverRejection(code)
    }
    const payload = await providerResponse(response).catch(() => null)
    if (!payload || typeof payload !== "object") throw new SolverRejection("invalid-response")
    if (payload.errorId !== 0) {
      const code = typeof payload.errorCode === "string" ? payload.errorCode : "unknown-error"
      const delay = cooldownFor(code)
      if (delay) cooldowns.set(this.options, Date.now() + delay)
      throw new SolverRejection(code)
    }
    return payload as Record<string, unknown>
  }

  async createTurnstile(task: TurnstileTask, signal: AbortSignal): Promise<string> {
    const payload = await this.request(
      "/turnstile",
      {
        url: task.url,
        sitekey: task.sitekey,
        action: task.action,
        cdata: task.cdata,
        proxy: task.proxy,
        timeout: task.timeout ?? DEFAULT_TASK_TIMEOUT_S,
      },
      signal,
    )
    const id = payload.taskId
    if (typeof id !== "string" && typeof id !== "number") throw new SolverRejection("invalid-task-id")
    return String(id)
  }

  async poll(taskId: string, signal: AbortSignal): Promise<TurnstileSolution> {
    const payload = await this.request("/result", { id: taskId }, signal)
    if (payload.status === "processing") return { status: "processing" }
    const solution = payload.solution as Record<string, unknown> | undefined
    const token = solution?.token
    const agent = solution?.userAgent ?? solution?.user_agent
    const clearance = solution?.cf_clearance
    return {
      status: "ready",
      ...(typeof token === "string" ? { token } : {}),
      ...(typeof agent === "string" ? { userAgent: agent } : {}),
      ...(isClearance(clearance) ? { clearance } : {}),
    }
  }

  /** Cookie plus the User-Agent it is bound to; both must be reused verbatim. */
  async cfClearance(
    request: { url: string; proxy?: string; timeout?: number },
    signal: AbortSignal = AbortSignal.timeout(120_000),
  ): Promise<ClearanceResult | null> {
    const payload = await this.request(
      "/cf_clearance",
      { url: request.url, proxy: request.proxy, timeout: request.timeout ?? DEFAULT_TASK_TIMEOUT_S },
      signal,
    )
    const solution = payload.solution as Record<string, unknown> | undefined
    const clearance = solution?.cf_clearance
    const agent = solution?.user_agent ?? solution?.userAgent
    if (!isClearance(clearance) || typeof agent !== "string" || !agent) return null
    return {
      cookie: `${clearance.name}=${clearance.value}`,
      userAgent: agent,
      ...(request.proxy ? { proxy: request.proxy } : {}),
    }
  }

  async balance(signal: AbortSignal = AbortSignal.timeout(15_000)): Promise<Record<string, unknown> | null> {
    return await this.request("/balance", {}, signal).catch(() => null)
  }
}

function isClearance(value: unknown): value is ClearanceCookie {
  if (!value || typeof value !== "object") return false
  const cookie = value as Record<string, unknown>
  return (
    typeof cookie.name === "string" &&
    cookie.name.length > 0 &&
    cookie.name.length <= 256 &&
    typeof cookie.value === "string" &&
    cookie.value.length > 0 &&
    cookie.value.length <= 8192
  )
}

/** Builds the tier-1 hook: one shared client, so provider cooldowns apply across requests. */
export function clearanceHook(
  options: CloudflareSolverOptions,
): (url: string, proxy?: string) => Promise<ClearanceResult | null> {
  const client = new CloudflareSolverClient(options)
  return async (url, proxy) => await client.cfClearance({ url, proxy }).catch(() => null)
}

/**
 * One allowance per scrape, shared across browser tiers and proxy attempts - the same
 * contract the 2Captcha session offers, so tiers can swap providers without changes.
 */
export class CloudflareSolverSession {
  readonly provider = "cloudflare"
  private tasks = 0
  private readonly detections = new Map<string, string>()
  private readonly client: CloudflareSolverClient

  constructor(
    private readonly options: CloudflareSolverOptions,
    fetcher: typeof fetch = fetch,
    private readonly pause: typeof sleep = sleep,
  ) {
    this.client = new CloudflareSolverClient(options, fetcher)
  }

  async preparePage(_page: Page): Promise<void> {}

  diagnostics(): { kind: string; status: string }[] {
    return [...this.detections].map(([kind, status]) => ({ kind, status }))
  }

  label(kind: string): string {
    return kind
  }

  supports(kind: string): boolean {
    return kind === "turnstile" && this.tasks < this.options.maxTasks && !this.client.cooling
  }

  localBudget(remainingMs: number): number {
    return this.tasks < this.options.maxTasks
      ? Math.min(this.options.localTimeoutMs, Math.floor(remainingMs / 2))
      : remainingMs
  }

  // Widgets are handled by the main Turnstile attempt, which already consults
  // `canSolve`. Returning them here as well would queue the same widget twice.
  async discover(page: Page, html?: string): Promise<string[]> {
    const source = html ?? (await page.content().catch(() => ""))
    if (/cf-turnstile|challenges\.cloudflare\.com\/turnstile/i.test(source) && !this.detections.has("turnstile"))
      this.detections.set("turnstile", "detected")
    return []
  }

  async canSolve(page: Page, kind: string, proxy?: string): Promise<boolean> {
    if (!this.supports(kind)) return false
    try {
      const target = new URL(page.url())
      if (!/^https?:$/.test(target.protocol) || target.username || target.password) return false
      solverProxy(proxy)
      return Boolean(await readWidget(page, "turnstile"))
    } catch {
      return false
    }
  }

  async solveProfiles(
    page: Page,
    remainingMs: number,
    signal?: AbortSignal,
    proxy?: string,
    onAttempt?: (label: string, delivered: boolean) => void,
  ): Promise<string[]> {
    const deadline = Date.now() + remainingMs
    const solved: string[] = []
    for (const kind of await this.discover(page)) {
      if (signal?.aborted || deadline - Date.now() <= 5000) break
      if (!(await this.canSolve(page, kind, proxy))) continue
      const label = `${this.label(kind)}:${this.provider}`
      const delivered = await this.solve(page, kind, deadline - Date.now(), signal, proxy)
      onAttempt?.(label, delivered)
      if (delivered) solved.push(label)
    }
    return solved
  }

  async solve(page: Page, kind: string, remainingMs: number, signal?: AbortSignal, proxy?: string): Promise<boolean> {
    if (kind !== "turnstile" || !this.supports(kind) || remainingMs <= 0 || signal?.aborted) return false
    const budget = new RequestBudget(Math.min(remainingMs, this.options.timeoutMs), signal)
    try {
      const websiteURL = page.url()
      const target = new URL(websiteURL)
      if (!/^https?:$/.test(target.protocol) || target.username || target.password) return false
      const widget = await readWidget(page, "turnstile")
      if (!widget) {
        this.detections.set(kind, "widget-unavailable")
        return false
      }
      const proxyParam = solverProxy(proxy)
      // Leave room for at least one poll before paying for a task.
      if (budget.remaining() <= 5000) return false
      this.tasks++
      let taskId: string
      try {
        taskId = await this.client.createTurnstile(
          {
            url: websiteURL,
            sitekey: widget.sitekey,
            action: widget.action,
            cdata: widget.data,
            proxy: proxyParam,
            timeout: boundTimeout(budget.remaining()),
          },
          budget.signal,
        )
      } catch (error) {
        this.reject(kind, error)
        return false
      }
      while (!budget.signal.aborted && budget.remaining() > 0) {
        await this.pause(1000, budget.signal)
        if (budget.remaining() <= 2000) return false
        let solution: Awaited<ReturnType<CloudflareSolverClient["poll"]>>
        try {
          solution = await this.client.poll(taskId, budget.signal)
        } catch (error) {
          this.reject(kind, error)
          return false
        }
        if (solution.status === "processing") continue
        const token = solution.token
        if (typeof token !== "string" || !token.trim() || token.length > 65536) {
          this.detections.set(kind, "invalid-solution")
          return false
        }
        if (page.url() !== websiteURL) {
          this.detections.set(kind, "page-changed")
          return false
        }
        const current = await readWidget(page, "turnstile")
        if (!current || current.sitekey !== widget.sitekey || current.callback !== widget.callback) {
          this.detections.set(kind, "widget-changed")
          return false
        }
        const delivered = await deliverWidgetToken(page, "turnstile", widget, token, websiteURL)
        if (delivered && solution.clearance && solution.userAgent)
          await applyClearance(page, solution.clearance, solution.userAgent)
        this.detections.set(kind, delivered ? "delivered" : "delivery-failed")
        return delivered
      }
      return false
    } catch {
      // Provider text can echo request data; only our own codes reach diagnostics.
      this.detections.set(kind, budget.signal.aborted ? "cancelled" : "provider-failed")
      return false
    } finally {
      budget.dispose()
    }
  }

  private reject(kind: string, error: unknown): void {
    const code = error instanceof SolverRejection ? error.code : "provider-failed"
    this.detections.set(kind, code === "ERROR_PROXY_REQUIRED" ? "proxy-required" : code.toLowerCase())
  }
}

/** cf_clearance is bound to the solver's User-Agent; only reuse it when they match. */
async function applyClearance(page: Page, cookie: ClearanceCookie, userAgent: string): Promise<void> {
  const agent = await page.evaluate(() => navigator.userAgent).catch(() => "")
  if (!agent || agent !== userAgent) return
  const context = page.context?.()
  await context
    ?.addCookies([
      {
        name: cookie.name,
        value: cookie.value,
        ...(cookie.domain ? { domain: cookie.domain } : {}),
        path: cookie.path || "/",
        ...(cookie.expires ? { expires: cookie.expires } : {}),
        ...(cookie.httpOnly ? { httpOnly: true } : {}),
        ...(cookie.secure ? { secure: true } : {}),
      },
    ])
    .catch(() => {})
}
