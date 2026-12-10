import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Elysia } from "elysia"
import { createApiApp } from "../app"
import { AuthStore, hashPassword, serializeLogPayload } from "../auth"
import { MetricsStore } from "../metrics"
import { LocalSolverTasks, solverRoute } from "./solver"

const cleanupStores: AuthStore[] = []
const cleanupMetrics: MetricsStore[] = []
const cleanupTasks: LocalSolverTasks[] = []
const cleanupDirs: string[] = []

afterEach(async () => {
  await Promise.all(cleanupTasks.splice(0).map((t) => t.close()))
  for (const s of cleanupStores.splice(0)) s.close()
  for (const m of cleanupMetrics.splice(0)) m.close()
  for (const d of cleanupDirs.splice(0)) rmSync(d, { recursive: true, force: true })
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

    // All rejected attempts are recorded as auth_denied in audit logs with request/response payloads
    const logs = store.queryLogs({ isAdmin: true, page: 1, pageSize: 50 })
    expect(logs.total).toBe(checks.length)
    expect(logs.items.every((item) => item.outcome === "auth_denied")).toBe(true)
    expect(logs.items.every((item) => item.responseBody?.includes("ERROR_KEY_DOES_NOT_EXIST"))).toBe(true)
    const solveDenied = logs.items.find((item) => item.endpoint === "POST /solve")
    expect(solveDenied?.requestBody).toContain("https://example.com/")
    const resultDenied = logs.items.find((item) => item.endpoint === "GET /result")
    expect(resultDenied?.requestBody).toContain("fake-id")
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

    // Wait for background task to settle so getTaskResult and /result see "ready" with solved token
    await new Promise((r) => setTimeout(r, 20))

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

    // Alice CAN also poll via GET /result
    const aliceGetResult = await app.handle(
      new Request(`http://localhost/result?id=${encodeURIComponent(taskId)}&key=${encodeURIComponent(alice.rawKey)}`),
    )
    expect(aliceGetResult.status).toBe(200)

    // 3) Query ?key= on GET /cf_clearance
    const cfRes = await app.handle(
      new Request(`http://localhost/cf_clearance?url=https://example.com/&key=${encodeURIComponent(alice.rawKey)}`),
    )
    expect(cfRes.status).toBe(200)

    // Quota deducted for the 3 billable calls (/solve, /createTask, /cf_clearance), NOT for polling /getTaskResult or /result
    const refreshedAlice = store.getUserById(alice.user.id)
    expect(refreshedAlice?.quotaUsed).toBe(3)

    // Verify all endpoints appear in usage logs with sanitized requestBody and complete responseBody
    const allLogs = store.queryLogs({ isAdmin: true, page: 1, pageSize: 50 })
    const endpoints = allLogs.items.map((item) => item.endpoint)
    expect(endpoints).toContain("POST /solve")
    expect(endpoints).toContain("POST /createTask")
    expect(endpoints).toContain("POST /getTaskResult")
    expect(endpoints).toContain("GET /result")
    expect(endpoints).toContain("GET /cf_clearance")

    const solveLog = allLogs.items.find((item) => item.endpoint === "POST /solve")
    expect(solveLog?.quotaCost).toBe(1)
    expect(solveLog?.requestBody).toContain("1x00000000000000000000AA")
    expect(solveLog?.responseBody).toContain("tok-verified-123")

    const createLog = allLogs.items.find((item) => item.endpoint === "POST /createTask")
    expect(createLog?.quotaCost).toBe(1)
    expect(createLog?.requestBody).toContain("[REDACTED]")
    expect(createLog?.requestBody).not.toContain(alice.rawKey)
    expect(createLog?.responseBody).toContain(taskId)

    const alicePollLog = allLogs.items.find(
      (item) => item.endpoint === "POST /getTaskResult" && item.username === "alice",
    )
    expect(alicePollLog?.statusCode).toBe(200)
    expect(alicePollLog?.outcome).toBe("success")
    expect(alicePollLog?.quotaCost).toBe(0)
    expect(alicePollLog?.requestBody).toContain(taskId)
    expect(alicePollLog?.responseBody).toContain('"status":"ready"')
    expect(alicePollLog?.responseBody).toContain("tok-verified-123")

    const bobPeekLog = allLogs.items.find((item) => item.endpoint === "POST /getTaskResult" && item.username === "bob")
    expect(bobPeekLog?.statusCode).toBe(404)
    expect(bobPeekLog?.outcome).toBe("error")
    expect(bobPeekLog?.quotaCost).toBe(0)
    expect(bobPeekLog?.requestBody).toContain("[REDACTED]")
    expect(bobPeekLog?.requestBody).not.toContain(bob.rawKey)
    expect(bobPeekLog?.responseBody).toContain("ERROR_WRONG_CAPTCHA_ID")

    const resultLog = allLogs.items.find((item) => item.endpoint === "GET /result")
    expect(resultLog?.statusCode).toBe(200)
    expect(resultLog?.quotaCost).toBe(0)
    expect(resultLog?.requestBody).toContain("[REDACTED]")
    expect(resultLog?.requestBody).not.toContain(alice.rawKey)
    expect(resultLog?.responseBody).toContain("tok-verified-123")

    const cfLog = allLogs.items.find((item) => item.endpoint === "GET /cf_clearance")
    expect(cfLog?.statusCode).toBe(200)
    expect(cfLog?.quotaCost).toBe(1)
    expect(cfLog?.requestBody).toContain("[REDACTED]")
    expect(cfLog?.requestBody).not.toContain(alice.rawKey)
    expect(cfLog?.responseBody).toContain('"status":"ready"')
    expect(cfLog?.responseBody).toContain("cf-val")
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

  test("migrates legacy usage_logs table without request_body/response_body and supports /sessions endpoint prefix filtering", () => {
    const dir = mkdtempSync(join(tmpdir(), "trawl-auth-migrate-"))
    cleanupDirs.push(dir)
    const dbPath = join(dir, "legacy-auth.sqlite")

    // Seed a legacy SQLite DB whose usage_logs table lacks request_body and response_body
    const legacyDb = new Database(dbPath, { create: true })
    legacyDb.run(`CREATE TABLE usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL,
      user_id TEXT,
      username TEXT,
      api_key_id TEXT,
      api_key_name TEXT,
      api_key_prefix TEXT,
      endpoint TEXT NOT NULL,
      target_domain TEXT,
      status_code INTEGER NOT NULL,
      outcome TEXT NOT NULL,
      error_code TEXT,
      error_message TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      quota_cost INTEGER NOT NULL DEFAULT 0,
      client_ip TEXT,
      user_agent TEXT,
      created_at INTEGER NOT NULL
    )`)
    legacyDb
      .query(
        `INSERT INTO usage_logs(
          request_id, endpoint, status_code, outcome, duration_ms, quota_cost, created_at
        ) VALUES ('legacy-req-1', 'POST /createTask', 200, 'success', 12, 1, ?)`,
      )
      .run(Date.now() - 1000)
    legacyDb.close()

    // Opening AuthStore should non-destructively add request_body and response_body
    const migratedStore = new AuthStore(dbPath)
    cleanupStores.push(migratedStore)

    migratedStore.consumeQuotaAndLog({
      requestId: "new-req-sessions-1",
      endpoint: "POST /sessions",
      statusCode: 201,
      outcome: "success",
      durationMs: 45,
      quotaCost: 0,
      requestBody: { id: "s1", apiKey: "secret-key" },
      responseBody: { id: "s1", createdAt: 12345 },
    })
    migratedStore.consumeQuotaAndLog({
      requestId: "new-req-sessions-2",
      endpoint: "POST /sessions/:id/solveCaptchas",
      statusCode: 200,
      outcome: "success",
      durationMs: 30,
      quotaCost: 0,
      requestBody: { awaitTypes: ["turnstile"] },
      responseBody: { attempted: 1, solved: 1 },
    })
    migratedStore.consumeQuotaAndLog({
      requestId: "new-req-solve-1",
      endpoint: "POST /solve",
      statusCode: 200,
      outcome: "success",
      durationMs: 20,
      quotaCost: 1,
      requestBody: { url: "https://example.com/", clientKey: "sk-trawl-secret" },
      responseBody: { token: "solved-tok" },
    })

    const all = migratedStore.queryLogs({ isAdmin: true, page: 1, pageSize: 20 })
    expect(all.total).toBe(4)

    const legacyItem = all.items.find((item) => item.requestId === "legacy-req-1")
    expect(legacyItem?.requestBody).toBeNull()
    expect(legacyItem?.responseBody).toBeNull()

    const sessionLogs = migratedStore.queryLogs({ isAdmin: true, endpoint: "/sessions", page: 1, pageSize: 20 })
    expect(sessionLogs.total).toBe(2)
    expect(sessionLogs.items.map((item) => item.endpoint).sort()).toEqual([
      "POST /sessions",
      "POST /sessions/:id/solveCaptchas",
    ])
    const createdSessionLog = sessionLogs.items.find((item) => item.endpoint === "POST /sessions")
    expect(createdSessionLog?.requestBody).toContain("[REDACTED]")
    expect(createdSessionLog?.requestBody).not.toContain("secret-key")
    expect(createdSessionLog?.responseBody).toContain('"id":"s1"')

    // Filtering by /solve should NOT falsely match POST /sessions/:id/solveCaptchas
    const solveLogs = migratedStore.queryLogs({ isAdmin: true, endpoint: "/solve", page: 1, pageSize: 20 })
    expect(solveLogs.total).toBe(1)
    expect(solveLogs.items[0]?.endpoint).toBe("POST /solve")

    // Large payloads are truncated cleanly
    const longPayload = serializeLogPayload({ html: "x".repeat(500) }, 100)
    expect(longPayload).not.toBeNull()
    expect(longPayload?.endsWith("\n... [truncated]")).toBe(true)
  })

  test("polling /getTaskResult and /result does not consume RPM rate limit", async () => {
    const store = newAuthStore()
    const metricsStore = new MetricsStore(true, ":memory:", true)
    cleanupMetrics.push(metricsStore)
    const { rawKey } = await seedUserWithKey(store, "poller", { rateLimitRpm: 1 })
    const solution = { token: "tok-poll-ok", elapsed: 0.4, attempts: 1, user_agent: "ua" }
    const tasks = new LocalSolverTasks(async () => solution, 8, 200, 600_000, metricsStore)
    cleanupTasks.push(tasks)
    const app = new Elysia().use(
      solverRoute(
        async () => solution,
        tasks,
        async () => ({
          cf_clearance: {
            name: "cf_clearance",
            value: "val",
            domain: "example.com",
            path: "/",
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: "Lax",
          },
          user_agent: "ua",
        }),
        metricsStore,
        store,
      ),
    )

    // Use the single RPM slot to create a task
    const created = await app.handle(
      new Request("http://localhost/createTask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientKey: rawKey,
          task: {
            type: "TurnstileTaskProxyless",
            websiteURL: "https://example.com/",
            websiteKey: "1x00000000000000000000AA",
          },
        }),
      }),
    )
    expect(created.status).toBe(200)
    const { taskId } = (await created.json()) as { taskId: string }

    // Poll /getTaskResult and /result repeatedly — none should trigger 429
    for (let i = 0; i < 5; i++) {
      const pollPost = await app.handle(
        new Request("http://localhost/getTaskResult", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ clientKey: rawKey, taskId }),
        }),
      )
      expect(pollPost.status).toBe(200)

      const pollGet = await app.handle(
        new Request(`http://localhost/result?id=${encodeURIComponent(taskId)}&key=${encodeURIComponent(rawKey)}`),
      )
      expect(pollGet.status).toBe(200)
    }

    // A second /createTask within the same minute still respects the 1 RPM cap
    const secondCreate = await app.handle(
      new Request("http://localhost/createTask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientKey: rawKey,
          task: {
            type: "TurnstileTaskProxyless",
            websiteURL: "https://example.com/",
            websiteKey: "1x00000000000000000000AA",
          },
        }),
      }),
    )
    expect(secondCreate.status).toBe(429)
    expect(await secondCreate.json()).toMatchObject({ errorCode: "ERROR_RATE_LIMIT_EXCEEDED" })
  })
})
