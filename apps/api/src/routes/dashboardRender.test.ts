import { expect, test } from "bun:test"
import { parseHTML } from "linkedom"
import { MetricsStore } from "../metrics"
import { dashboardPage } from "./dashboardPage"

const GLOBALS = ["document", "window", "matchMedia", "fetch", "setInterval"] as const

// Runs the page's own script against a DOM so a rendering mistake fails here, not in a browser.
async function renderDashboard(store: MetricsStore, pathname = "/dashboard") {
  const data = store.snapshot(60)
  const { window, document } = parseHTML(dashboardPage(false))
  const script = [...document.querySelectorAll("script")].map((node) => node.textContent).join("\n")
  const globals = globalThis as unknown as Record<string, unknown>
  const saved = Object.fromEntries(GLOBALS.map((name) => [name, globals[name]]))
  const matchMedia = () => ({ matches: false })
  const requests: string[] = []
  Object.assign(globals, {
    document,
    window: Object.assign(window, { matchMedia, location: { pathname } }),
    matchMedia,
    // The live feed stays open like the real one; a closed or failed feed would make the page
    // reconnect on a timer and touch `document` after this test has restored the globals.
    fetch: async (url: string) => {
      requests.push(url)
      return url.endsWith("/events")
        ? new Response(new ReadableStream({ start() {} }), { status: 200 })
        : new Response(JSON.stringify(data), { status: 200 })
    },
    setInterval: () => 0,
  })
  try {
    new Function(script)()
    await Bun.sleep(50)
    const table = (id: string) =>
      [...document.querySelectorAll(`#${id} tr`)].map((row) =>
        [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? ""),
      )
    return {
      requests,
      captchas: table("captchas"),
      events: table("events"),
      failures: table("recent"),
      summary: document.getElementById("captcha-summary")?.textContent ?? "",
    }
  } finally {
    for (const name of GLOBALS) {
      if (saved[name] === undefined) delete globals[name]
      else globals[name] = saved[name]
    }
  }
}

test("renders the CAPTCHA panel and per-request CAPTCHA columns from real metrics", async () => {
  const store = new MetricsStore()
  try {
    store.record({
      source: "native",
      url: "https://ok.example/",
      statusCode: 200,
      durationMs: 10,
      attempts: [
        {
          tier: 3,
          status: "success",
          durationMs: 5,
          captchas: [
            { kind: "altcha", outcome: "solved" },
            { kind: "turnstile:2captcha", outcome: "failed" },
          ],
        },
      ],
    })
    store.record({
      source: "native",
      url: "https://wall.example/",
      statusCode: 403,
      durationMs: 10,
      attempts: [{ tier: 3, status: "blocked", durationMs: 5, captchas: [{ kind: "aws-waf", outcome: "failed" }] }],
    })
    const page = await renderDashboard(store)
    expect(page.captchas).toEqual([
      ["altcha", "1", "1", "0", "100%"],
      ["aws-waf", "1", "0", "1", "0%"],
      ["turnstile (2captcha)", "1", "0", "1", "0%"],
    ])
    expect(page.summary).toContain("3 attempts · 1 solved · 2 failed · 33% success")
    expect(page.events.map((row) => row[6])).toEqual(["aws-waf failed", "altcha solved, turnstile (2captcha) failed"])
    expect(page.failures[0]?.[7]).toBe("aws-waf failed")
  } finally {
    store.close()
  }
})

test.each(["/dashboard", "/capsolver/dashboard", "/capsolver/dashboard/"])(
  "loads metrics and live updates relative to the dashboard at %s",
  async (pathname) => {
    const store = new MetricsStore()
    try {
      store.record({ source: "native", url: "https://mounted.example/", statusCode: 200, durationMs: 3 })
      const page = await renderDashboard(store, pathname)
      const base = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
      expect(page.requests).toEqual([`${base}/metrics?minutes=60`, `${base}/events`])
      expect(page.events[0]?.[1]).toBe("mounted.example")
    } finally {
      store.close()
    }
  },
)

test("shows an empty state when no CAPTCHA was tried", async () => {
  const store = new MetricsStore()
  try {
    store.record({ source: "native", url: "https://plain.example/", statusCode: 200, durationMs: 3 })
    const page = await renderDashboard(store)
    expect(page.captchas).toEqual([["No CAPTCHAs attempted in this period"]])
    expect(page.events[0]?.[6]).toBe("-")
  } finally {
    store.close()
  }
})

test("renders standalone solver failures with their error code", async () => {
  const store = new MetricsStore()
  try {
    store.record({
      source: "solver",
      url: "https://solver.example/",
      statusCode: 504,
      durationMs: 5000,
      attempts: [
        { tier: 3, status: "timeout", durationMs: 5000, captchas: [{ kind: "turnstile", outcome: "failed" }] },
      ],
      diagnostics: {
        operation: "solve",
        challenges: ["turnstile"],
        timings: [{ tier: 3, status: "timeout", durationMs: 5000, reason: "ERROR_TIMEOUT" }],
      },
    })
    const page = await renderDashboard(store, "/capsolver/dashboard")
    expect(page.events[0]?.[2]).toBe("solver")
    expect(page.events[0]?.at(-2)).toBe("ERROR_TIMEOUT")
    expect(page.failures[0]?.at(-2)).toBe("ERROR_TIMEOUT")
    expect(page.events[0]?.at(-1)).toBe("历史请求未采集详情")
  } finally {
    store.close()
  }
})

test("renders expandable solver diagnostics with the request ID and observed Cloudflare error", async () => {
  const store = new MetricsStore()
  try {
    store.record({
      requestId: "diagnostic-request-id",
      method: "POST",
      source: "solver",
      url: "https://solver.example/",
      statusCode: 422,
      durationMs: 10000,
      attempts: [{ tier: 3, status: "blocked", durationMs: 10000 }],
      diagnostics: {
        challenges: ["turnstile"],
        timings: [],
        operation: "solve",
        solver: {
          version: 1,
          stage: "widget-solve",
          reason: "cloudflare-error",
          input: {
            url: "https://solver.example/",
            sitekey: "test-key",
            cdataPresent: false,
            cdataLength: 0,
            timeoutMs: 90000,
            proxy: { configured: false, hasCredentials: false },
          },
          sdk: { loaded: true, httpStatus: 200, errorCodes: ["110200"], expiredCount: 0, timeoutCount: 0 },
          network: [],
          console: [{ level: "error", message: '<img src=x onerror="throw 1">' }],
          stages: [],
        },
      },
    })
    const page = await renderDashboard(store)
    for (const value of [
      "Cloudflare 组件报错",
      "110200",
      "diagnostic-request-id",
      "widget-solve",
      "httpStatus",
      "<img src=x",
    ])
      expect(page.events[0]?.at(-1)).toContain(value)
    expect(page.failures[0]?.at(-1)).toContain("diagnostic-request-id")
  } finally {
    store.close()
  }
})
