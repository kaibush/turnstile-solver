import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Elysia } from "elysia"
import { adminRoute } from "../routes/admin"
import { authRoute } from "../routes/auth"
import { consoleApiRoute } from "../routes/consoleApi"
import { consoleStaticRoute } from "../routes/consoleStatic"
import { keysRoute } from "../routes/keys"
import {
  AuthStore,
  decryptSecret,
  encryptSecret,
  enforceApiKey,
  extractApiKey,
  generateApiKey,
  getClientIp,
  hashPassword,
  recordApiUsage,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "./index"

function createTestApp(store: AuthStore, staticDir?: string) {
  return new Elysia()
    .use(authRoute(store))
    .use(keysRoute(store))
    .use(
      consoleApiRoute(store, () => ({
        version: "2.0.0-test",
        uptimeSeconds: 42,
        pool: { total: 2, busy: 1, available: 1, restarts: 0, avgRestarts: 0, stalled: 0, live: 2 },
        activeSolverTasks: 1,
      })),
    )
    .use(adminRoute(store))
    .use(consoleStaticRoute(staticDir))
}

async function reqJson(
  app: ReturnType<typeof createTestApp>,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...options.headers }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers["Content-Type"] = "application/json"
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    }),
  )
  const json = await response.json()
  return { status: response.status, json, headers: response.headers }
}

const tempDirs: string[] = []
const openStores: AuthStore[] = []

