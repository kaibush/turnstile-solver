import { Elysia } from "elysia"
import {
  ALL_API_KEY_SCOPES,
  type ApiKeyScope,
  type ApiKeyStatus,
  type AuthStore,
  AuthStoreError,
  authenticateSession,
  authStore,
} from "../auth"

function asRecord(body: unknown): Record<string, unknown> {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>
  }
  return {}
}

function parseScopesInput(raw: unknown): { ok: true; value: ApiKeyScope[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "At least one scope (solver, scrape, sessions) must be selected" }
  }
  const scopes: ApiKeyScope[] = []
  for (const item of raw) {
    if (typeof item !== "string" || !(ALL_API_KEY_SCOPES as readonly string[]).includes(item)) {
      return { ok: false, error: `Invalid scope: ${String(item)}` }
    }
    if (!scopes.includes(item as ApiKeyScope)) scopes.push(item as ApiKeyScope)
  }
  return { ok: true, value: scopes }
}

function parseAllowedIps(raw: unknown): { ok: true; value: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  let list: string[]
  if (typeof raw === "string") {
    list = raw
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
  } else if (Array.isArray(raw)) {
    if (!raw.every((item) => typeof item === "string")) {
      return { ok: false, error: "allowedIps must be an array of IP strings" }
    }
    list = raw.map((s) => s.trim()).filter(Boolean)
  } else {
    return { ok: false, error: "allowedIps must be an array of IP strings" }
  }
  if (list.length > 64) {
    return { ok: false, error: "At most 64 IP allowlist rules are supported" }
  }
  return { ok: true, value: [...new Set(list)] }
}

function parseExpiresAt(raw: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return { ok: false, error: "expiresAt must be a positive timestamp" }
    return { ok: true, value: Math.floor(raw) }
  }
  if (typeof raw === "string") {
    const parsed = Date.parse(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return { ok: false, error: "expiresAt must be a valid date or timestamp" }
    }
    return { ok: true, value: Math.floor(parsed) }
  }
  return { ok: false, error: "expiresAt must be a timestamp, ISO date string, or null" }
}

function parseOptionalInt(
  raw: unknown,
  min: number,
  max: number,
  field: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const num = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num < min || num > max) {
    return { ok: false, error: `${field} must be an integer between ${min} and ${max}` }
  }
  return { ok: true, value: num }
}

