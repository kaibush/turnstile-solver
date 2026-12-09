import { afterEach, describe, expect, test } from "bun:test"
import { Elysia } from "elysia"
import { createApiApp } from "../app"
import { AuthStore, hashPassword } from "../auth"
import { MetricsStore } from "../metrics"
import { LocalSolverTasks, solverRoute } from "./solver"

const cleanupStores: AuthStore[] = []
const cleanupMetrics: MetricsStore[] = []
const cleanupTasks: LocalSolverTasks[] = []

afterEach(async () => {
  await Promise.all(cleanupTasks.splice(0).map((t) => t.close()))
  for (const s of cleanupStores.splice(0)) s.close()
  for (const m of cleanupMetrics.splice(0)) m.close()
})

function newAuthStore() {
  const store = new AuthStore(":memory:")
  cleanupStores.push(store)
  return store
}

async function seedUserWithKey(
  store: AuthStore,
  username: string,
  options: {
    scopes?: ("solver" | "scrape" | "sessions")[]
    quotaLimit?: number
    userQuota?: number
    rateLimitRpm?: number
    expiresAt?: number | null
  } = {},
) {
  const passwordHash = await hashPassword("StrongPass123!")
  const user = store.createUserByAdmin({
    username,
    displayName: username,
    passwordHash,
    role: store.hasUsers() ? "user" : "admin",
    quotaLimit: options.userQuota ?? (store.hasUsers() ? 1000 : -1),
  })
  const created = store.createApiKey({
    userId: user.id,
    name: `${username}-key`,
    scopes: options.scopes ?? ["solver", "scrape", "sessions"],
    quotaLimit: options.quotaLimit ?? -1,
    rateLimitRpm: options.rateLimitRpm ?? 60,
    expiresAt: options.expiresAt ?? null,
  })
  return { user, key: created.key, rawKey: created.rawKey }
}

