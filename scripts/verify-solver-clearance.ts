// Verify a token solve returns any clearance cookie actually issued. --proxyscrape also
// visits the public signup page; it never submits a form or sends email.
import assert from "node:assert/strict"
import { cookieMatchesUrl } from "@trawl/tiers"
import { PublicEgressProxy } from "../apps/api/src/public-egress"
import { solverErrorDiagnostics } from "../apps/api/src/solverDiagnostics"
import {
  type LocalTurnstileResult,
  parseLocalSolverInput,
  solveLocalClearance,
  solveLocalTurnstile,
} from "../apps/api/src/turnstileSolver"
import { BrowserPool, newFreshContext } from "../packages/browser/src"

const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    return new Response(
      `<!doctype html><html><body>${"Owned result collection fixture. ".repeat(30)}${path !== "/no-token" ? '<input type="hidden" name="cf-turnstile-response" value="owned-fixture-turnstile-token">' : ""}</body></html>`,
      {
        headers: {
          "content-type": "text/html",
          ...(path !== "/no-cookie"
            ? { "set-cookie": "cf_clearance=owned-fixture-cookie; Path=/; HttpOnly; SameSite=Lax" }
            : {}),
        },
      },
    )
  },
})
const egress = new PublicEgressProxy({ publicOnly: false, lookup: async () => [{ address: "127.0.0.1", family: 4 }] })
const pool = new BrowserPool({ poolSize: 1, blockAds: false, geoipIp: "1.1.1.1", label: "verify-clearance" })
let acquisitions = 0
const browser = () => ({
  acquireBrowser: (domain: string, budget?: number, options?: { signal?: AbortSignal }) => {
    acquisitions++
    return pool.acquire(domain, budget, options?.signal)
  },
  releaseBrowser: ({ id, lease }: { id: number; lease: number }) => pool.release(id, lease),
  loadSession: async () => {
    throw new Error("Explicit UA must not read shared sessions")
  },
  saveSession: async () => {
    throw new Error("Explicit UA must not save shared sessions")
  },
  invalidateSession: async () => {},
})
const userAgent = "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0"
const deps = {
  browser,
  validateUrl: async (url: string) => {
    assert.equal(new URL(url).hostname, "owned.example")
  },
  networkProxy: (upstream?: string) => egress.proxyFor(upstream),
}
try {
  await pool.init()
  const result = await solveLocalClearance(
    parseLocalSolverInput({ url: `http://owned.example:${site.port}/both`, userAgent, timeout: 30 }, false),
    deps,
  )
  assert.equal(result.cf_clearance.value, "owned-fixture-cookie")
  assert.equal(result.user_agent, userAgent)
  assert.equal(result.diagnostics?.browser?.userAgent, userAgent)
  assert.equal(acquisitions, 1)
  assert(!JSON.stringify(result.diagnostics).includes(result.cf_clearance.value))
  console.log(JSON.stringify({ result: "PASS", kind: "owned-clearance-result", acquisitions }))
  try {
    await solveLocalClearance(
      parseLocalSolverInput({ url: `http://owned.example:${site.port}/no-cookie`, userAgent, timeout: 20 }, false),
      deps,
    )
    throw new Error("Expected a missing-cookie failure")
  } catch (error) {
    assert.equal((error as { code?: string }).code, "ERROR_CF_CLEARANCE_FAILED")
    assert.equal(solverErrorDiagnostics(error)?.clearance?.cookieIssued, false)
    assert.equal(pool.getStats().busy, 0)
    console.log(JSON.stringify({ result: "PASS", kind: "no-cookie", code: "ERROR_CF_CLEARANCE_FAILED" }))
  }
  if (Bun.argv.includes("--proxyscrape")) {
    const publicEgress = new PublicEgressProxy()
    const publicDeps = {
      browser,
      validateUrl: async (url: string) => {
        assert.equal(new URL(url).hostname, "dashboard.proxyscrape.com")
      },
      networkProxy: (upstream?: string) => publicEgress.proxyFor(upstream),
    }
    try {
      const url = "https://dashboard.proxyscrape.com/v2/sign-up"
      let first: LocalTurnstileResult
      if (process.env.TRAWL_RESULT_TASK) {
        const fetchResult = Bun.spawn(
          [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "--max-time",
            "20",
            `https://cloud.lvyrix.com/capsolver/result?id=${encodeURIComponent(process.env.TRAWL_RESULT_TASK)}`,
          ],
          { stdout: "pipe", stderr: "pipe" },
        )
        const body = (await new Response(fetchResult.stdout).json()) as {
          status: string
          solution: {
            token: string
            userAgent: string
            cf_clearance: NonNullable<LocalTurnstileResult["cf_clearance"]>
          }
          elapsed_time: number
          diagnostics: LocalTurnstileResult["diagnostics"]
        }
        assert.equal(await fetchResult.exited, 0)
        assert.equal(body.status, "ready")
        first = {
          token: body.solution.token,
          user_agent: body.solution.userAgent,
          cf_clearance: body.solution.cf_clearance,
          elapsed: body.elapsed_time,
          attempts: 1,
          diagnostics: body.diagnostics,
        }
      } else {
        first = await solveLocalTurnstile(
          parseLocalSolverInput({ url, sitekey: "0x4AAAAAAAFWUVCKyusT9T8r", userAgent, timeout: 60 }),
          publicDeps,
        )
      }
      assert(first.cf_clearance?.value, "ProxyScrape's pre-clearance widget must return the cookie it issued")
      assert(cookieMatchesUrl(first.cf_clearance, new URL(url)))
      assert(first.token.length > 100)
      assert(!JSON.stringify(first.diagnostics).includes(first.cf_clearance.value))
      console.log(
        JSON.stringify({
          result: "PASS",
          kind: "proxyscrape-token-and-cookie",
          tokenLength: first.token.length,
          clearanceIssued: true,
          elapsed: first.elapsed,
        }),
      )
      const handle = await pool.acquire("dashboard.proxyscrape.com", 30_000)
      try {
        const context = await newFreshContext(handle.browser, {
          proxy: await publicEgress.proxyFor(),
          userAgent: first.user_agent,
        })
        try {
          await context.addCookies([first.cf_clearance])
          const page = await context.newPage()
          const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 })
          assert.equal(response?.status(), 200)
          assert(!(await page.title()).includes("Just a moment"))
          console.log(
            JSON.stringify({
              result: "PASS",
              kind: "proxyscrape-cookie-replay-in-fresh-browser",
              httpStatus: response?.status(),
              userAgentMatches: (await page.evaluate(() => navigator.userAgent)) === first.user_agent,
            }),
          )
        } finally {
          await context.close()
        }
      } finally {
        pool.release(handle.id, handle.lease)
      }
      assert.equal(pool.getStats().busy, 0)
    } finally {
      await publicEgress.close()
    }
  }
} finally {
  await pool.shutdown(0)
  await egress.close()
  await site.stop(true)
}
