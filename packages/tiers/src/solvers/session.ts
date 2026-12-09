import type { Page } from "patchright"
import { type CloudflareSolverOptions, CloudflareSolverSession } from "./cloudflareSolver"
import { type ExternalCaptchaOptions, ExternalCaptchaSession } from "./externalCaptcha"

/** Deployment-level paid-solver configuration. `provider` selects the wire protocol. */
export type SolverOptions = ExternalCaptchaOptions | CloudflareSolverOptions

/**
 * The surface tiers consume. Both providers implement it, so a scrape can swap the
 * paid fallback without touching challenge routing or delivery.
 */
export interface CaptchaSolverSession {
  readonly provider: string
  preparePage(page: Page): Promise<void>
  discover(page: Page, html?: string): Promise<string[]>
  supports(kind: string): boolean
  canSolve(page: Page, kind: string, proxy?: string): Promise<boolean>
  localBudget(remainingMs: number): number
  solve(page: Page, kind: string, remainingMs: number, signal?: AbortSignal, proxy?: string): Promise<boolean>
  solveProfiles(
    page: Page,
    remainingMs: number,
    signal?: AbortSignal,
    proxy?: string,
    onAttempt?: (label: string, delivered: boolean) => void,
  ): Promise<string[]>
  diagnostics(): { kind: string; status: string }[]
  label(kind: string): string
}

export function createSolverSession(options: SolverOptions): CaptchaSolverSession {
  return options.provider === "cloudflare" ? new CloudflareSolverSession(options) : new ExternalCaptchaSession(options)
}
