// End-to-end verification for CAPTCHA_SOLVER=cloudflare.
//
// Starts two fixture servers on loopback - a Cloudflare-style solver API and a
// target that serves a wall until it sees the clearance cookie with the matching
// User-Agent - then drives the real orchestrator and the real solver session
// against them. No browser and no paid account are involved.
//
//   bun run verify:cloudflare
//
// Exits non-zero when any check fails.

import type { Page } from "patchright"
import type { OrchestratorDeps } from "../packages/tiers/src/orchestrator"
import { ScrapeError, scrape } from "../packages/tiers/src/orchestrator"
import {
  CloudflareSolverClient,
  type CloudflareSolverOptions,
  CloudflareSolverSession,
  clearanceHook,
} from "../packages/tiers/src/solvers/cloudflareSolver"

const API_KEY = "owned-fixture-key"
const CLEARANCE = "owned-clearance"
const SOLVER_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
const CHALLENGE_HTML = "<html><head><title>Just a moment...</title></head><body>Just a moment...</body></html>"
const CLEARED_HTML = "<html><body><h1>cleared</h1></body></html>"

const failures: string[] = []

function check(name: string, condition: boolean, detail = ""): void {
  console.log(`${condition ? "  ok  " : "  FAIL"} ${name}${condition || !detail ? "" : ` - ${detail}`}`)
  if (!condition) failures.push(name)
}

function options(baseUrl: string): CloudflareSolverOptions {
  return { provider: "cloudflare", baseUrl, apiKey: API_KEY, maxTasks: 1, timeoutMs: 20000, localTimeoutMs: 1000 }
}

function deps(overrides: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
  return {
    minTier: 1,
    acquireBrowser: async () => {
      throw new Error("this verification never acquires a browser")
    },
    releaseBrowser: () => {},
    loadSession: async () => undefined,
    saveSession: async () => {},
    invalidateSession: async () => {},
    ...overrides,
  }
}

// Target: a wall that only clears for the cookie + User-Agent the solver handed out.
const hits: { cookie: string; userAgent: string }[] = []
const target = Bun.serve({
  port: 0,
  fetch(request) {
    const cookie = request.headers.get("cookie") ?? ""
    const userAgent = request.headers.get("user-agent") ?? ""
    const cleared = cookie.includes(`cf_clearance=${CLEARANCE}`) && userAgent === SOLVER_UA
    const path = new URL(request.url).pathname
    hits.push({ cookie, userAgent })
    if (cleared) return new Response(CLEARED_HTML, { headers: { "content-type": "text/html" } })
    // `/walled` announces the wall in a header; `/html-wall` only in the page body.
    return new Response(CHALLENGE_HTML, {
      status: 403,
      headers:
        path === "/walled"
          ? { "content-type": "text/html", "cf-mitigated": "challenge" }
          : { "content-type": "text/html" },
    })
  },
})

// Solver: the documented GET contract, including Bearer auth.
const solverCalls: string[] = []
const solver = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    solverCalls.push(`${url.pathname}${url.search}`)
    if (request.headers.get("authorization") !== `Bearer ${API_KEY}`)
      return Response.json({ errorId: 1, errorCode: "ERROR_KEY_DOES_NOT_EXIST" }, { status: 401 })
    if (url.pathname === "/cf_clearance")
      return Response.json({
        errorId: 0,
        status: "ready",
        solution: {
          cf_clearance: { name: "cf_clearance", value: CLEARANCE, domain: "127.0.0.1", path: "/" },
          user_agent: SOLVER_UA,
        },
      })
    if (url.pathname === "/turnstile") return Response.json({ errorId: 0, taskId: "fixture-task" })
    if (url.pathname === "/result")
      return Response.json({ errorId: 0, status: "ready", solution: { token: "0.fixture-token" } })
    if (url.pathname === "/balance") return Response.json({ errorId: 0, balance: 1000, quota_total: 1000 })
    return Response.json({ errorId: 1, errorCode: "ERROR_WRONG_PAGEURL" })
  },
})

const baseUrl = `http://127.0.0.1:${solver.port}`
const configured = options(baseUrl)
const targetUrl = `http://127.0.0.1:${target.port}`

