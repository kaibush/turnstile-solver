import { sleep } from "../utils/deadline"
// Cloudflare Turnstile solver - handles both:
//
// 1. Interstitial mode: CF serves a full-page Turnstile challenge BEFORE
//    letting the user through. The challengeWait.ts loop handles this by
//    clicking the iframe widget while polling for cf_clearance.
//
// 2. Embedded mode: The page itself contains a <div class="cf-turnstile"> widget.
//    This is used by sites as a form protection (not as a page gate).
//    Solving it generates a turnstile token in the hidden input, which the
//    page's JS can then use to allow form submission or reveal content.
//
// Non-interactive mode: When Cloudflare determines the browser has a good
// risk score (Camoufox Firefox, residential IP, no automation signals), Turnstile
// auto-solves without any click - a spinner briefly appears then turns into
// a green checkmark.

import type { Page } from "patchright"

import { attemptTurnstileClick } from "../utils/challengeWait"

// A site can ship an empty mount and the SDK for a prompt it only shows on demand. A real
// widget renders its frame and response field within seconds; without them no token comes.
const RENDER_GRACE_MS = 10_000
// When the caller gives enough budget (>8s), allow Turnstile a brief settle window after
// the iframe appears so non-interactive challenges can auto-pass without being interrupted
// by an immediate blind coordinate click.
const INITIAL_CLICK_DELAY_MS = 1_500
const SHORT_BUDGET_THRESHOLD_MS = 8_000
// Progressive click intervals prevent spam-clicking over slow residential proxies (which
// triggers NS_BINDING_ABORTED loops), while keeping fast local/clean-IP retries responsive.
const CLICK_INTERVALS_MS = [2_200, 3_000, 4_000, 5_000] as const
// If the widget stays unverified after repeated clicks or reports a transient CF error,
// call window.turnstile.reset() to break deadlocked verification loops.
const STALL_RESET_AFTER_MS = 14_000
const MIN_RESET_COOLDOWN_MS = 10_000
const MIN_BUDGET_FOR_RESET_MS = 8_000
const MAX_RESETS = 2
// Fatal Turnstile configuration errors (invalid sitekey / unauthorized domain) cannot be
// recovered by resetting the widget.
const FATAL_CF_ERROR_PREFIXES = ["1101", "1102", "400020", "400070"]
const TURNSTILE_FRAME = /challenges\.cloudflare\.com|cdn-cgi\/challenge-platform/

function hasTurnstileFrame(page: Page): boolean {
  try {
    return page.frames().some((frame) => TURNSTILE_FRAME.test(frame.url()))
  } catch {
    return false
  }
}

export type TurnstileEvent = "verified" | "rendered" | "clicked" | "reset" | "not-rendered" | "timeout" | "cancelled"

interface TurnstileResetSignals {
  errorCodes: string[]
  expiredCount: number
  timeoutCount: number
}

function hasRetryableSignal(current: TurnstileResetSignals, previous: TurnstileResetSignals): boolean {
  if (current.expiredCount > previous.expiredCount || current.timeoutCount > previous.timeoutCount) return true
  if (current.errorCodes.length > previous.errorCodes.length) {
    const freshCodes = current.errorCodes.slice(previous.errorCodes.length)
    return freshCodes.some((code) => !FATAL_CF_ERROR_PREFIXES.some((prefix) => code.startsWith(prefix)))
  }
  return false
}

