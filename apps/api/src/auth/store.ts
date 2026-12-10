import { Database } from "bun:sqlite"
import { randomBytes, randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { decryptSecret, encryptSecret, generateApiKey, hashApiKey, hashPassword, maskApiKey } from "./crypto"
import {
  ALL_API_KEY_SCOPES,
  type ApiKeyItem,
  type ApiKeyScope,
  type ApiKeyStatus,
  type AuthorizeKeyResult,
  type LogsPageResult,
  type LogsQuery,
  type OverviewDomainItem,
  type OverviewEndpointItem,
  type OverviewResult,
  type OverviewTimelineBucket,
  type PublicUser,
  type RateLimitCheck,
  type SystemSettings,
  type UsageLogInput,
  type UsageLogItem,
  type UsageOutcome,
  type UserRole,
  type UserStatus,
  type UsersPageResult,
} from "./types"

const MAX_USAGE_LOGS = 100_000
const PRUNE_INTERVAL = 200
const JWT_SECRET_SETTING_KEY = "jwt_secret"

export class AuthStoreError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message)
    this.name = "AuthStoreError"
  }
}

interface UserRow {
  id: string
  username: string
  display_name: string
  email: string | null
  password_hash: string
  role: UserRole
  status: UserStatus
  quota_limit: number
  quota_used: number
  created_at: number
  updated_at: number
  last_login_at: number | null
  key_count?: number
  total_requests?: number
}

interface ApiKeyRow {
  id: string
  user_id: string
  username?: string
  name: string
  key_hash: string
  key_prefix: string
  key_suffix: string
  encrypted_key: string
  status: ApiKeyStatus
  scopes_json: string
  quota_limit: number
  quota_used: number
  rate_limit_rpm: number
  allowed_ips_json: string
  expires_at: number | null
  last_used_at: number | null
  request_count: number
  created_at: number
  updated_at: number
}

interface KeyWithUserRow extends ApiKeyRow {
  u_id: string
  u_username: string
  u_display_name: string
  u_email: string | null
  u_role: UserRole
  u_status: UserStatus
  u_quota_limit: number
  u_quota_used: number
  u_created_at: number
  u_updated_at: number
  u_last_login_at: number | null
}

interface UsageLogRow {
  id: number
  request_id: string
  user_id: string | null
  username: string | null
  api_key_id: string | null
  api_key_name: string | null
  api_key_prefix: string | null
  endpoint: string
  target_domain: string | null
  status_code: number
  outcome: UsageOutcome
  error_code: string | null
  error_message: string | null
  duration_ms: number
  quota_cost: number
  client_ip: string | null
  user_agent: string | null
  request_body: string | null
  response_body: string | null
  created_at: number
}

function defaultRequireApiKeyAuth(): boolean {
  const raw = process.env.AUTH_REQUIRE_API_KEY?.trim()
  if (!raw) return true
  return !/^(0|false|no)$/i.test(raw)
}

function defaultSettings(): SystemSettings {
  return {
    siteName: "Trawl Console",
    announcement: "",
    allowRegistration: true,
    requireApiKeyAuth: defaultRequireApiKeyAuth(),
    defaultUserQuota: 10_000,
    defaultKeyRpm: 600,
    maxKeysPerUser: 10,
  }
}

function parseScopes(json: string): ApiKeyScope[] {
  try {
    const raw = JSON.parse(json)
    if (!Array.isArray(raw)) return [...ALL_API_KEY_SCOPES]
    const valid = raw.filter(
      (item): item is ApiKeyScope =>
        typeof item === "string" && (ALL_API_KEY_SCOPES as readonly string[]).includes(item),
    )
    return valid.length > 0 ? valid : [...ALL_API_KEY_SCOPES]
  } catch {
    return [...ALL_API_KEY_SCOPES]
  }
}

function parseStringArray(json: string): string[] {
  try {
    const raw = JSON.parse(json)
    if (!Array.isArray(raw)) return []
    return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
  } catch {
    return []
  }
}

function mapUserRow(row: UserRow): PublicUser {
  const user: PublicUser = {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    status: row.status,
    quotaLimit: row.quota_limit,
    quotaUsed: row.quota_used,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  }
  if (row.key_count !== undefined) user.keyCount = row.key_count
  if (row.total_requests !== undefined) user.totalRequests = row.total_requests
  return user
}

function mapApiKeyRow(row: ApiKeyRow): ApiKeyItem {
  const item: ApiKeyItem = {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    keySuffix: row.key_suffix,
    maskedKey: maskApiKey(row.key_prefix, row.key_suffix),
    status: row.status,
    scopes: parseScopes(row.scopes_json),
    quotaLimit: row.quota_limit,
    quotaUsed: row.quota_used,
    rateLimitRpm: row.rate_limit_rpm,
    allowedIps: parseStringArray(row.allowed_ips_json),
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    requestCount: row.request_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
  if (row.username !== undefined) item.username = row.username
  return item
}

function mapUsageLogRow(row: UsageLogRow): UsageLogItem {
  return {
    id: row.id,
    requestId: row.request_id,
    userId: row.user_id,
    username: row.username,
    apiKeyId: row.api_key_id,
    apiKeyName: row.api_key_name,
    apiKeyPrefix: row.api_key_prefix,
    endpoint: row.endpoint,
    targetDomain: row.target_domain,
    statusCode: row.status_code,
    outcome: row.outcome,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    durationMs: row.duration_ms,
    quotaCost: row.quota_cost,
    clientIp: row.client_ip,
    userAgent: row.user_agent,
    requestBody: row.request_body ?? null,
    responseBody: row.response_body ?? null,
    createdAt: row.created_at,
  }
}

const SENSITIVE_LOG_KEYS = new Set(["clientkey", "apikey", "key", "password", "authorization", "x-api-key"])

function sanitizeLogValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value
  }
  if (typeof value === "bigint") {
    return value.toString()
  }
  if (typeof value !== "object") {
    return String(value)
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message }
  }
  if (depth > 6) {
    return Array.isArray(value) ? "[Array]" : "[Object]"
  }
  if (seen.has(value)) {
    return "[Circular]"
  }
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeLogValue(item, depth + 1, seen))
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue
      if (SENSITIVE_LOG_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]"
      } else {
        out[k] = sanitizeLogValue(v, depth + 1, seen)
      }
    }
    return out
  } finally {
    seen.delete(value)
  }
}