async function verifyHeaderWall(): Promise<void> {
  console.log("1. HTTP clearance replay")
  hits.length = 0
  solverCalls.length = 0
  const result = await scrape(
    { url: `${targetUrl}/walled`, maxTier: 1, maxTimeout: 20000 },
    deps({ externalCaptcha: configured, cfClearance: clearanceHook(configured) }),
  )
  check("scrape returned the cleared page", result.html.includes("cleared"), result.html.slice(0, 60))
  check("tier 1 served the result", result.tier === 1, `tier ${result.tier}`)
  check("the wall was hit twice", hits.length === 2, `${hits.length} hits`)
  check("the replay carried the clearance cookie", hits[1]?.cookie.includes(`cf_clearance=${CLEARANCE}`) ?? false)
  check("the replay carried the solver User-Agent", hits[1]?.userAgent === SOLVER_UA, hits[1]?.userAgent)
  check(
    "the provider was asked for a clearance",
    solverCalls.some((call) => call.startsWith("/cf_clearance")),
  )
}

async function verifyHtmlWall(): Promise<void> {
  console.log("2. Clearance also clears a wall announced only by the page body")
  hits.length = 0
  const result = await scrape(
    { url: `${targetUrl}/html-wall`, maxTier: 1, maxTimeout: 20000 },
    deps({ externalCaptcha: configured, cfClearance: clearanceHook(configured) }),
  )
  check("scrape returned the cleared page", result.html.includes("cleared"), result.html.slice(0, 60))
  check("the replay carried the clearance cookie", hits[1]?.cookie.includes(`cf_clearance=${CLEARANCE}`) ?? false)
}

async function verifyWithoutSolver(): Promise<void> {
  console.log("3. Without a solver the wall stays a wall")
  try {
    await scrape({ url: `${targetUrl}/walled`, maxTier: 1, maxTimeout: 5000 }, deps())
    check("scrape failed as expected", false, "it succeeded")
  } catch (error) {
    const timings = error instanceof ScrapeError ? error.timings : []
    check("scrape failed as expected", error instanceof ScrapeError)
    check(
      "the failure names the Cloudflare wall",
      timings[0]?.reason === "cloudflare-challenge",
      String(timings[0]?.reason),
    )
  }
}

async function verifyWidgetDelivery(): Promise<void> {
  console.log("4. Turnstile widget delivery through the same provider")
  solverCalls.length = 0
  const applied: unknown[] = []
  const page = {
    url: () => "https://example.test/form",
    content: async () => '<div class="cf-turnstile" data-sitekey="0x4fixture"></div>',
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (typeof arg === "string")
        return {
          sitekey: "0x4fixture",
          callback: null,
          fieldName: "cf-turnstile-response",
          invisible: false,
          enterprise: false,
          apiDomain: "google.com",
          userAgent: "fixture-browser-agent",
        }
      applied.push(arg)
      return true
    },
    context: () => ({ addCookies: async () => {} }),
  } as unknown as Page
  const session = new CloudflareSolverSession(configured, fetch, async () => {})
  const solved = await session.solve(page, "turnstile", 20000)
  check("the session reported the widget solved", solved)
  check("the token was installed once", applied.length === 1, `${applied.length} installs`)
  check("the task was created once", solverCalls.filter((call) => call.startsWith("/turnstile")).length === 1)
  const created = new URL(`http://x${solverCalls.find((call) => call.startsWith("/turnstile")) ?? ""}`)
  check("the task carried the page URL", created.searchParams.get("url") === "https://example.test/form")
  check("the task carried the sitekey", created.searchParams.get("sitekey") === "0x4fixture")
  check(
    "the result was polled",
    solverCalls.some((call) => call.startsWith("/result?id=fixture-task")),
  )
  check(
    "diagnostics report delivery",
    session.diagnostics()[0]?.status === "delivered",
    JSON.stringify(session.diagnostics()),
  )
}

async function verifyBalance(): Promise<void> {
  console.log("5. Balance endpoint")
  const balance = await new CloudflareSolverClient(configured, fetch).balance()
  check("balance answered", balance?.balance === 1000, JSON.stringify(balance))
}

await verifyHeaderWall()
await verifyHtmlWall()
await verifyWithoutSolver()
await verifyWidgetDelivery()
await verifyBalance()

target.stop(true)
solver.stop(true)

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(", ")}`)
  process.exit(1)
}
console.log("\nall checks passed")