function makeStore(dbPath = ":memory:"): AuthStore {
  const store = new AuthStore(dbPath)
  openStores.push(store)
  return store
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trawl-auth-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (openStores.length > 0) {
    openStores.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("crypto primitives", () => {
  test("password hashing, JWT sign/verify, API key generation, and AES-256-GCM encryption", async () => {
    const hash = await hashPassword("super-secret-123")
    expect(await verifyPassword("super-secret-123", hash)).toBe(true)
    expect(await verifyPassword("wrong-password", hash)).toBe(false)

    const secret = "a".repeat(64)
    const token = signJwt({ sub: "user-1", role: "admin", username: "alice" }, secret, 3600)
    const decoded = verifyJwt(token, secret)
    expect(decoded).not.toBeNull()
    expect(decoded?.sub).toBe("user-1")
    expect(decoded?.role).toBe("admin")
    expect(decoded?.username).toBe("alice")
    expect(verifyJwt(token, "b".repeat(64))).toBeNull()
    expect(verifyJwt(`${token}tampered`, secret)).toBeNull()
    expect(verifyJwt(signJwt({ sub: "user-1", role: "user", username: "bob" }, secret, -10), secret)).toBeNull()

    const generated = generateApiKey()
    expect(generated.rawKey.startsWith("sk-trawl-")).toBe(true)
    expect(generated.rawKey.length).toBe("sk-trawl-".length + 32)
    expect(generated.keyPrefix).toBe(generated.rawKey.slice(0, 14))
    expect(generated.keySuffix).toBe(generated.rawKey.slice(-4))
    expect(generated.keyHash).toHaveLength(64)

    const encrypted = encryptSecret(generated.rawKey, secret)
    expect(encrypted).not.toContain(generated.rawKey)
    expect(decryptSecret(encrypted, secret)).toBe(generated.rawKey)
    expect(() => decryptSecret(encrypted, "c".repeat(64))).toThrow()
  })
})

describe("auth registration, bootstrap, login, profile, and password change", () => {
  test("first user becomes admin with unlimited quota; second becomes regular user; registration toggle blocks new signups", async () => {
    const store = makeStore()
    const app = createTestApp(store)

    const statusBefore = await reqJson(app, "GET", "/api/auth/bootstrap-status")
    expect(statusBefore.status).toBe(200)
    expect(statusBefore.json.data.hasUsers).toBe(false)
    expect(statusBefore.json.data.allowRegistration).toBe(true)

    const first = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "admin_one", password: "password123", displayName: "Admin One", email: "admin@example.com" },
    })
    expect(first.status).toBe(201)
    expect(first.json.ok).toBe(true)
    expect(first.json.data.user.role).toBe("admin")
    expect(first.json.data.user.quotaLimit).toBe(-1)
    expect(typeof first.json.data.token).toBe("string")
    const adminToken = first.json.data.token

    const second = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "regular_user", password: "password123", email: "user@example.com" },
    })
    expect(second.status).toBe(201)
    expect(second.json.data.user.role).toBe("user")
    expect(second.json.data.user.quotaLimit).toBe(10_000)

    const toggle = await reqJson(app, "PATCH", "/api/admin/settings", {
      token: adminToken,
      body: { allowRegistration: false },
    })
    expect(toggle.status).toBe(200)
    expect(toggle.json.data.settings.allowRegistration).toBe(false)

    const blocked = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "third_user", password: "password123" },
    })
    expect(blocked.status).toBe(403)
    expect(blocked.json.errorCode).toBe("REGISTRATION_DISABLED")
  })

  test("ensureBootstrapAdmin seeds admin only when database has no users", async () => {
    const store = makeStore()
    const seeded = await store.ensureBootstrapAdmin({ username: "bootadmin", password: "bootpassword" })
    expect(seeded).not.toBeNull()
    expect(seeded?.role).toBe("admin")
    expect(seeded?.quotaLimit).toBe(-1)

    const secondAttempt = await store.ensureBootstrapAdmin({ username: "otheradmin", password: "otherpassword" })
    expect(secondAttempt).toBeNull()
    expect(store.countUsers()).toBe(1)
  })

  test("login, disabled account check, cookie auth, profile update, and password change", async () => {
    const store = makeStore()
    const app = createTestApp(store)

    const regAdmin = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "rootadmin", password: "adminpassword", email: "root@example.com" },
    })
    const adminToken = regAdmin.json.data.token

    const regUser = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "alice", password: "alicepassword", email: "alice@example.com" },
    })
    const userId = regUser.json.data.user.id
    const userToken = regUser.json.data.token

    const badLogin = await reqJson(app, "POST", "/api/auth/login", {
      body: { username: "alice", password: "wrongpassword" },
    })
    expect(badLogin.status).toBe(401)

    const emailLogin = await reqJson(app, "POST", "/api/auth/login", {
      body: { username: "alice@example.com", password: "alicepassword" },
    })
    expect(emailLogin.status).toBe(200)
    expect(emailLogin.json.data.user.username).toBe("alice")
    expect(emailLogin.json.data.user.lastLoginAt).toBeGreaterThan(0)

    const meCookie = await reqJson(app, "GET", "/api/auth/me", {
      headers: { Cookie: `trawl_session=${encodeURIComponent(userToken)}` },
    })
    expect(meCookie.status).toBe(200)
    expect(meCookie.json.data.user.username).toBe("alice")

    const profileUpdate = await reqJson(app, "PATCH", "/api/auth/profile", {
      token: userToken,
      body: { displayName: "Alice Cooper", email: "alice.new@example.com" },
    })
    expect(profileUpdate.status).toBe(200)
    expect(profileUpdate.json.data.user.displayName).toBe("Alice Cooper")
    expect(profileUpdate.json.data.user.email).toBe("alice.new@example.com")

    const badPassChange = await reqJson(app, "POST", "/api/auth/change-password", {
      token: userToken,
      body: { currentPassword: "wrong", newPassword: "newpassword123" },
    })
    expect(badPassChange.status).toBe(400)

    const goodPassChange = await reqJson(app, "POST", "/api/auth/change-password", {
      token: userToken,
      body: { currentPassword: "alicepassword", newPassword: "newpassword123" },
    })
    expect(goodPassChange.status).toBe(200)

    const oldPassLogin = await reqJson(app, "POST", "/api/auth/login", {
      body: { username: "alice", password: "alicepassword" },
    })
    expect(oldPassLogin.status).toBe(401)

    const newPassLogin = await reqJson(app, "POST", "/api/auth/login", {
      body: { username: "alice", password: "newpassword123" },
    })
    expect(newPassLogin.status).toBe(200)

    await reqJson(app, "PATCH", `/api/admin/users/${userId}`, {
      token: adminToken,
      body: { status: "disabled" },
    })

    const disabledLogin = await reqJson(app, "POST", "/api/auth/login", {
      body: { username: "alice", password: "newpassword123" },
    })
    expect(disabledLogin.status).toBe(403)
    expect(disabledLogin.json.errorCode).toBe("ACCOUNT_DISABLED")

    const disabledMe = await reqJson(app, "GET", "/api/auth/me", { token: userToken })
    expect(disabledMe.status).toBe(401)
  })
})