export function serializeLogPayload(value: unknown, maxChars = 16_000): string | null {
  if (value === undefined || value === null) return null
  let text: string | undefined
  if (typeof value === "string") {
    text = value
  } else {
    try {
      const sanitized = sanitizeLogValue(value, 0, new WeakSet<object>())
      text = JSON.stringify(sanitized)
    } catch {
      text = String(value)
    }
  }
  if (text === undefined) return null
  if (text.length > maxChars) {
    return `${text.slice(0, maxChars)}\n... [truncated]`
  }
  return text
}

function extractDomain(url?: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase().slice(0, 253) || null
  } catch {
    return null
  }
}

function normalizeIp(ip: string): string {
  const trimmed = ip.trim().toLowerCase()
  return trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    value = (value << 8) | octet
  }
  return value >>> 0
}

function matchesCidrIpv4(ip: string, cidr: string): boolean {
  const slash = cidr.indexOf("/")
  if (slash === -1) return false
  const base = cidr.slice(0, slash)
  const bits = Number(cidr.slice(slash + 1))
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
  const ipNum = ipv4ToUint32(ip)
  const baseNum = ipv4ToUint32(base)
  if (ipNum === null || baseNum === null) return false
  if (bits === 0) return true
  const mask = (~0 << (32 - bits)) >>> 0
  return (ipNum & mask) === (baseNum & mask)
}

export function isIpAllowed(clientIp: string | null, allowedIps: string[]): boolean {
  if (allowedIps.length === 0) return true
  if (!clientIp) return false
  const ip = normalizeIp(clientIp)
  if (!ip) return false

  for (const rawRule of allowedIps) {
    const rule = normalizeIp(rawRule)
    if (!rule) continue
    if (rule === "*") return true
    if (rule.includes("/") && matchesCidrIpv4(ip, rule)) return true
    if (rule.endsWith("*")) {
      if (ip.startsWith(rule.slice(0, -1))) return true
      continue
    }
    if (rule.endsWith(".") || rule.endsWith(":")) {
      if (ip.startsWith(rule)) return true
      continue
    }
    if (ip === rule) return true
  }
  return false
}

