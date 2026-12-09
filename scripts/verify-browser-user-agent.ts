// Real browser identity regression using an owned HTTP server. Run in the local
// solver image with scripts mounted read-only; no production sessions are used.
import assert from "node:assert/strict"
import { PublicEgressProxy } from "../apps/api/src/public-egress"
import { parseLocalSolverInput, solveLocalClearance, solveLocalTurnstile } from "../apps/api/src/turnstileSolver"
import { BrowserPool, newFreshContext } from "../packages/browser/src"

const seen: { path: string; userAgent: string | null }[] = []
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    seen.push({ path: url.pathname, userAgent: request.headers.get("user-agent") })
    if (url.pathname === "/echo") return Response.json({ userAgent: request.headers.get("user-agent") })
    if (url.pathname === "/frame" || url.pathname === "/cross-frame")
      return new Response("<html><body>Owned frame<script>fetch('/echo')</script></body></html>", {
        headers: { "content-type": "text/html" },
      })
    return new Response(
      `<!doctype html><html><body>${"Owned browser identity fixture. ".repeat(30)}<iframe src="/frame"></iframe><iframe src="http://cross.example:${url.port}/cross-frame"></iframe>
      <script>fetch('/echo').then(r => r.json()).then(r => {document.documentElement.dataset.httpUa = r.userAgent})</script>
      </body></html>`,
      {
        headers: {
          "content-type": "text/html",
          ...(url.pathname === "/clearance"
            ? { "set-cookie": "cf_clearance=owned-fixture-cookie; Path=/; HttpOnly; SameSite=Lax" }
            : {}),
        },
      },
    )
  },
})
const egress = new PublicEgressProxy({ publicOnly: false, lookup: async () => [{ address: "127.0.0.1", family: 4 }] })
const pool = new BrowserPool({ poolSize: 1, blockAds: false, geoipIp: "1.1.1.1", label: "verify-identity" })
const solverBrowser = () => ({
  acquireBrowser: (domain: string, budget?: number, options?: { signal?: AbortSignal }) =>
    pool.acquire(domain, budget, options?.signal),
  releaseBrowser: ({ id, lease }: { id: number; lease: number }) => pool.release(id, lease),
  loadSession: async () => {
    throw new Error("Explicit UA must not read shared cookies")
  },
  saveSession: async () => {
    throw new Error("Explicit UA must not save shared cookies")
  },
  invalidateSession: async () => {},
})

try {
  await pool.init()
  const handle = await pool.acquire("owned.example", 30_000)
  try {
    const proxy = await egress.proxyFor()
    let defaultUserAgent: string | undefined
    for (const userAgent of [
      undefined,
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
      undefined,
    ]) {
      seen.length = 0
      const context = await newFreshContext(handle.browser, {
        proxy,
        userAgent,
        onCreated: handle.noteTemporaryContext,
        requestReplacement: handle.requestBrowserReplacement,
      })
      try {
        const page = await context.newPage()
        await page.goto(`http://owned.example:${site.port}/`, { waitUntil: "load", timeout: 15_000 })
        await page.waitForFunction(() => Boolean(document.documentElement.dataset.httpUa), undefined, { timeout: 5000 })
        const actual = await page.evaluate(() => ({
          userAgent: navigator.userAgent,
          httpUa: document.documentElement.dataset.httpUa,
          platform: navigator.platform,
        }))
        const frame = page.frames().find((frame) => new URL(frame.url()).pathname === "/frame")
        const crossFrame = page.frames().find((frame) => new URL(frame.url()).pathname === "/cross-frame")
        assert(frame)
        assert(crossFrame)
        defaultUserAgent ??= actual.userAgent
        const expected = userAgent ?? defaultUserAgent
        assert.equal(actual.userAgent, expected, "navigator.userAgent must match; default contexts must stay isolated")
        assert.equal(actual.httpUa, expected, "fetch must send the requested value")
        assert.equal(await frame.evaluate(() => navigator.userAgent), expected, "iframe UA must match")
        assert.equal(
          await crossFrame.evaluate(() => navigator.userAgent),
          expected,
          "cross-origin iframe UA must match",
        )
        assert(
          seen.some((item) => item.path === "/") &&
            seen.some((item) => item.path === "/frame") &&
            seen.some((item) => item.path === "/cross-frame"),
        )
        assert(
          seen.every((item) => item.userAgent === expected),
          "all owned resource requests must use one UA",
        )
        console.log(
          JSON.stringify({ result: "PASS", requested: userAgent, actual, requests: seen.length, upstreamProxy: false }),
        )
      } finally {
        await context.close()
      }
    }
  } finally {
    pool.release(handle.id, handle.lease)
  }
  seen.length = 0
  const requested = "Mozilla/5.0 (X11; Linux x86_64; rv:159.0) Gecko/20100101 Firefox/159.0"
  const clearance = await solveLocalClearance(
    parseLocalSolverInput(
      { url: `http://owned.example:${site.port}/clearance`, userAgent: requested, timeout: 30 },
      false,
    ),
    {
      browser: solverBrowser,
      validateUrl: async (candidate) => {
        assert(["owned.example", "cross.example"].includes(new URL(candidate).hostname))
      },
      networkProxy: (upstream, observer) => egress.proxyFor(upstream, observer),
    },
  )
  assert.equal(clearance.user_agent, requested)
  assert.equal(clearance.cf_clearance.value, "owned-fixture-cookie")
  assert.equal(clearance.diagnostics?.clearance?.userAgent, requested)
  assert(seen.some((item) => item.path === "/clearance"))
  assert(seen.every((item) => item.userAgent === requested))
  assert.equal(pool.getStats().busy, 0)
  console.log(
    JSON.stringify({
      result: "PASS",
      kind: "owned-clearance-fixture",
      userAgent: clearance.user_agent,
      requests: seen.length,
      upstreamProxy: false,
    }),
  )
  if (Bun.argv.includes("--cloudflare")) {
    const publicEgress = new PublicEgressProxy()
    try {
      for (const userAgent of [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0",
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
      ]) {
        const result = await solveLocalTurnstile(
          parseLocalSolverInput({
            url: "https://example.com/",
            sitekey: "1x00000000000000000000AA",
            userAgent,
            timeout: 30,
          }),
          {
            browser: solverBrowser,
            validateUrl: async (candidate) => {
              assert.equal(new URL(candidate).hostname, "example.com")
            },
            networkProxy: (upstream, observer) => publicEgress.proxyFor(upstream, observer),
          },
        )
        assert.equal(result.token, "XXXX.DUMMY.TOKEN.XXXX")
        assert.equal(result.user_agent, userAgent)
        assert(result.diagnostics?.network.some((item) => item.resource === "sdk" && item.statusCode === 200))
        assert(
          result.diagnostics?.network
            .filter((item) => item.statusCode === 200)
            .every((item) => item.userAgent === userAgent),
        )
        console.log(
          JSON.stringify({
            result: "PASS",
            kind: "official-cloudflare-cross-origin-widget",
            userAgent,
            elapsed: result.elapsed,
            upstreamProxy: false,
          }),
        )
      }
    } finally {
      await publicEgress.close()
    }
  }
} finally {
  await pool.shutdown(0)
  await egress.close()
  await site.stop(true)
}
