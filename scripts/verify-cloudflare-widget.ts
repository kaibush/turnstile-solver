// Browser verification for CAPTCHA_SOLVER=cloudflare.
//
// Serves a page with a declarative Turnstile widget plus a Cloudflare-style solver
// fixture, launches a real Camoufox browser, and drives the real orchestrator at
// tier 3. The page callback posts the installed token back to the fixture site, so
// a passing run proves the token actually reached the page's JavaScript.
//
//   bun run verify:cloudflare:widget
//
// Needs a Camoufox install (`camoufox fetch`) and exits non-zero on failure.

import { BrowserPool } from "../packages/browser/src/index"
import type { OrchestratorDeps } from "../packages/tiers/src/orchestrator"
import { scrape } from "../packages/tiers/src/orchestrator"
import type { CloudflareSolverOptions } from "../packages/tiers/src/solvers/cloudflareSolver"

const API_KEY = "owned-fixture-key"
const TOKEN = "0.fixture-token"
const failures: string[] = []

function check(name: string, condition: boolean, detail = ""): void {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${name}${condition || !detail ? "" : ` - ${detail}`}`)
  if (!condition) failures.push(name)
}

const solved: string[] = []
const site = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/solved") {
      solved.push(url.searchParams.get("token") ?? "")
      return new Response(null, { status: 204 })
    }
    return new Response(
      `<!doctype html><html><head><title>owned form</title></head><body>
<form><div class="cf-turnstile" data-sitekey="0x4fixture" data-callback="onSolved">
<input type="hidden" name="cf-turnstile-response">
</div></form>
<script>window.onSolved = function (token) { fetch("/solved?token=" + encodeURIComponent(token)) }</script>
</body></html>`,
      { headers: { "content-type": "text/html" } },
    )
  },
})

const solverCalls: string[] = []
const solver = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    solverCalls.push(`${url.pathname}${url.search}`)
    if (request.headers.get("authorization") !== `Bearer ${API_KEY}`)
      return Response.json({ errorId: 1, errorCode: "ERROR_KEY_DOES_NOT_EXIST" }, { status: 401 })
    if (url.pathname === "/turnstile") return Response.json({ errorId: 0, taskId: "fixture-task" })
    if (url.pathname === "/result") return Response.json({ errorId: 0, status: "ready", solution: { token: TOKEN } })
    return Response.json({ errorId: 1, errorCode: "ERROR_WRONG_PAGEURL" })
  },
})

const options: CloudflareSolverOptions = {
  provider: "cloudflare",
  baseUrl: `http://127.0.0.1:${solver.port}`,
  apiKey: API_KEY,
  maxTasks: 1,
  timeoutMs: 30000,
  localTimeoutMs: 1500,
}

// `geoipIp` keeps the launch local: without it Camoufox resolves the egress IP
// over the network, which a CI box or an air-gapped runner may not allow.
const pool = new BrowserPool({
  poolSize: 1,
  blockAds: false,
  geoipIp: "1.1.1.1",
  launchTimeoutMs: 120_000,
  label: "verify-widget",
})
const deps: OrchestratorDeps = {
  minTier: 3,
  acquireBrowser: (domain, budgetMs, acquire) => pool.acquire(domain, budgetMs, acquire?.signal),
  releaseBrowser: (handle) => pool.release(handle.id, handle.lease),
  loadSession: async () => undefined,
  saveSession: async () => {},
  invalidateSession: async () => {},
  externalCaptcha: options,
}

console.log("Turnstile widget through the provider, in a real browser")
try {
  await pool.init()
  const result = await scrape({ url: `http://127.0.0.1:${site.port}/form`, maxTier: 3, maxTimeout: 90000 }, deps)
  check("the browser tier served the page", result.tier === 3, `tier ${result.tier}`)
  check("the page callback received the provider token", solved.includes(TOKEN), JSON.stringify(solved))
  check("the task was created once", solverCalls.filter((call) => call.startsWith("/turnstile")).length === 1)
  check(
    "the result was polled",
    solverCalls.some((call) => call.startsWith("/result?id=fixture-task")),
  )
  check(
    "the outcome is reported as turnstile:cloudflare",
    result.captchasSolved?.includes("turnstile:cloudflare") ?? false,
    JSON.stringify(result.captchasSolved),
  )
} finally {
  await pool.shutdown(0).catch(() => {})
  site.stop(true)
  solver.stop(true)
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(", ")}`)
  process.exit(1)
}
console.log("\nall checks passed")