function formatBucketLabel(timestamp: number, minutes: number): string {
  const date = new Date(timestamp)
  if (minutes <= 1440) {
    return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`
  }
  return `${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")} ${String(date.getUTCHours()).padStart(2, "0")}:00`
}

export interface AuthStoreOptions {
  jwtSecret?: string
}

export class AuthStore {
  private db?: Database
  private readonly rateWindows = new Map<string, number[]>()
  private logWriteCount = 0

  constructor(
    private readonly dbPath: string = ":memory:",
    private readonly options: AuthStoreOptions = {},
  ) {}

  private ensureDb(): Database {
    if (this.db) return this.db
    if (this.dbPath !== ":memory:") {
      mkdirSync(dirname(this.dbPath), { recursive: true })
    }
    const db = new Database(this.dbPath, { create: true })
    db.run("PRAGMA journal_mode = WAL")
    db.run("PRAGMA foreign_keys = ON")
    db.run("PRAGMA busy_timeout = 3000")

    db.run(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      email TEXT UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      quota_limit INTEGER NOT NULL DEFAULT 10000,
      quota_used INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_login_at INTEGER
    )`)

    db.run(`CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      key_suffix TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      scopes_json TEXT NOT NULL DEFAULT '["solver","scrape","sessions"]',
      quota_limit INTEGER NOT NULL DEFAULT -1,
      quota_used INTEGER NOT NULL DEFAULT 0,
      rate_limit_rpm INTEGER NOT NULL DEFAULT 600,
      allowed_ips_json TEXT NOT NULL DEFAULT '[]',
      expires_at INTEGER,
      last_used_at INTEGER,
      request_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`)

    db.run(`CREATE TABLE IF NOT EXISTS usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      username TEXT,
      api_key_id TEXT REFERENCES api_keys(id) ON DELETE SET NULL,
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
      request_body TEXT,
      response_body TEXT,
      created_at INTEGER NOT NULL
    )`)

    const usageLogColumns = new Set(
      (db.query("PRAGMA table_info(usage_logs)").all() as { name: string }[]).map((col) => col.name),
    )
    if (!usageLogColumns.has("request_body")) {
      db.run("ALTER TABLE usage_logs ADD COLUMN request_body TEXT")
    }
    if (!usageLogColumns.has("response_body")) {
      db.run("ALTER TABLE usage_logs ADD COLUMN response_body TEXT")
    }

    db.run(`CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`)

    db.run("CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id)")
    db.run("CREATE INDEX IF NOT EXISTS idx_api_keys_status ON api_keys(status)")
    db.run("CREATE INDEX IF NOT EXISTS idx_usage_logs_created_at ON usage_logs(created_at DESC)")
    db.run("CREATE INDEX IF NOT EXISTS idx_usage_logs_user_created ON usage_logs(user_id, created_at DESC)")
    db.run("CREATE INDEX IF NOT EXISTS idx_usage_logs_key_created ON usage_logs(api_key_id, created_at DESC)")
    db.run("CREATE INDEX IF NOT EXISTS idx_usage_logs_outcome ON usage_logs(outcome, created_at DESC)")

    const existingSecret = db.query("SELECT value FROM system_settings WHERE key = ?").get(JWT_SECRET_SETTING_KEY) as {
      value: string
    } | null
    if (!existingSecret) {
      db.query("INSERT OR IGNORE INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)").run(
        JWT_SECRET_SETTING_KEY,
        randomBytes(32).toString("hex"),
        Date.now(),
      )
    }

    this.db = db
    return db
  }

  close(): void {
    this.rateWindows.clear()
    if (this.db) {
      this.db.close()
      this.db = undefined
    }
  }

  getJwtSecret(): string {
    const configured = this.options.jwtSecret?.trim() || process.env.AUTH_JWT_SECRET?.trim()
    if (configured) return configured
    const db = this.ensureDb()
    const row = db.query("SELECT value FROM system_settings WHERE key = ?").get(JWT_SECRET_SETTING_KEY) as {
      value: string
    } | null
    if (row?.value) return row.value
    const generated = randomBytes(32).toString("hex")
    db.query("INSERT OR REPLACE INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)").run(
      JWT_SECRET_SETTING_KEY,
      generated,
      Date.now(),
    )
    return generated
  }

  private getEncryptionSecret(): string {
    return this.getJwtSecret()
  }

  getSettings(): SystemSettings {
    const db = this.ensureDb()
    const defaults = defaultSettings()
    const rows = db.query("SELECT key, value FROM system_settings WHERE key != ?").all(JWT_SECRET_SETTING_KEY) as {
      key: string
      value: string
    }[]
    const map = new Map(rows.map((r) => [r.key, r.value]))

    const parseBool = (key: string, fallback: boolean): boolean => {
      const val = map.get(key)
      if (val === undefined) return fallback
      return val === "true" || val === "1"
    }
    const parseIntVal = (key: string, fallback: number): number => {
      const val = map.get(key)
      if (val === undefined) return fallback
      const parsed = Number(val)
      return Number.isSafeInteger(parsed) ? parsed : fallback
    }

    return {
      siteName: map.get("siteName") ?? defaults.siteName,
      announcement: map.get("announcement") ?? defaults.announcement,
      allowRegistration: parseBool("allowRegistration", defaults.allowRegistration),
      requireApiKeyAuth: parseBool("requireApiKeyAuth", defaults.requireApiKeyAuth),
      defaultUserQuota: parseIntVal("defaultUserQuota", defaults.defaultUserQuota),
      defaultKeyRpm: parseIntVal("defaultKeyRpm", defaults.defaultKeyRpm),
      maxKeysPerUser: parseIntVal("maxKeysPerUser", defaults.maxKeysPerUser),
    }
  }

  updateSettings(patch: Partial<SystemSettings>): SystemSettings {
    const db = this.ensureDb()
    const now = Date.now()
    const upsert = db.query("INSERT OR REPLACE INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)")
    db.transaction(() => {
      if (patch.siteName !== undefined) upsert.run("siteName", patch.siteName.trim(), now)
      if (patch.announcement !== undefined) upsert.run("announcement", patch.announcement, now)
      if (patch.allowRegistration !== undefined) upsert.run("allowRegistration", String(patch.allowRegistration), now)
      if (patch.requireApiKeyAuth !== undefined) upsert.run("requireApiKeyAuth", String(patch.requireApiKeyAuth), now)
      if (patch.defaultUserQuota !== undefined) upsert.run("defaultUserQuota", String(patch.defaultUserQuota), now)
      if (patch.defaultKeyRpm !== undefined) upsert.run("defaultKeyRpm", String(patch.defaultKeyRpm), now)
      if (patch.maxKeysPerUser !== undefined) upsert.run("maxKeysPerUser", String(patch.maxKeysPerUser), now)
    })()
    return this.getSettings()
  }

  countUsers(): number {
    const db = this.ensureDb()
    return (db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number }).count
  }

  hasUsers(): boolean {
    return this.countUsers() > 0
  }

  async ensureBootstrapAdmin(override?: {
    username: string
    password: string
    displayName?: string
    email?: string | null
  }): Promise<PublicUser | null> {
    const username = (override?.username ?? process.env.AUTH_ADMIN_USERNAME)?.trim()
    const password = override?.password ?? process.env.AUTH_ADMIN_PASSWORD
    if (!username || !password) return null
    if (this.hasUsers()) return null

    const passwordHash = await hashPassword(password)
    const db = this.ensureDb()
    return db
      .transaction((): PublicUser | null => {
        const count = (db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number }).count
        if (count > 0) return null
        const now = Date.now()
        const id = randomUUID()
        const displayName = override?.displayName?.trim() || username
        const email = override?.email?.trim() || null
        db.query(
          `INSERT INTO users(id, username, display_name, email, password_hash, role, status, quota_limit, quota_used, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'admin', 'active', -1, 0, ?, ?)`,
        ).run(id, username, displayName, email, passwordHash, now, now)
        const row = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow
        return mapUserRow(row)
      })
      .immediate()
  }

  registerUser(input: {
    username: string
    passwordHash: string
    displayName?: string
    email?: string | null
  }): PublicUser {
    const db = this.ensureDb()
    const username = input.username.trim()
    const displayName = input.displayName?.trim() || username
    const email = input.email?.trim() ? input.email.trim().toLowerCase() : null

    return db
      .transaction((): PublicUser => {
        const count = (db.query("SELECT COUNT(*) AS count FROM users").get() as { count: number }).count
        const settings = this.getSettings()
        if (count > 0 && !settings.allowRegistration) {
          throw new AuthStoreError("REGISTRATION_DISABLED", "User registration is currently disabled", 403)
        }
        if (db.query("SELECT 1 FROM users WHERE username = ?").get(username)) {
          throw new AuthStoreError("USERNAME_TAKEN", "Username is already taken", 409)
        }
        if (email && db.query("SELECT 1 FROM users WHERE email = ?").get(email)) {
          throw new AuthStoreError("EMAIL_TAKEN", "Email address is already in use", 409)
        }

        const isFirstUser = count === 0
        const role: UserRole = isFirstUser ? "admin" : "user"
        const quotaLimit = isFirstUser ? -1 : settings.defaultUserQuota
        const now = Date.now()
        const id = randomUUID()

        db.query(
          `INSERT INTO users(id, username, display_name, email, password_hash, role, status, quota_limit, quota_used, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 0, ?, ?)`,
        ).run(id, username, displayName, email, input.passwordHash, role, quotaLimit, now, now)

        const row = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow
        return mapUserRow(row)
      })
      .immediate()
  }

  createUserByAdmin(input: {
    username: string
    passwordHash: string
    displayName?: string
    email?: string | null
    role?: UserRole
    status?: UserStatus
    quotaLimit?: number
  }): PublicUser {
    const db = this.ensureDb()
    const username = input.username.trim()
    const displayName = input.displayName?.trim() || username
    const email = input.email?.trim() ? input.email.trim().toLowerCase() : null
    const role: UserRole = input.role ?? "user"
    const status: UserStatus = input.status ?? "active"
    const settings = this.getSettings()
    const quotaLimit = input.quotaLimit ?? (role === "admin" ? -1 : settings.defaultUserQuota)

    return db
      .transaction((): PublicUser => {
        if (db.query("SELECT 1 FROM users WHERE username = ?").get(username)) {
          throw new AuthStoreError("USERNAME_TAKEN", "Username is already taken", 409)
        }
        if (email && db.query("SELECT 1 FROM users WHERE email = ?").get(email)) {
          throw new AuthStoreError("EMAIL_TAKEN", "Email address is already in use", 409)
        }
        const now = Date.now()
        const id = randomUUID()
        db.query(
          `INSERT INTO users(id, username, display_name, email, password_hash, role, status, quota_limit, quota_used, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        ).run(id, username, displayName, email, input.passwordHash, role, status, quotaLimit, now, now)
        const row = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow
        return { ...mapUserRow(row), keyCount: 0, totalRequests: 0 }
      })
      .immediate()
  }

  findUserForLogin(identifier: string): { user: PublicUser; passwordHash: string } | null {
    const db = this.ensureDb()
    const needle = identifier.trim()
    if (!needle) return null
    const row = db
      .query("SELECT * FROM users WHERE username = ? OR email = ? LIMIT 1")
      .get(needle, needle.toLowerCase()) as UserRow | null
    if (!row) return null
    return { user: mapUserRow(row), passwordHash: row.password_hash }
  }

  getUserById(id: string, includeStats = false): PublicUser | null {
    const db = this.ensureDb()
    if (!includeStats) {
      const row = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null
      return row ? mapUserRow(row) : null
    }
    const row = db
      .query(
        `SELECT u.*,
          (SELECT COUNT(*) FROM api_keys k WHERE k.user_id = u.id) AS key_count,
          (SELECT COALESCE(SUM(k.request_count), 0) FROM api_keys k WHERE k.user_id = u.id) AS total_requests
         FROM users u WHERE u.id = ?`,
      )
      .get(id) as UserRow | null
    return row ? mapUserRow(row) : null
  }

  getUserPasswordHash(id: string): string | null {
    const db = this.ensureDb()
    const row = db.query("SELECT password_hash FROM users WHERE id = ?").get(id) as { password_hash: string } | null
    return row?.password_hash ?? null
  }

  touchLastLogin(id: string): PublicUser | null {
    const db = this.ensureDb()
    const now = Date.now()
    db.query("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(now, now, id)
    return this.getUserById(id, true)
  }

  updateProfile(id: string, patch: { displayName?: string; email?: string | null }): PublicUser {
    const db = this.ensureDb()
    const existing = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null
    if (!existing) throw new AuthStoreError("USER_NOT_FOUND", "User not found", 404)

    const displayName = patch.displayName !== undefined ? patch.displayName.trim() : existing.display_name
    const email =
      patch.email === undefined ? existing.email : patch.email?.trim() ? patch.email.trim().toLowerCase() : null

    if (email && email !== existing.email) {
      const conflict = db.query("SELECT id FROM users WHERE email = ? AND id != ?").get(email, id)
      if (conflict) throw new AuthStoreError("EMAIL_TAKEN", "Email address is already in use", 409)
    }

    const now = Date.now()
    db.query("UPDATE users SET display_name = ?, email = ?, updated_at = ? WHERE id = ?").run(
      displayName,
      email,
      now,
      id,
    )
    return this.getUserById(id, true) as PublicUser
  }

  updatePasswordHash(id: string, passwordHash: string): void {
    const db = this.ensureDb()
    const existing = db.query("SELECT 1 FROM users WHERE id = ?").get(id)
    if (!existing) throw new AuthStoreError("USER_NOT_FOUND", "User not found", 404)
    db.query("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(passwordHash, Date.now(), id)
  }

  private countActiveAdmins(): number {
    const db = this.ensureDb()
    return (
      db.query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'").get() as {
        count: number
      }
    ).count
  }

  updateUserByAdmin(
    id: string,
    patch: {
      displayName?: string
      email?: string | null
      role?: UserRole
      status?: UserStatus
      quotaLimit?: number
      quotaUsed?: number
      passwordHash?: string
    },
  ): PublicUser {
    const db = this.ensureDb()
    return db
      .transaction((): PublicUser => {
        const existing = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null
        if (!existing) throw new AuthStoreError("USER_NOT_FOUND", "User not found", 404)

        const nextRole = patch.role ?? existing.role
        const nextStatus = patch.status ?? existing.status
        if (existing.role === "admin" && existing.status === "active") {
          if (nextRole !== "admin" || nextStatus !== "active") {
            if (this.countActiveAdmins() <= 1) {
              throw new AuthStoreError("LAST_ADMIN", "Cannot demote or disable the last active administrator", 400)
            }
          }
        }

        const displayName = patch.displayName !== undefined ? patch.displayName.trim() : existing.display_name
        const email =
          patch.email === undefined ? existing.email : patch.email?.trim() ? patch.email.trim().toLowerCase() : null
        if (email && email !== existing.email) {
          const conflict = db.query("SELECT id FROM users WHERE email = ? AND id != ?").get(email, id)
          if (conflict) throw new AuthStoreError("EMAIL_TAKEN", "Email address is already in use", 409)
        }

        const quotaLimit = patch.quotaLimit ?? existing.quota_limit
        const quotaUsed = patch.quotaUsed ?? existing.quota_used
        const passwordHash = patch.passwordHash ?? existing.password_hash
        const now = Date.now()

        db.query(
          `UPDATE users
           SET display_name = ?, email = ?, role = ?, status = ?, quota_limit = ?, quota_used = ?, password_hash = ?, updated_at = ?
           WHERE id = ?`,
        ).run(displayName, email, nextRole, nextStatus, quotaLimit, quotaUsed, passwordHash, now, id)

        return this.getUserById(id, true) as PublicUser
      })
      .immediate()
  }

  deleteUser(id: string): void {
    const db = this.ensureDb()
    db.transaction(() => {
      const existing = db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null
      if (!existing) throw new AuthStoreError("USER_NOT_FOUND", "User not found", 404)
      if (existing.role === "admin" && existing.status === "active" && this.countActiveAdmins() <= 1) {
        throw new AuthStoreError("LAST_ADMIN", "Cannot delete the last active administrator", 400)
      }
      db.query("DELETE FROM users WHERE id = ?").run(id)
    }).immediate()
  }

  listUsers(
    query: { search?: string; role?: UserRole; status?: UserStatus; page?: number; pageSize?: number } = {},
  ): UsersPageResult {
    const db = this.ensureDb()
    const page = Math.max(1, Math.floor(query.page ?? 1))
    const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)))

    const predicates: string[] = []
    const params: (string | number)[] = []

    if (query.role) {
      predicates.push("u.role = ?")
      params.push(query.role)
    }
    if (query.status) {
      predicates.push("u.status = ?")
      params.push(query.status)
    }
    if (query.search?.trim()) {
      predicates.push(
        "instr(lower(u.username || ' ' || u.display_name || ' ' || coalesce(u.email, '') || ' ' || u.id), ?) > 0",
      )
      params.push(query.search.trim().toLowerCase())
    }

    const where = predicates.length > 0 ? `WHERE ${predicates.join(" AND ")}` : ""
    const total = (db.query(`SELECT COUNT(*) AS count FROM users u ${where}`).get(...params) as { count: number }).count
    const rows = db
      .query(
        `SELECT u.*,
          (SELECT COUNT(*) FROM api_keys k WHERE k.user_id = u.id) AS key_count,
          (SELECT COALESCE(SUM(k.request_count), 0) FROM api_keys k WHERE k.user_id = u.id) AS total_requests
         FROM users u
         ${where}
         ORDER BY u.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as UserRow[]

    const summaryRow = db
      .query(
        `SELECT
          COUNT(*) AS total_users,
          COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_users,
          COALESCE(SUM(CASE WHEN status = 'disabled' THEN 1 ELSE 0 END), 0) AS disabled_users,
          COALESCE(SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END), 0) AS admin_count
         FROM users`,
      )
      .get() as {
      total_users: number
      active_users: number
      disabled_users: number
      admin_count: number
    }

    return {
      items: rows.map(mapUserRow),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      summary: {
        totalUsers: summaryRow.total_users,
        activeUsers: summaryRow.active_users,
        disabledUsers: summaryRow.disabled_users,
        adminCount: summaryRow.admin_count,
      },
    }
  }

  countUserKeys(userId: string): number {
    const db = this.ensureDb()
    return (db.query("SELECT COUNT(*) AS count FROM api_keys WHERE user_id = ?").get(userId) as { count: number }).count
  }

  createApiKey(input: {
    userId: string
    name: string
    scopes?: ApiKeyScope[]
    quotaLimit?: number
    rateLimitRpm?: number
    allowedIps?: string[]
    expiresAt?: number | null
  }): { key: ApiKeyItem; rawKey: string } {
    const db = this.ensureDb()
    const owner = db.query("SELECT id, username FROM users WHERE id = ?").get(input.userId) as {
      id: string
      username: string
    } | null
    if (!owner) throw new AuthStoreError("USER_NOT_FOUND", "Owner user not found", 404)

    const settings = this.getSettings()
    const generated = generateApiKey()
    const encryptedKey = encryptSecret(generated.rawKey, this.getEncryptionSecret())
    const id = randomUUID()
    const now = Date.now()
    const scopes = input.scopes && input.scopes.length > 0 ? [...new Set(input.scopes)] : [...ALL_API_KEY_SCOPES]
    const quotaLimit = input.quotaLimit ?? -1
    const rateLimitRpm = input.rateLimitRpm ?? settings.defaultKeyRpm
    const allowedIps = (input.allowedIps ?? []).map((ip) => ip.trim()).filter(Boolean)
    const expiresAt = input.expiresAt ?? null

    db.query(
      `INSERT INTO api_keys(
        id, user_id, name, key_hash, key_prefix, key_suffix, encrypted_key,
        status, scopes_json, quota_limit, quota_used, rate_limit_rpm,
        allowed_ips_json, expires_at, last_used_at, request_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, 0, ?, ?, ?, NULL, 0, ?, ?)`,
    ).run(
      id,
      input.userId,
      input.name.trim(),
      generated.keyHash,
      generated.keyPrefix,
      generated.keySuffix,
      encryptedKey,
      JSON.stringify(scopes),
      quotaLimit,
      rateLimitRpm,
      JSON.stringify(allowedIps),
      expiresAt,
      now,
      now,
    )

    const row = db
      .query(
        `SELECT k.*, u.username AS username
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         WHERE k.id = ?`,
      )
      .get(id) as ApiKeyRow

    return {
      key: mapApiKeyRow(row),
      rawKey: generated.rawKey,
    }
  }

  listApiKeys(query: { userId?: string; search?: string; status?: ApiKeyStatus } = {}): ApiKeyItem[] {
    const db = this.ensureDb()
    const predicates: string[] = []
    const params: (string | number)[] = []

    if (query.userId) {
      predicates.push("k.user_id = ?")
      params.push(query.userId)
    }
    if (query.status) {
      predicates.push("k.status = ?")
      params.push(query.status)
    }
    if (query.search?.trim()) {
      predicates.push(
        "instr(lower(k.name || ' ' || k.key_prefix || ' ' || k.key_suffix || ' ' || u.username || ' ' || k.id), ?) > 0",
      )
      params.push(query.search.trim().toLowerCase())
    }

    const where = predicates.length > 0 ? `WHERE ${predicates.join(" AND ")}` : ""
    const rows = db
      .query(
        `SELECT k.*, u.username AS username
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         ${where}
         ORDER BY k.created_at DESC`,
      )
      .all(...params) as ApiKeyRow[]

    return rows.map(mapApiKeyRow)
  }

  getApiKeyById(id: string): ApiKeyItem | null {
    const db = this.ensureDb()
    const row = db
      .query(
        `SELECT k.*, u.username AS username
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         WHERE k.id = ?`,
      )
      .get(id) as ApiKeyRow | null
    return row ? mapApiKeyRow(row) : null
  }

  revealApiKey(id: string): string | null {
    const db = this.ensureDb()
    const row = db.query("SELECT encrypted_key FROM api_keys WHERE id = ?").get(id) as {
      encrypted_key: string
    } | null
    if (!row) return null
    return decryptSecret(row.encrypted_key, this.getEncryptionSecret())
  }

  updateApiKey(
    id: string,
    patch: {
      name?: string
      status?: ApiKeyStatus
      scopes?: ApiKeyScope[]
      quotaLimit?: number
      rateLimitRpm?: number
      allowedIps?: string[]
      expiresAt?: number | null
    },
  ): ApiKeyItem {
    const db = this.ensureDb()
    const existing = db.query("SELECT * FROM api_keys WHERE id = ?").get(id) as ApiKeyRow | null
    if (!existing) throw new AuthStoreError("KEY_NOT_FOUND", "API key not found", 404)

    const name = patch.name !== undefined ? patch.name.trim() : existing.name
    const status = patch.status ?? existing.status
    const scopesJson = patch.scopes !== undefined ? JSON.stringify([...new Set(patch.scopes)]) : existing.scopes_json
    const quotaLimit = patch.quotaLimit ?? existing.quota_limit
    const rateLimitRpm = patch.rateLimitRpm ?? existing.rate_limit_rpm
    const allowedIpsJson =
      patch.allowedIps !== undefined
        ? JSON.stringify(patch.allowedIps.map((ip) => ip.trim()).filter(Boolean))
        : existing.allowed_ips_json
    const expiresAt = patch.expiresAt === undefined ? existing.expires_at : patch.expiresAt
    const now = Date.now()

    db.query(
      `UPDATE api_keys
       SET name = ?, status = ?, scopes_json = ?, quota_limit = ?, rate_limit_rpm = ?, allowed_ips_json = ?, expires_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(name, status, scopesJson, quotaLimit, rateLimitRpm, allowedIpsJson, expiresAt, now, id)

    return this.getApiKeyById(id) as ApiKeyItem
  }

  deleteApiKey(id: string): void {
    const db = this.ensureDb()
    const existing = db.query("SELECT 1 FROM api_keys WHERE id = ?").get(id)
    if (!existing) throw new AuthStoreError("KEY_NOT_FOUND", "API key not found", 404)
    db.query("DELETE FROM api_keys WHERE id = ?").run(id)
    this.rateWindows.delete(id)
  }

  checkRateLimit(keyId: string, rpm: number, now = Date.now()): RateLimitCheck {
    if (rpm <= 0) {
      return { allowed: true, remaining: -1, retryAfterSeconds: 0 }
    }
    const cutoff = now - 60_000
    const existing = this.rateWindows.get(keyId) ?? []
    const recent = existing.filter((ts) => ts > cutoff)

    if (recent.length >= rpm) {
      this.rateWindows.set(keyId, recent)
      const oldest = recent[0] ?? now
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000))
      return { allowed: false, remaining: 0, retryAfterSeconds }
    }

    recent.push(now)
    this.rateWindows.set(keyId, recent)

    if (this.rateWindows.size > 2048) {
      for (const [id, timestamps] of this.rateWindows) {
        const active = timestamps.filter((ts) => ts > cutoff)
        if (active.length === 0) this.rateWindows.delete(id)
        else this.rateWindows.set(id, active)
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, rpm - recent.length),
      retryAfterSeconds: 0,
    }
  }

  authorizeKey(
    rawKey: string,
    scope: ApiKeyScope,
    clientIp: string | null,
    options?: { skipRateLimit?: boolean },
  ): AuthorizeKeyResult {
    const trimmed = rawKey.trim()
    if (!trimmed) {
      return {
        ok: false,
        status: 401,
        errorCode: "ERROR_KEY_DOES_NOT_EXIST",
        message: "API key is required",
        outcome: "auth_denied",
      }
    }

    const db = this.ensureDb()
    const keyHash = hashApiKey(trimmed)
    const row = db
      .query(
        `SELECT k.*,
          u.id AS u_id,
          u.username AS u_username,
          u.display_name AS u_display_name,
          u.email AS u_email,
          u.role AS u_role,
          u.status AS u_status,
          u.quota_limit AS u_quota_limit,
          u.quota_used AS u_quota_used,
          u.created_at AS u_created_at,
          u.updated_at AS u_updated_at,
          u.last_login_at AS u_last_login_at
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         WHERE k.key_hash = ?
         LIMIT 1`,
      )
      .get(keyHash) as KeyWithUserRow | null

    if (!row) {
      return {
        ok: false,
        status: 401,
        errorCode: "ERROR_KEY_DOES_NOT_EXIST",
        message: "Invalid API key",
        outcome: "auth_denied",
      }
    }

    const user: PublicUser = {
      id: row.u_id,
      username: row.u_username,
      displayName: row.u_display_name,
      email: row.u_email,
      role: row.u_role,
      status: row.u_status,
      quotaLimit: row.u_quota_limit,
      quotaUsed: row.u_quota_used,
      createdAt: row.u_created_at,
      updatedAt: row.u_updated_at,
      lastLoginAt: row.u_last_login_at,
    }
    const apiKey = mapApiKeyRow({ ...row, username: row.u_username })

    if (apiKey.status !== "active") {
      return {
        ok: false,
        status: 403,
        errorCode: "ERROR_KEY_DISABLED",
        message: "API key is disabled",
        outcome: "auth_denied",
        user,
        apiKey,
      }
    }

    if (user.status !== "active") {
      return {
        ok: false,
        status: 403,
        errorCode: "ERROR_KEY_DISABLED",
        message: "User account is disabled",
        outcome: "auth_denied",
        user,
        apiKey,
      }
    }

    if (apiKey.expiresAt !== null && apiKey.expiresAt <= Date.now()) {
      return {
        ok: false,
        status: 403,
        errorCode: "ERROR_KEY_EXPIRED",
        message: "API key has expired",
        outcome: "auth_denied",
        user,
        apiKey,
      }
    }

    if (!apiKey.scopes.includes(scope)) {
      return {
        ok: false,
        status: 403,
        errorCode: "ERROR_SCOPE_DENIED",
        message: `API key does not include the "${scope}" scope`,
        outcome: "auth_denied",
        user,
        apiKey,
      }
    }

    if (!isIpAllowed(clientIp, apiKey.allowedIps)) {
      return {
        ok: false,
        status: 403,
        errorCode: "ERROR_IP_NOT_ALLOWED",
        message: "Client IP address is not allowed for this API key",
        outcome: "auth_denied",
        user,
        apiKey,
      }
    }

    if (!options?.skipRateLimit) {
      const rate = this.checkRateLimit(apiKey.id, apiKey.rateLimitRpm)
      if (!rate.allowed) {
        return {
          ok: false,
          status: 429,
          errorCode: "ERROR_RATE_LIMIT_EXCEEDED",
          message: "API key rate limit exceeded",
          outcome: "rate_limited",
          user,
          apiKey,
          retryAfter: rate.retryAfterSeconds,
        }
      }
    }

    if (apiKey.quotaLimit >= 0 && apiKey.quotaUsed >= apiKey.quotaLimit) {
      return {
        ok: false,
        status: 402,
        errorCode: "ERROR_ZERO_BALANCE",
        message: "API key quota limit exceeded",
        outcome: "quota_exceeded",
        user,
        apiKey,
      }
    }

    if (user.quotaLimit >= 0 && user.quotaUsed >= user.quotaLimit) {
      return {
        ok: false,
        status: 402,
        errorCode: "ERROR_ZERO_BALANCE",
        message: "Account quota limit exceeded",
        outcome: "quota_exceeded",
        user,
        apiKey,
      }
    }

    return { ok: true, user, apiKey }
  }

  consumeQuotaAndLog(entry: UsageLogInput): void {
    const db = this.ensureDb()
    const now = entry.createdAt ?? Date.now()
    const requestId = entry.requestId ?? randomUUID()
    const quotaCost = Math.max(0, Math.floor(entry.quotaCost ?? 0))
    const durationMs = Math.max(0, Math.round(entry.durationMs ?? 0))
    const targetDomain = entry.targetDomain ?? extractDomain(entry.targetUrl)
    const requestBody = serializeLogPayload(entry.requestBody)
    const responseBody = serializeLogPayload(entry.responseBody)

    db.transaction(() => {
      if (entry.apiKeyId) {
        if (quotaCost > 0) {
          db.query(
            `UPDATE api_keys
             SET request_count = request_count + 1, quota_used = quota_used + ?, last_used_at = ?, updated_at = ?
             WHERE id = ?`,
          ).run(quotaCost, now, now, entry.apiKeyId)
        } else {
          db.query(
            `UPDATE api_keys
             SET request_count = request_count + 1, last_used_at = ?, updated_at = ?
             WHERE id = ?`,
          ).run(now, now, entry.apiKeyId)
        }
      }

      if (entry.userId && quotaCost > 0) {
        db.query("UPDATE users SET quota_used = quota_used + ?, updated_at = ? WHERE id = ?").run(
          quotaCost,
          now,
          entry.userId,
        )
      }

      db.query(
        `INSERT INTO usage_logs(
          request_id, user_id, username, api_key_id, api_key_name, api_key_prefix,
          endpoint, target_domain, status_code, outcome, error_code, error_message,
          duration_ms, quota_cost, client_ip, user_agent, request_body, response_body, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        requestId,
        entry.userId ?? null,
        entry.username ?? null,
        entry.apiKeyId ?? null,
        entry.apiKeyName ?? null,
        entry.apiKeyPrefix ?? null,
        entry.endpoint,
        targetDomain,
        entry.statusCode,
        entry.outcome,
        entry.errorCode ?? null,
        entry.errorMessage ?? null,
        durationMs,
        quotaCost,
        entry.clientIp ?? null,
        entry.userAgent ? entry.userAgent.slice(0, 256) : null,
        requestBody,
        responseBody,
        now,
      )
    })()

    if (++this.logWriteCount % PRUNE_INTERVAL === 0) {
      this.pruneUsageLogs()
    }
  }

  private pruneUsageLogs(): void {
    const db = this.ensureDb()
    const cutoff = db.query("SELECT id FROM usage_logs ORDER BY id DESC LIMIT 1 OFFSET ?").get(MAX_USAGE_LOGS) as {
      id: number
    } | null
    if (cutoff) {
      db.query("DELETE FROM usage_logs WHERE id <= ?").run(cutoff.id)
    }
  }

  getOverview(options: {
    userId?: string
    isAdmin: boolean
    scope?: "mine" | "all"
    minutes?: number
  }): OverviewResult {
    const db = this.ensureDb()
    const effectiveScope: "mine" | "all" = options.isAdmin && options.scope === "all" ? "all" : "mine"
    const rawMinutes = Number(options.minutes ?? 1440)
    const minutes = Number.isFinite(rawMinutes) ? Math.min(43_200, Math.max(5, Math.round(rawMinutes))) : 1440
    const now = Date.now()
    const from = now - minutes * 60_000

    const predicates = ["created_at >= ?"]
    const params: (string | number)[] = [from]
    if (effectiveScope === "mine") {
      predicates.push("user_id = ?")
      params.push(options.userId ?? "")
    }
    const where = predicates.join(" AND ")

    const agg = db
      .query(
        `SELECT
          COUNT(*) AS total_requests,
          COALESCE(SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END), 0) AS success_count,
          COALESCE(SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END), 0) AS error_count,
          COALESCE(SUM(CASE WHEN outcome IN ('auth_denied', 'rate_limited', 'quota_exceeded') THEN 1 ELSE 0 END), 0) AS denied_count,
          COALESCE(SUM(CASE WHEN outcome = 'rate_limited' THEN 1 ELSE 0 END), 0) AS rate_limited_count,
          COALESCE(SUM(CASE WHEN outcome = 'quota_exceeded' THEN 1 ELSE 0 END), 0) AS quota_exceeded_count,
          COALESCE(AVG(duration_ms), 0) AS avg_duration_ms,
          COALESCE(SUM(quota_cost), 0) AS quota_consumed
         FROM usage_logs
         WHERE ${where}`,
      )
      .get(...params) as {
      total_requests: number
      success_count: number
      error_count: number
      denied_count: number
      rate_limited_count: number
      quota_exceeded_count: number
      avg_duration_ms: number
      quota_consumed: number
    }

    const keyStats =
      effectiveScope === "all"
        ? (db
            .query(
              `SELECT COUNT(*) AS total_keys,
                COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_keys
               FROM api_keys`,
            )
            .get() as { total_keys: number; active_keys: number })
        : (db
            .query(
              `SELECT COUNT(*) AS total_keys,
                COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_keys
               FROM api_keys WHERE user_id = ?`,
            )
            .get(options.userId ?? "") as { total_keys: number; active_keys: number })

    const userStats =
      effectiveScope === "all"
        ? (db
            .query(
              `SELECT COUNT(*) AS total_users,
                COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_users
               FROM users`,
            )
            .get() as { total_users: number; active_users: number })
        : { total_users: 1, active_users: 1 }

    const bucketCount = 24
    const bucketMs = Math.max(1000, Math.ceil((now - from) / bucketCount))
    const buckets: {
      timestamp: number
      requests: number
      successes: number
      errors: number
      denied: number
      durationTotal: number
    }[] = Array.from({ length: bucketCount }, (_, index) => ({
      timestamp: from + index * bucketMs,
      requests: 0,
      successes: 0,
      errors: 0,
      denied: 0,
      durationTotal: 0,
    }))

    const timelineRows = db
      .query(`SELECT created_at, outcome, duration_ms FROM usage_logs WHERE ${where}`)
      .all(...params) as { created_at: number; outcome: UsageOutcome; duration_ms: number }[]

    for (const row of timelineRows) {
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((row.created_at - from) / bucketMs)))
      const bucket = buckets[idx]
      bucket.requests++
      bucket.durationTotal += row.duration_ms
      if (row.outcome === "success") bucket.successes++
      else if (row.outcome === "error") bucket.errors++
      else bucket.denied++
    }

    const timeline: OverviewTimelineBucket[] = buckets.map((b) => ({
      timestamp: b.timestamp,
      bucket: b.timestamp,
      label: formatBucketLabel(b.timestamp, minutes),
      requests: b.requests,
      total: b.requests,
      successes: b.successes,
      success: b.successes,
      errors: b.errors,
      error: b.errors,
      denied: b.denied,
      authDenied: b.denied,
      avgDurationMs: b.requests > 0 ? Math.round(b.durationTotal / b.requests) : 0,
    }))

    const endpointRows = db
      .query(
        `SELECT endpoint,
          COUNT(*) AS requests,
          COALESCE(SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END), 0) AS successes,
          COALESCE(SUM(CASE WHEN outcome != 'success' THEN 1 ELSE 0 END), 0) AS errors,
          COALESCE(AVG(duration_ms), 0) AS avg_duration_ms
         FROM usage_logs
         WHERE ${where}
         GROUP BY endpoint
         ORDER BY requests DESC
         LIMIT 12`,
      )
      .all(...params) as {
      endpoint: string
      requests: number
      successes: number
      errors: number
      avg_duration_ms: number
    }[]

    const endpoints: OverviewEndpointItem[] = endpointRows.map((row) => ({
      endpoint: row.endpoint,
      requests: row.requests,
      count: row.requests,
      successes: row.successes,
      errors: row.errors,
      successRate: row.requests > 0 ? Math.round((row.successes / row.requests) * 10_000) / 100 : 100,
      avgDurationMs: Math.round(row.avg_duration_ms),
    }))

    const domainRows = db
      .query(
        `SELECT target_domain AS domain,
          COUNT(*) AS requests,
          COALESCE(SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END), 0) AS successes,
          COALESCE(SUM(CASE WHEN outcome != 'success' THEN 1 ELSE 0 END), 0) AS errors
         FROM usage_logs
         WHERE ${where} AND target_domain IS NOT NULL AND target_domain != ''
         GROUP BY target_domain
         ORDER BY requests DESC
         LIMIT 10`,
      )
      .all(...params) as { domain: string; requests: number; successes: number; errors: number }[]

    const topDomains: OverviewDomainItem[] = domainRows.map((row) => ({
      domain: row.domain,
      requests: row.requests,
      count: row.requests,
      successes: row.successes,
      errors: row.errors,
      successRate: row.requests > 0 ? Math.round((row.successes / row.requests) * 10_000) / 100 : 100,
    }))

    const recentRows = db
      .query(
        `SELECT * FROM usage_logs
         WHERE ${effectiveScope === "mine" ? "user_id = ?" : "1 = 1"}
         ORDER BY id DESC
         LIMIT 12`,
      )
      .all(...(effectiveScope === "mine" ? [options.userId ?? ""] : [])) as UsageLogRow[]

    const currentUserQuota = options.userId
      ? (db.query("SELECT quota_limit, quota_used FROM users WHERE id = ?").get(options.userId) as {
          quota_limit: number
          quota_used: number
        } | null)
      : null

    const totalRequests = agg.total_requests
    const successRate = totalRequests > 0 ? Math.round((agg.success_count / totalRequests) * 10_000) / 100 : 100

    return {
      scope: effectiveScope,
      minutes,
      summary: {
        totalRequests,
        successCount: agg.success_count,
        successRequests: agg.success_count,
        errorCount: agg.error_count,
        failedRequests: agg.error_count,
        deniedCount: agg.denied_count,
        authDeniedRequests: agg.denied_count,
        rateLimitedCount: agg.rate_limited_count,
        quotaExceededCount: agg.quota_exceeded_count,
        successRate,
        avgDurationMs: Math.round(agg.avg_duration_ms),
        quotaConsumed: agg.quota_consumed,
        quotaLimit: currentUserQuota?.quota_limit ?? -1,
        quotaUsed: currentUserQuota?.quota_used ?? agg.quota_consumed,
        activeKeys: keyStats.active_keys,
        totalKeys: keyStats.total_keys,
        totalUsers: userStats.total_users,
        activeUsers: userStats.active_users,
      },
      timeline,
      endpoints,
      topDomains,
      recentLogs: recentRows.map(mapUsageLogRow),
    }
  }

  queryLogs(query: LogsQuery): LogsPageResult {
    const db = this.ensureDb()
    const page = Math.max(1, Math.floor(query.page ?? 1))
    const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)))

    const predicates: string[] = []
    const params: (string | number)[] = []

    if (!query.isAdmin) {
      predicates.push("user_id = ?")
      params.push(query.userId ?? "")
    } else if (query.filterUserId) {
      predicates.push("user_id = ?")
      params.push(query.filterUserId)
    }

    if (query.outcome) {
      predicates.push("outcome = ?")
      params.push(query.outcome)
    }
    if (query.endpoint?.trim()) {
      const ep = query.endpoint.trim().toLowerCase()
      if (ep.startsWith("/")) {
        const escaped = ep.replace(/[\\%_]/g, "\\$&")
        predicates.push(
          "(lower(endpoint) = ? OR lower(endpoint) LIKE ? ESCAPE '\\' OR lower(endpoint) LIKE ? ESCAPE '\\' OR lower(endpoint) LIKE ? ESCAPE '\\')",
        )
        params.push(ep, `${escaped}/%`, `% ${escaped}`, `% ${escaped}/%`)
      } else {
        predicates.push("instr(lower(endpoint), ?) > 0")
        params.push(ep)
      }
    }
    if (query.apiKeyId) {
      predicates.push("api_key_id = ?")
      params.push(query.apiKeyId)
    }
    if (query.minutes !== undefined && Number.isFinite(query.minutes) && query.minutes > 0) {
      predicates.push("created_at >= ?")
      params.push(Date.now() - query.minutes * 60_000)
    }
    if (query.search?.trim()) {
      predicates.push(
        `instr(lower(
          request_id || ' ' ||
          endpoint || ' ' ||
          coalesce(target_domain, '') || ' ' ||
          coalesce(username, '') || ' ' ||
          coalesce(api_key_name, '') || ' ' ||
          coalesce(api_key_prefix, '') || ' ' ||
          coalesce(error_code, '') || ' ' ||
          coalesce(error_message, '') || ' ' ||
          coalesce(client_ip, '')
        ), ?) > 0`,
      )
      params.push(query.search.trim().toLowerCase())
    }

    const where = predicates.length > 0 ? `WHERE ${predicates.join(" AND ")}` : ""
    const total = (db.query(`SELECT COUNT(*) AS count FROM usage_logs ${where}`).get(...params) as { count: number })
      .count
    const rows = db
      .query(`SELECT * FROM usage_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as UsageLogRow[]

    return {
      items: rows.map(mapUsageLogRow),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    }
  }
}
