import { expect, test } from "bun:test"
import type { Page } from "patchright"
import {
  CloudflareSolverClient,
  type CloudflareSolverOptions,
  CloudflareSolverSession,
} from "../src/solvers/cloudflareSolver"
import { createSolverSession } from "../src/solvers/session"

const options = () =>
  ({
    provider: "cloudflare" as const,
    baseUrl: "https://solver.example",
    apiKey: "owned-token",
    maxTasks: 1,
    timeoutMs: 20000,
    localTimeoutMs: 100,
  }) satisfies CloudflareSolverOptions

function fixture() {
  const applied: unknown[] = []
  const page = {
    url: () => "https://example.com/owned-fixture",
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (typeof arg === "string")
        return {
          sitekey: "0x4owned",
          callback: null,
          fieldName: "cf-turnstile-response",
          invisible: false,
          enterprise: false,
          apiDomain: "google.com",
          userAgent: "owned-agent",
        }
      applied.push(arg)
      return true
    },
    context: () => ({ addCookies: async () => {} }),
  } as unknown as Page
  return { page, applied }
}

function provider(replies: unknown[]) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return Response.json(replies.shift())
  }
  return { calls, fetcher: fetcher as unknown as typeof fetch }
}

test("turnstile solving creates one documented task and installs its token", async () => {
  const { page, applied } = fixture()
  const { calls, fetcher } = provider([
    { errorId: 0, taskId: "owned-task" },
    { errorId: 0, status: "ready", solution: { token: "0.owned-token" } },
  ])
  const session = new CloudflareSolverSession(options(), fetcher, async () => {})
  expect(await session.solve(page, "turnstile", 20000)).toBe(true)
  expect(calls.map((call) => call.url.split("?")[0])).toEqual([
    "https://solver.example/turnstile",
    "https://solver.example/result",
  ])
  const created = new URL(calls[0]?.url ?? "")
  expect(created.searchParams.get("url")).toBe("https://example.com/owned-fixture")
  expect(created.searchParams.get("sitekey")).toBe("0x4owned")
  expect(created.searchParams.get("timeout")).toBe("20")
  expect(created.searchParams.get("proxy")).toBeNull()
  expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer owned-token")
  expect(new URL(calls[1]?.url ?? "").searchParams.get("id")).toBe("owned-task")
  expect(applied).toHaveLength(1)
  expect(session.diagnostics()).toEqual([{ kind: "turnstile", status: "delivered" }])
})

test("a walled target without a proxy fails without spending a second task", async () => {
  const { page, applied } = fixture()
  const { calls, fetcher } = provider([
    {
      errorId: 1,
      errorCode: "ERROR_PROXY_REQUIRED",
      errorDescription: "Cloudflare clearance requires a stable proxy",
    },
  ])
  const session = new CloudflareSolverSession(options(), fetcher, async () => {})
  expect(await session.solve(page, "turnstile", 20000)).toBe(false)
  expect(calls).toHaveLength(1)
  expect(applied).toHaveLength(0)
  expect(session.diagnostics()).toEqual([{ kind: "turnstile", status: "proxy-required" }])
  // The allowance is spent: a create that failed may still have been billed.
  expect(await session.solve(page, "turnstile", 20000)).toBe(false)
  expect(calls).toHaveLength(1)
})

test("a balance rejection cools the provider down instead of retrying", async () => {
  const { page } = fixture()
  const { calls, fetcher } = provider([{ errorId: 1, errorCode: "ERROR_ZERO_BALANCE" }])
  const session = new CloudflareSolverSession(options(), fetcher, async () => {})
  expect(await session.solve(page, "turnstile", 20000)).toBe(false)
  expect(session.supports("turnstile")).toBe(false)
  expect(calls).toHaveLength(1)
})

test("cf_clearance returns the cookie and the agent it is bound to", async () => {
  const { calls, fetcher } = provider([
    {
      errorId: 0,
      status: "ready",
      solution: {
        cf_clearance: { name: "cf_clearance", value: "owned-cookie", domain: ".example.com", path: "/" },
        user_agent: "Mozilla/5.0 owned",
      },
      elapsed_time: 12.5,
    },
  ])
  const client = new CloudflareSolverClient(options(), fetcher)
  expect(await client.cfClearance({ url: "https://example.com/owned", proxy: "http://127.0.0.1:8080" })).toEqual({
    cookie: "cf_clearance=owned-cookie",
    userAgent: "Mozilla/5.0 owned",
    proxy: "http://127.0.0.1:8080",
  })
  const sent = new URL(calls[0]?.url ?? "")
  expect(sent.pathname).toBe("/cf_clearance")
  expect(sent.searchParams.get("url")).toBe("https://example.com/owned")
  expect(sent.searchParams.get("proxy")).toBe("http://127.0.0.1:8080")
  expect(sent.searchParams.get("timeout")).toBe("90")
})

test("a malformed clearance is not treated as a solved wall", async () => {
  const { fetcher } = provider([
    { errorId: 0, status: "ready", solution: { cf_clearance: { name: "", value: "" }, user_agent: "owned" } },
  ])
  expect(await new CloudflareSolverClient(options(), fetcher).cfClearance({ url: "https://example.com" })).toBeNull()
})

test("only supported proxy schemes and turnstile widgets are eligible", async () => {
  const { page } = fixture()
  const session = new CloudflareSolverSession(options(), provider([]).fetcher, async () => {})
  expect(await session.canSolve(page, "turnstile", "ftp://owned.example")).toBe(false)
  expect(await session.canSolve(page, "turnstile", "socks5h://127.0.0.1:1080")).toBe(true)
  expect(await session.canSolve(page, "recaptcha-v2")).toBe(false)
})

test("discovery records the widget without queueing it twice", async () => {
  const { page } = fixture()
  const session = new CloudflareSolverSession(options(), provider([]).fetcher, async () => {})
  expect(await session.discover(page, '<div class="cf-turnstile" data-sitekey="0x4owned"></div>')).toEqual([])
  expect(session.diagnostics()).toEqual([{ kind: "turnstile", status: "detected" }])
})

test("the factory selects the configured provider", () => {
  expect(createSolverSession(options()).provider).toBe("cloudflare")
  expect(
    createSolverSession({ apiKey: "owned-key", maxTasks: 1, timeoutMs: 10000, localTimeoutMs: 1000 }).provider,
  ).toBe("2captcha")
})