export async function solveTurnstile(
  page: Page,
  timeoutMs = 25_000,
  signal?: AbortSignal,
  observe?: (event: TurnstileEvent, frameCount?: number) => void,
): Promise<boolean> {
  const report = (event: TurnstileEvent) => {
    try {
      observe?.(event, page.frames().filter((frame) => TURNSTILE_FRAME.test(frame.url())).length)
    } catch {
      // Optional diagnostics must not change solving behavior.
    }
  }
  if (timeoutMs <= 0 || signal?.aborted) return false
  signal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, timeoutMs))])
    : AbortSignal.timeout(Math.max(1, timeoutMs))
  const deadline = Date.now() + timeoutMs

  const verification = await observeTurnstile(page)
  try {
    let lastClick = 0
    let clicksSinceReset = 0
    let resets = 0
    let lastResetAt = 0
    const started = Date.now()
    let rendered = false
    let renderedAt = 0
    let seenSignals: TurnstileResetSignals = { errorCodes: [], expiredCount: 0, timeoutCount: 0 }
    const allowInitialDelay = timeoutMs > SHORT_BUDGET_THRESHOLD_MS

    while (Date.now() < deadline && !signal.aborted) {
      if (await verification.evaluate((state) => state.verified()).catch(() => false)) {
        report("verified")
        return true
      }
      if (!rendered) {
        rendered =
          hasTurnstileFrame(page) || (await verification.evaluate((state) => state.rendered()).catch(() => false))
        if (rendered) {
          renderedAt = Date.now()
          report("rendered")
        }
        if (!rendered && Date.now() - started >= RENDER_GRACE_MS) {
          console.log("[turnstile] no widget rendered, giving up")
          report("not-rendered")
          return false
        }
      }

      const now = Date.now()
      // Check whether Cloudflare signaled a transient error/expiry/timeout or the widget
      // stalled after repeated clicks; reset the widget if enough budget remains.
      if (rendered && resets < MAX_RESETS && deadline - now > MIN_BUDGET_FOR_RESET_MS) {
        const currentSignals = await verification
          .evaluate((state) => (typeof state.signals === "function" ? state.signals() : null))
          .catch(() => null)
        const cfTriggered = currentSignals ? hasRetryableSignal(currentSignals, seenSignals) : false
        if (currentSignals) seenSignals = currentSignals
        const cycleStarted = lastResetAt || renderedAt || started
        const stalled = clicksSinceReset >= 3 && now - cycleStarted >= STALL_RESET_AFTER_MS
        const cooldownElapsed = lastResetAt === 0 || now - lastResetAt >= MIN_RESET_COOLDOWN_MS
        if ((cfTriggered || stalled) && cooldownElapsed) {
          const didReset = await verification
            .evaluate((state) => (typeof state.reset === "function" ? state.reset() : false))
            .catch(() => false)
          if (didReset) {
            resets++
            lastResetAt = now
            lastClick = now
            clicksSinceReset = 0
            console.log(`[turnstile] widget reset triggered (${cfTriggered ? "cf-callback" : "stalled"}, #${resets})`)
            report("reset")
            await sleep(Math.min(1_000, Math.max(0, deadline - Date.now())), signal)
            continue
          }
        }
      }

      const waitAfterRender = allowInitialDelay && rendered && clicksSinceReset === 0 && lastClick === 0
      const initialDelayReady = !waitAfterRender || now - renderedAt >= INITIAL_CLICK_DELAY_MS
      const clickInterval =
        CLICK_INTERVALS_MS[Math.min(Math.max(0, clicksSinceReset - 1), CLICK_INTERVALS_MS.length - 1)] ?? 5_000
      if (initialDelayReady && (lastClick === 0 || now - lastClick >= clickInterval) && deadline - now > 2_000) {
        if (await attemptTurnstileClick(page, false).catch(() => false)) {
          lastClick = now
          clicksSinceReset++
          report("clicked")
        }
      }
      await sleep(Math.min(250, Math.max(0, deadline - Date.now())), signal)
    }
    report(Date.now() >= deadline ? "timeout" : "cancelled")
    return false
  } finally {
    await verification.evaluate((state) => state.disconnect()).catch(() => {})
    await verification.dispose().catch(() => {})
  }
}

function observeTurnstile(page: Page) {
  return page.evaluateHandle(() => {
    const selector = '[name="cf-turnstile-response"]'
    const valid = (value: unknown) => typeof value === "string" && value.length > 10
    const hasToken = (root: ParentNode) =>
      (root instanceof Element && root.matches(selector) && valid((root as HTMLInputElement).value)) ||
      Array.from(root.querySelectorAll<HTMLInputElement>(selector)).some((field) => valid(field.value))
    let consumedToken = false
    // Mutation records retain removed inputs after a synchronous success callback.
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (node instanceof Element && hasToken(node)) consumedToken = true
        }
      }
    })
    observer.observe(document, { childList: true, subtree: true })
    return {
      verified() {
        if (consumedToken || hasToken(document)) return true
        const api = (window as unknown as { turnstile?: { getResponse?: () => string } }).turnstile
        try {
          return valid(api?.getResponse?.())
        } catch {
          return false
        }
      },
      rendered() {
        return (
          Boolean(document.querySelector(selector)) ||
          Array.from(document.querySelectorAll(".cf-turnstile, #cf-turnstile")).some(
            (mount) => mount.childElementCount > 0,
          )
        )
      },
      signals(): TurnstileResetSignals {
        const diag = (
          window as unknown as {
            __trawlTurnstileDiagnostics?: { errorCodes?: string[]; expiredCount?: number; timeoutCount?: number }
          }
        ).__trawlTurnstileDiagnostics
        let datasetErrors: string[] = []
        try {
          datasetErrors = JSON.parse(document.documentElement.dataset.trawlCfErrors ?? "[]") as string[]
        } catch {}
        return {
          errorCodes: [...new Set([...datasetErrors, ...(diag?.errorCodes ?? [])])],
          expiredCount: Number(document.documentElement.dataset.trawlExpiredCount ?? diag?.expiredCount ?? 0),
          timeoutCount: Number(document.documentElement.dataset.trawlTimeoutCount ?? diag?.timeoutCount ?? 0),
        }
      },
      reset(): boolean {
        const api = (window as unknown as { turnstile?: { reset?: () => void } }).turnstile
        if (typeof api?.reset !== "function") return false
        try {
          api.reset()
          return true
        } catch {
          return false
        }
      },
      disconnect() {
        observer.disconnect()
      },
    }
  })
}