export function keysRoute(store: AuthStore = authStore) {
  return new Elysia()
    .get("/api/keys", ({ request, query, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const isAdmin = user.role === "admin"
      const search = typeof query.search === "string" ? query.search : undefined
      const status: ApiKeyStatus | undefined =
        query.status === "active" || query.status === "disabled" ? query.status : undefined
      const scope = query.scope === "all" ? "all" : "mine"
      const requestedUserId = typeof query.userId === "string" && query.userId.trim() ? query.userId.trim() : undefined

      let effectiveUserId: string | undefined
      if (!isAdmin) {
        effectiveUserId = user.id
      } else if (requestedUserId) {
        effectiveUserId = requestedUserId
      } else if (scope !== "all") {
        effectiveUserId = user.id
      }

      const items = store.listApiKeys({ userId: effectiveUserId, search, status })
      return { ok: true, data: { items, total: items.length } }
    })
    .post("/api/keys", ({ request, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const data = asRecord(body)
      const isAdmin = user.role === "admin"
      const settings = store.getSettings()

      const name = typeof data.name === "string" ? data.name.trim() : ""
      if (!name || name.length > 64) {
        set.status = 400
        return { ok: false, error: "Key name must be between 1 and 64 characters", errorCode: "INVALID_KEY_NAME" }
      }

      let targetUserId = user.id
      if (data.userId !== undefined && data.userId !== user.id) {
        if (!isAdmin) {
          set.status = 403
          return { ok: false, error: "Cannot create API keys for another user", errorCode: "FORBIDDEN" }
        }
        if (typeof data.userId !== "string" || !data.userId.trim()) {
          set.status = 400
          return { ok: false, error: "Invalid userId", errorCode: "INVALID_USER_ID" }
        }
        targetUserId = data.userId.trim()
      }

      if (!isAdmin) {
        const currentCount = store.countUserKeys(user.id)
        if (currentCount >= settings.maxKeysPerUser) {
          set.status = 403
          return {
            ok: false,
            error: `Maximum of ${settings.maxKeysPerUser} API keys per user reached`,
            errorCode: "MAX_KEYS_REACHED",
          }
        }
      }

      let scopes: ApiKeyScope[] = [...ALL_API_KEY_SCOPES]
      if (data.scopes !== undefined) {
        const parsed = parseScopesInput(data.scopes)
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_SCOPES" }
        }
        scopes = parsed.value
      }

      let quotaLimit = -1
      if (data.quotaLimit !== undefined) {
        const parsed = parseOptionalInt(data.quotaLimit, -1, 1_000_000_000, "quotaLimit")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_QUOTA" }
        }
        if (!isAdmin && user.quotaLimit >= 0 && parsed.value > user.quotaLimit) {
          set.status = 403
          return {
            ok: false,
            error: "Key quota cannot exceed your account quota limit",
            errorCode: "QUOTA_EXCEEDS_ACCOUNT",
          }
        }
        quotaLimit = parsed.value
      }

      let rateLimitRpm = settings.defaultKeyRpm
      if (data.rateLimitRpm !== undefined) {
        const parsed = parseOptionalInt(data.rateLimitRpm, 0, 100_000, "rateLimitRpm")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_RATE_LIMIT" }
        }
        if (!isAdmin && settings.defaultKeyRpm > 0 && (parsed.value === 0 || parsed.value > settings.defaultKeyRpm)) {
          set.status = 403
          return {
            ok: false,
            error: `Rate limit cannot exceed the allowed maximum of ${settings.defaultKeyRpm} RPM`,
            errorCode: "RATE_LIMIT_EXCEEDS_ALLOWED",
          }
        }
        rateLimitRpm = parsed.value
      }

      const ipsCheck = parseAllowedIps(data.allowedIps)
      if (!ipsCheck.ok) {
        set.status = 400
        return { ok: false, error: ipsCheck.error, errorCode: "INVALID_ALLOWED_IPS" }
      }

      const expiresCheck = parseExpiresAt(data.expiresAt)
      if (!expiresCheck.ok) {
        set.status = 400
        return { ok: false, error: expiresCheck.error, errorCode: "INVALID_EXPIRES_AT" }
      }

      try {
        const created = store.createApiKey({
          userId: targetUserId,
          name,
          scopes,
          quotaLimit,
          rateLimitRpm,
          allowedIps: ipsCheck.value,
          expiresAt: expiresCheck.value,
        })
        set.status = 201
        return { ok: true, data: created }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .get("/api/keys/:id/reveal", ({ request, params, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const key = store.getApiKeyById(params.id)
      if (!key) {
        set.status = 404
        return { ok: false, error: "API key not found", errorCode: "KEY_NOT_FOUND" }
      }
      if (key.userId !== user.id && user.role !== "admin") {
        set.status = 403
        return { ok: false, error: "Forbidden", errorCode: "FORBIDDEN" }
      }

      const rawKey = store.revealApiKey(params.id)
      if (!rawKey) {
        set.status = 404
        return { ok: false, error: "API key not found", errorCode: "KEY_NOT_FOUND" }
      }
      return { ok: true, data: { rawKey } }
    })
    .patch("/api/keys/:id", ({ request, params, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const existing = store.getApiKeyById(params.id)
      if (!existing) {
        set.status = 404
        return { ok: false, error: "API key not found", errorCode: "KEY_NOT_FOUND" }
      }

      const isAdmin = user.role === "admin"
      if (existing.userId !== user.id && !isAdmin) {
        set.status = 403
        return { ok: false, error: "Forbidden", errorCode: "FORBIDDEN" }
      }

      const data = asRecord(body)
      const settings = store.getSettings()
      const patch: {
        name?: string
        status?: ApiKeyStatus
        scopes?: ApiKeyScope[]
        quotaLimit?: number
        rateLimitRpm?: number
        allowedIps?: string[]
        expiresAt?: number | null
      } = {}

      if (data.name !== undefined) {
        if (typeof data.name !== "string" || !data.name.trim() || data.name.trim().length > 64) {
          set.status = 400
          return { ok: false, error: "Key name must be between 1 and 64 characters", errorCode: "INVALID_KEY_NAME" }
        }
        patch.name = data.name.trim()
      }

      if (data.status !== undefined) {
        if (data.status !== "active" && data.status !== "disabled") {
          set.status = 400
          return { ok: false, error: 'status must be "active" or "disabled"', errorCode: "INVALID_STATUS" }
        }
        patch.status = data.status
      }

      if (data.scopes !== undefined) {
        const parsed = parseScopesInput(data.scopes)
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_SCOPES" }
        }
        patch.scopes = parsed.value
      }

      if (data.quotaLimit !== undefined) {
        const parsed = parseOptionalInt(data.quotaLimit, -1, 1_000_000_000, "quotaLimit")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_QUOTA" }
        }
        if (!isAdmin) {
          if (user.quotaLimit >= 0 && parsed.value > user.quotaLimit) {
            set.status = 403
            return {
              ok: false,
              error: "Key quota cannot exceed your account quota limit",
              errorCode: "QUOTA_EXCEEDS_ACCOUNT",
            }
          }
          if (existing.quotaLimit >= 0 && (parsed.value === -1 || parsed.value > existing.quotaLimit)) {
            set.status = 403
            return {
              ok: false,
              error: "Non-admin users cannot raise an API key's quota limit",
              errorCode: "QUOTA_INCREASE_FORBIDDEN",
            }
          }
        }
        patch.quotaLimit = parsed.value
      }

      if (data.rateLimitRpm !== undefined) {
        const parsed = parseOptionalInt(data.rateLimitRpm, 0, 100_000, "rateLimitRpm")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_RATE_LIMIT" }
        }
        if (!isAdmin) {
          const maxRpm = settings.defaultKeyRpm > 0 ? Math.max(settings.defaultKeyRpm, existing.rateLimitRpm) : 0
          if (maxRpm > 0 && (parsed.value === 0 || parsed.value > maxRpm)) {
            set.status = 403
            return {
              ok: false,
              error: `Rate limit cannot exceed ${maxRpm} RPM`,
              errorCode: "RATE_LIMIT_EXCEEDS_ALLOWED",
            }
          }
        }
        patch.rateLimitRpm = parsed.value
      }

      if (data.allowedIps !== undefined) {
        const ipsCheck = parseAllowedIps(data.allowedIps)
        if (!ipsCheck.ok) {
          set.status = 400
          return { ok: false, error: ipsCheck.error, errorCode: "INVALID_ALLOWED_IPS" }
        }
        patch.allowedIps = ipsCheck.value
      }

      if (data.expiresAt !== undefined) {
        const expiresCheck = parseExpiresAt(data.expiresAt)
        if (!expiresCheck.ok) {
          set.status = 400
          return { ok: false, error: expiresCheck.error, errorCode: "INVALID_EXPIRES_AT" }
        }
        patch.expiresAt = expiresCheck.value
      }

      const updated = store.updateApiKey(params.id, patch)
      return { ok: true, data: { key: updated } }
    })
    .delete("/api/keys/:id", ({ request, params, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const existing = store.getApiKeyById(params.id)
      if (!existing) {
        set.status = 404
        return { ok: false, error: "API key not found", errorCode: "KEY_NOT_FOUND" }
      }
      if (existing.userId !== user.id && user.role !== "admin") {
        set.status = 403
        return { ok: false, error: "Forbidden", errorCode: "FORBIDDEN" }
      }

      store.deleteApiKey(params.id)
      return { ok: true, data: { deleted: true, id: params.id } }
    })
}