describe("API key management and enforcement", () => {
  test("key CRUD, masking, reveal, scope, IP allowlist, expiry, RPM, and quota enforcement", async () => {
    const store = makeStore()
    const app = createTestApp(store)

    const adminReg = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "admin", password: "password123" },
    })
    const adminToken = adminReg.json.data.token

    await reqJson(app, "PATCH", "/api/admin/settings", {
      token: adminToken,
      body: { requireApiKeyAuth: true },
    })

    const created = await reqJson(app, "POST", "/api/keys", {
      token: adminToken,
      body: {
        name: "Solver Key",
        scopes: ["solver"],
        quotaLimit: 2,
        rateLimitRpm: 2,
        allowedIps: ["203.0.113.10", "10.20."],
      },
    })
    expect(created.status).toBe(201)
    const { key, rawKey } = created.json.data
    expect(rawKey.startsWith("sk-trawl-")).toBe(true)
    expect(key.maskedKey).toBe(`${rawKey.slice(0, 14)}****${rawKey.slice(-4)}`)

    const revealed = await reqJson(app, "GET", `/api/keys/${key.id}/reveal`, { token: adminToken })
    expect(revealed.status).toBe(200)
    expect(revealed.json.data.rawKey).toBe(rawKey)

    // Extraction precedence & client IP
    const extractReq = new Request("http://localhost/solve?key=qkey", {
      headers: {
        "x-api-key": "header-key",
        "x-forwarded-for": "203.0.113.10, 10.0.0.1",
      },
    })
    expect(extractApiKey(extractReq, { clientKey: "body-key" }, { key: "qkey" })).toBe("header-key")
    expect(getClientIp(extractReq)).toBe("203.0.113.10")

    // Missing key -> 401
    const missing = enforceApiKey({
      store,
      request: new Request("http://localhost/solve"),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(missing.allowed).toBe(false)
    if (!missing.allowed) {
      expect(missing.status).toBe(401)
      expect(missing.body.errorCode).toBe("ERROR_KEY_DOES_NOT_EXIST")
    }

    // Wrong scope -> 403
    const wrongScope = enforceApiKey({
      store,
      request: new Request("http://localhost/scrape", {
        headers: { Authorization: `Bearer ${rawKey}`, "x-real-ip": "203.0.113.10" },
      }),
      scope: "scrape",
      endpoint: "/scrape",
    })
    expect(wrongScope.allowed).toBe(false)
    if (!wrongScope.allowed) {
      expect(wrongScope.status).toBe(403)
      expect(wrongScope.body.errorCode).toBe("ERROR_SCOPE_DENIED")
    }

    // Disallowed IP -> 403
    const badIp = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "cf-connecting-ip": "198.51.100.5" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(badIp.allowed).toBe(false)
    if (!badIp.allowed) {
      expect(badIp.status).toBe(403)
      expect(badIp.body.errorCode).toBe("ERROR_IP_NOT_ALLOWED")
    }

    // Allowed exact IP (1st call) & prefix IP (2nd call)
    const ok1 = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "x-real-ip": "203.0.113.10" },
      }),
      scope: "solver",
      endpoint: "/solve",
      targetUrl: "https://target.example.com/challenge",
    })
    expect(ok1.allowed).toBe(true)
    if (ok1.allowed) {
      recordApiUsage({
        store,
        auth: ok1.auth,
        request: new Request("http://localhost/solve", { headers: { "x-real-ip": "203.0.113.10" } }),
        endpoint: "/solve",
        targetUrl: "https://target.example.com/challenge",
        statusCode: 200,
        outcome: "success",
        durationMs: 120,
        quotaCost: 1,
      })
    }

    const ok2 = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-real-ip": "10.20.44.5" },
      }),
      body: { clientKey: rawKey },
      scope: "solver",
      endpoint: "/solve",
    })
    expect(ok2.allowed).toBe(true)
    if (ok2.allowed) {
      recordApiUsage({
        store,
        auth: ok2.auth,
        request: new Request("http://localhost/solve", { headers: { "x-real-ip": "10.20.44.5" } }),
        endpoint: "/solve",
        statusCode: 200,
        outcome: "success",
        durationMs: 80,
        quotaCost: 1,
      })
    }

    // 3rd call in same minute -> RPM limit 429
    const rateLimited = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "x-real-ip": "203.0.113.10" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(rateLimited.allowed).toBe(false)
    if (!rateLimited.allowed) {
      expect(rateLimited.status).toBe(429)
      expect(rateLimited.body.errorCode).toBe("ERROR_RATE_LIMIT_EXCEEDED")
      expect(Number(rateLimited.headers?.["Retry-After"])).toBeGreaterThanOrEqual(1)
    }

    // Raise RPM so we hit key quota limit (quotaUsed=2, quotaLimit=2) -> 402
    await reqJson(app, "PATCH", `/api/keys/${key.id}`, {
      token: adminToken,
      body: { rateLimitRpm: 100 },
    })
    const quotaExceeded = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "x-real-ip": "203.0.113.10" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(quotaExceeded.allowed).toBe(false)
    if (!quotaExceeded.allowed) {
      expect(quotaExceeded.status).toBe(402)
      expect(quotaExceeded.body.errorCode).toBe("ERROR_ZERO_BALANCE")
    }

    // Expired key -> 403 ERROR_KEY_EXPIRED
    await reqJson(app, "PATCH", `/api/keys/${key.id}`, {
      token: adminToken,
      body: { quotaLimit: 10, expiresAt: Date.now() - 10_000 },
    })
    const expired = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "x-real-ip": "203.0.113.10" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(expired.allowed).toBe(false)
    if (!expired.allowed) {
      expect(expired.status).toBe(403)
      expect(expired.body.errorCode).toBe("ERROR_KEY_EXPIRED")
    }

    // Disabled key -> 403 ERROR_KEY_DISABLED
    await reqJson(app, "PATCH", `/api/keys/${key.id}`, {
      token: adminToken,
      body: { status: "disabled", expiresAt: null },
    })
    const disabled = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": rawKey, "x-real-ip": "203.0.113.10" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(disabled.allowed).toBe(false)
    if (!disabled.allowed) {
      expect(disabled.status).toBe(403)
      expect(disabled.body.errorCode).toBe("ERROR_KEY_DISABLED")
    }

    // Delete key
    const deleted = await reqJson(app, "DELETE", `/api/keys/${key.id}`, { token: adminToken })
    expect(deleted.status).toBe(200)
    expect(store.getApiKeyById(key.id)).toBeNull()
  })

  test("requireApiKeyAuth=false allows keyless requests while still validating provided keys", async () => {
    const store = makeStore()
    expect(store.getSettings().requireApiKeyAuth).toBe(true)
    store.updateSettings({ requireApiKeyAuth: false })
    const noKey = enforceApiKey({
      store,
      request: new Request("http://localhost/solve"),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(noKey.allowed).toBe(true)
    if (noKey.allowed) expect(noKey.auth).toBeNull()

    const badProvidedKey = enforceApiKey({
      store,
      request: new Request("http://localhost/solve", {
        headers: { "x-api-key": "sk-trawl-invalid" },
      }),
      scope: "solver",
      endpoint: "/solve",
    })
    expect(badProvidedKey.allowed).toBe(false)
  })
})