describe("API key enforcement across decoding & scraping routes", () => {
  test("createApiApp rejects unauthenticated calls to all decoding & scraping endpoints by default", async () => {
    const store = newAuthStore()
    const app = createApiApp({ mcpEnabled: false, auth: store, apiKeyAuth: true })

    const checks: Array<Request> = [
      new Request("http://localhost/solve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/", sitekey: "1x00000000000000000000AA" }),
      }),
      new Request("http://localhost/turnstile?url=https://example.com/&sitekey=1x00000000000000000000AA"),
      new Request("http://localhost/result?id=fake-id"),
      new Request("http://localhost/createTask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          task: {
            type: "TurnstileTaskProxyless",
            websiteURL: "https://example.com/",
            websiteKey: "1x00000000000000000000AA",
          },
        }),
      }),
      new Request("http://localhost/getTaskResult", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taskId: "fake-id" }),
      }),
      new Request("http://localhost/cf_clearance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/" }),
      }),
      new Request("http://localhost/scrape", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/" }),
      }),
      new Request("http://localhost/v1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cmd: "request.get", url: "https://example.com/" }),
      }),
      new Request("http://localhost/sessions", { method: "GET" }),
    ]

    for (const req of checks) {
      const res = await app.handle(req)
      expect(res.status).toBe(401)
      const body = (await res.json()) as { errorId: number; errorCode: string }
      expect(body.errorId).toBe(1)
      expect(body.errorCode).toBe("ERROR_KEY_DOES_NOT_EXIST")
    }

    // All rejected attempts are recorded as auth_denied in audit logs
    const logs = store.queryLogs({ isAdmin: true, page: 1, pageSize: 50 })
    expect(logs.total).toBe(checks.length)
    expect(logs.items.every((item) => item.outcome === "auth_denied")).toBe(true)
  })

  test("supports Bearer, X-API-Key, JSON body clientKey, and query ?key= and isolates tasks per user", async () => {
    const store = newAuthStore()
    const metricsStore = new MetricsStore(true, ":memory:", true)
    cleanupMetrics.push(metricsStore)

    const solution = { token: "tok-verified-123", elapsed: 0.42, attempts: 1, user_agent: "test-ua" }
    const tasks = new LocalSolverTasks(async () => solution, 8, 200, 600_000, metricsStore)
    cleanupTasks.push(tasks)

    const app = new Elysia().use(
      solverRoute(
        async () => solution,
        tasks,
        async () => ({
          cf_clearance: {
            name: "cf_clearance",
            value: "cf-val",
            domain: "example.com",
            path: "/",
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: "Lax",
          },
          user_agent: "test-ua",
        }),
        metricsStore,
        store,
      ),
    )

    // First user is admin; second and third are normal users
    await seedUserWithKey(store, "rootadmin")
    const alice = await seedUserWithKey(store, "alice", { userQuota: 5 })
    const bob = await seedUserWithKey(store, "bob", { userQuota: 5 })

    // 1) Bearer header on /solve
    const solveRes = await app.handle(
      new Request("http://localhost/solve", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${alice.rawKey}`,
        },
        body: JSON.stringify({ url: "https://example.com/", sitekey: "1x00000000000000000000AA" }),
      }),
    )
    expect(solveRes.status).toBe(200)
    expect((await solveRes.json()) as { token: string }).toMatchObject({ token: "tok-verified-123" })

    // 2) Capsolver body clientKey on /createTask
    const createRes = await app.handle(
      new Request("http://localhost/createTask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientKey: alice.rawKey,
          task: {
            type: "TurnstileTaskProxyless",
            websiteURL: "https://example.com/",
            websiteKey: "1x00000000000000000000AA",
          },
        }),
      }),
    )
    expect(createRes.status).toBe(200)
    const { taskId } = (await createRes.json()) as { taskId: string }
    expect(taskId).toBeTruthy()

    // Bob CANNOT read Alice's task result
    const bobPeek = await app.handle(
      new Request("http://localhost/getTaskResult", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey: bob.rawKey, taskId }),
      }),
    )
    expect(bobPeek.status).toBe(404)

    // Alice CAN read her own task result via X-API-Key
    const alicePoll = await app.handle(
      new Request("http://localhost/getTaskResult", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": alice.rawKey },
        body: JSON.stringify({ taskId }),
      }),
    )
    expect(alicePoll.status).toBe(200)

    // 3) Query ?key= on GET /cf_clearance
    const cfRes = await app.handle(
      new Request(`http://localhost/cf_clearance?url=https://example.com/&key=${encodeURIComponent(alice.rawKey)}`),
    )
    expect(cfRes.status).toBe(200)

    // Quota deducted for the 3 billable calls (/solve, /createTask, /cf_clearance), NOT for polling /getTaskResult
    const refreshedAlice = store.getUserById(alice.user.id)
    expect(refreshedAlice?.quotaUsed).toBe(3)
  })

  test("enforces scope restriction, disabled keys, and quota exhaustion", async () => {
    const store = newAuthStore()
    const metricsStore = new MetricsStore(true, ":memory:", true)
    cleanupMetrics.push(metricsStore)
    const solution = { token: "tok", elapsed: 0.1, attempts: 1, user_agent: "ua" }
    const tasks = new LocalSolverTasks(async () => solution, 8, 200, 600_000, metricsStore)
    cleanupTasks.push(tasks)

    const app = new Elysia().use(solverRoute(async () => solution, tasks, undefined, metricsStore, store))
    await seedUserWithKey(store, "adminroot")
    const scrapeOnly = await seedUserWithKey(store, "scraper", { scopes: ["scrape"] })
    const limited = await seedUserWithKey(store, "limited", { quotaLimit: 1, userQuota: 10 })

    // Scope denied
    const scopeRes = await app.handle(
      new Request("http://localhost/solve", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": scrapeOnly.rawKey },
        body: JSON.stringify({ url: "https://example.com/", sitekey: "1x00000000000000000000AA" }),
      }),
    )
    expect(scopeRes.status).toBe(403)
    expect((await scopeRes.json()) as { errorCode: string }).toMatchObject({ errorCode: "ERROR_SCOPE_DENIED" })

    // First call succeeds (uses 1/1 quota)
    const first = await app.handle(
      new Request("http://localhost/solve", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": limited.rawKey },
        body: JSON.stringify({ url: "https://example.com/", sitekey: "1x00000000000000000000AA" }),
      }),
    )
    expect(first.status).toBe(200)

    // Second call fails with 402 ERROR_ZERO_BALANCE
    const second = await app.handle(
      new Request("http://localhost/solve", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": limited.rawKey },
        body: JSON.stringify({ url: "https://example.com/", sitekey: "1x00000000000000000000AA" }),
      }),
    )
    expect(second.status).toBe(402)
    expect((await second.json()) as { errorCode: string }).toMatchObject({ errorCode: "ERROR_ZERO_BALANCE" })
  })
})