describe("multi-user isolation and admin protections", () => {
  test("User B cannot access User A's keys, logs, or admin endpoints; non-admin quota/key caps enforced", async () => {
    const store = makeStore()
    const app = createTestApp(store)

    const adminReg = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "admin", password: "password123" },
    })
    const adminToken = adminReg.json.data.token

    await reqJson(app, "PATCH", "/api/admin/settings", {
      token: adminToken,
      body: { maxKeysPerUser: 1, defaultUserQuota: 100, defaultKeyRpm: 30 },
    })

    const userAReg = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "user_a", password: "password123" },
    })
    const userAToken = userAReg.json.data.token
    const userAId = userAReg.json.data.user.id

    const userBReg = await reqJson(app, "POST", "/api/auth/register", {
      body: { username: "user_b", password: "password123" },
    })
    const userBToken = userBReg.json.data.token

    const keyARes = await reqJson(app, "POST", "/api/keys", {
      token: userAToken,
      body: { name: "User A Key", quotaLimit: 50, rateLimitRpm: 20 },
    })
    expect(keyARes.status).toBe(201)
    const keyA = keyARes.json.data.key

    // User A hits maxKeysPerUser = 1
    const secondKeyA = await reqJson(app, "POST", "/api/keys", {
      token: userAToken,
      body: { name: "User A Key 2" },
    })
    expect(secondKeyA.status).toBe(403)
    expect(secondKeyA.json.errorCode).toBe("MAX_KEYS_REACHED")

    // User A cannot raise own key quota beyond existing/allowed
    const raiseQuota = await reqJson(app, "PATCH", `/api/keys/${keyA.id}`, {
      token: userAToken,
      body: { quotaLimit: 500 },
    })
    expect(raiseQuota.status).toBe(403)

    // Record usage log for User A
    store.consumeQuotaAndLog({
      userId: userAId,
      username: "user_a",
      apiKeyId: keyA.id,
      apiKeyName: keyA.name,
      apiKeyPrefix: keyA.keyPrefix,
      endpoint: "/solve",
      targetUrl: "https://secret-a.example.com",
      statusCode: 200,
      outcome: "success",
      durationMs: 250,
      quotaCost: 1,
    })

    // User B tries to list, reveal, update, delete User A's key
    const listAsB = await reqJson(app, "GET", `/api/keys?scope=all&userId=${userAId}`, { token: userBToken })
    expect(listAsB.status).toBe(200)
    expect(listAsB.json.data.items).toHaveLength(0)

    expect((await reqJson(app, "GET", `/api/keys/${keyA.id}/reveal`, { token: userBToken })).status).toBe(403)
    expect(
      (await reqJson(app, "PATCH", `/api/keys/${keyA.id}`, { token: userBToken, body: { name: "Hacked" } })).status,
    ).toBe(403)
    expect((await reqJson(app, "DELETE", `/api/keys/${keyA.id}`, { token: userBToken })).status).toBe(403)

    // User B cannot see User A's logs or global overview
    const logsAsB = await reqJson(app, "GET", `/api/console/logs?userId=${userAId}`, { token: userBToken })
    expect(logsAsB.status).toBe(200)
    expect(logsAsB.json.data.items).toHaveLength(0)

    const overviewAsB = await reqJson(app, "GET", "/api/console/overview?scope=all", { token: userBToken })
    expect(overviewAsB.status).toBe(200)
    expect(overviewAsB.json.data.scope).toBe("mine")
    expect(overviewAsB.json.data.summary.totalRequests).toBe(0)

    // Admin sees global overview and logs
    const overviewAsAdmin = await reqJson(app, "GET", "/api/console/overview?scope=all", { token: adminToken })
    expect(overviewAsAdmin.status).toBe(200)
    expect(overviewAsAdmin.json.data.scope).toBe("all")
    expect(overviewAsAdmin.json.data.summary.totalRequests).toBe(1)
    expect(overviewAsAdmin.json.data.timeline).toHaveLength(24)
    expect(overviewAsAdmin.json.data.system.version).toBe("2.0.0-test")
    expect(overviewAsAdmin.json.data.topDomains[0]?.domain).toBe("secret-a.example.com")

    // User B cannot access /api/admin/*
    expect((await reqJson(app, "GET", "/api/admin/users", { token: userBToken })).status).toBe(403)
    expect((await reqJson(app, "GET", "/api/admin/settings", { token: userBToken })).status).toBe(403)
    expect(
      (await reqJson(app, "PATCH", "/api/admin/settings", { token: userBToken, body: { siteName: "Pwned" } })).status,
    ).toBe(403)
  })

  test("admin user management protects the last active admin and persists settings to SQLite", async () => {
    const dir = makeTempDir()
    const dbPath = join(dir, "auth.sqlite")
    const store1 = makeStore(dbPath)
    const app1 = createTestApp(store1)

    const admin1Reg = await reqJson(app1, "POST", "/api/auth/register", {
      body: { username: "solo_admin", password: "password123" },
    })
    const admin1Id = admin1Reg.json.data.user.id
    const admin1Token = admin1Reg.json.data.token

    // Cannot demote, disable, or delete last active admin
    const demoteLast = await reqJson(app1, "PATCH", `/api/admin/users/${admin1Id}`, {
      token: admin1Token,
      body: { role: "user" },
    })
    expect(demoteLast.status).toBe(400)
    expect(demoteLast.json.errorCode).toBe("LAST_ADMIN")

    const disableLast = await reqJson(app1, "PATCH", `/api/admin/users/${admin1Id}`, {
      token: admin1Token,
      body: { status: "disabled" },
    })
    expect(disableLast.status).toBe(400)
    expect(disableLast.json.errorCode).toBe("LAST_ADMIN")

    const deleteLast = await reqJson(app1, "DELETE", `/api/admin/users/${admin1Id}`, {
      token: admin1Token,
    })
    expect(deleteLast.status).toBe(400)
    expect(deleteLast.json.errorCode).toBe("LAST_ADMIN")

    // Create second admin & regular user
    const createdAdmin2 = await reqJson(app1, "POST", "/api/admin/users", {
      token: admin1Token,
      body: { username: "backup_admin", password: "password123", role: "admin", quotaLimit: -1 },
    })
    expect(createdAdmin2.status).toBe(201)
    const admin2Id = createdAdmin2.json.data.user.id

    // Now demoting backup_admin works, and deleting it works
    const demoteBackup = await reqJson(app1, "PATCH", `/api/admin/users/${admin2Id}`, {
      token: admin1Token,
      body: { role: "user", quotaLimit: 250 },
    })
    expect(demoteBackup.status).toBe(200)
    expect(demoteBackup.json.data.user.role).toBe("user")
    expect(demoteBackup.json.data.user.quotaLimit).toBe(250)

    const delBackup = await reqJson(app1, "DELETE", `/api/admin/users/${admin2Id}`, {
      token: admin1Token,
    })
    expect(delBackup.status).toBe(200)

    // Update settings and verify persistence across reopen
    const updatedSettings = await reqJson(app1, "PATCH", "/api/admin/settings", {
      token: admin1Token,
      body: {
        siteName: "Acme Trawl",
        announcement: "Scheduled maintenance Friday",
        allowRegistration: false,
        requireApiKeyAuth: true,
        defaultUserQuota: 5000,
        defaultKeyRpm: 120,
        maxKeysPerUser: 5,
      },
    })
    expect(updatedSettings.status).toBe(200)
    store1.close()

    const store2 = makeStore(dbPath)
    const persisted = store2.getSettings()
    expect(persisted).toEqual({
      siteName: "Acme Trawl",
      announcement: "Scheduled maintenance Friday",
      allowRegistration: false,
      requireApiKeyAuth: true,
      defaultUserQuota: 5000,
      defaultKeyRpm: 120,
      maxKeysPerUser: 5,
    })
  })
})

describe("consoleStaticRoute", () => {
  test("redirects /console -> console/, serves assets & SPA fallback, blocks traversal, handles missing build", async () => {
    const dir = makeTempDir()
    const missingApp = createTestApp(makeStore(), join(dir, "missing-dist"))

    const redirect = await missingApp.handle(new Request("http://localhost/console"))
    expect(redirect.status).toBe(302)
    expect(redirect.headers.get("location")).toBe("console/")

    const notBuiltJson = await missingApp.handle(new Request("http://localhost/console/"))
    expect(notBuiltJson.status).toBe(503)
    expect((await notBuiltJson.json()).errorCode).toBe("CONSOLE_NOT_BUILT")

    const distDir = join(dir, "dist")
    mkdirSync(join(distDir, "assets"), { recursive: true })
    writeFileSync(join(distDir, "index.html"), "<!doctype html><html><body>Trawl Console</body></html>")
    writeFileSync(join(distDir, "assets", "app.js"), "console.log('ok')")

    const app = createTestApp(makeStore(), distDir)

    const indexRes = await app.handle(new Request("http://localhost/console/"))
    expect(indexRes.status).toBe(200)
    expect(indexRes.headers.get("cache-control")).toBe("no-store")
    expect(await indexRes.text()).toContain("Trawl Console")

    const spaRoute = await app.handle(new Request("http://localhost/console/keys/123"))
    expect(spaRoute.status).toBe(200)
    expect(await spaRoute.text()).toContain("Trawl Console")

    const assetRes = await app.handle(new Request("http://localhost/console/assets/app.js"))
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get("content-type")).toContain("javascript")
    expect(assetRes.headers.get("cache-control")).toContain("immutable")

    const traversalEncoded = await app.handle(
      new Request("http://localhost/console/assets/%2e%2e%2f%2e%2e%2fsecret.txt"),
    )
    expect(traversalEncoded.status).toBe(403)

    const traversalNormalized = await app.handle(new Request("http://localhost/console/%2e%2e/secret.txt"))
    expect([403, 404]).toContain(traversalNormalized.status)
  })
})
