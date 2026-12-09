import { Elysia } from "elysia"
import {
  type AuthStore,
  AuthStoreError,
  authenticateSession,
  authStore,
  hashPassword,
  type PublicUser,
  type SystemSettings,
  type UserRole,
  type UserStatus,
} from "../auth"

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function asRecord(body: unknown): Record<string, unknown> {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>
  }
  return {}
}

function validateEmail(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: null }
  if (typeof raw !== "string") return { ok: false, error: "Email must be a string" }
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return { ok: true, value: null }
  if (trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    return { ok: false, error: "Please enter a valid email address" }
  }
  return { ok: true, value: trimmed }
}

function parseIntInRange(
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

function requireAdmin(
  request: Request,
  store: AuthStore,
):
  | { ok: true; user: PublicUser }
  | { ok: false; status: number; body: { ok: false; error: string; errorCode: string } } {
  const user = authenticateSession(request, store)
  if (!user) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" },
    }
  }
  if (user.role !== "admin") {
    return {
      ok: false,
      status: 403,
      body: { ok: false, error: "Administrator privileges required", errorCode: "FORBIDDEN" },
    }
  }
  return { ok: true, user }
}

export function adminRoute(store: AuthStore = authStore) {
  return new Elysia()
    .get("/api/admin/users", ({ request, query, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }

      const role: UserRole | undefined = query.role === "admin" || query.role === "user" ? query.role : undefined
      const status: UserStatus | undefined =
        query.status === "active" || query.status === "disabled" ? query.status : undefined
      const search = typeof query.search === "string" ? query.search : undefined
      const page = query.page !== undefined ? Number(query.page) : 1
      const pageSize = query.pageSize !== undefined ? Number(query.pageSize) : 20

      const result = store.listUsers({
        search,
        role,
        status,
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      })

      return { ok: true, data: result }
    })
    .post("/api/admin/users", async ({ request, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }

      const data = asRecord(body)
      const username = typeof data.username === "string" ? data.username.trim() : ""
      const password = typeof data.password === "string" ? data.password : ""
      const displayName = typeof data.displayName === "string" ? data.displayName.trim() : undefined

      if (!USERNAME_RE.test(username)) {
        set.status = 400
        return {
          ok: false,
          error: "Username must be 3-32 characters and use only letters, numbers, underscores, or hyphens",
          errorCode: "INVALID_USERNAME",
        }
      }
      if (password.length < 6 || password.length > 128) {
        set.status = 400
        return { ok: false, error: "Password must be between 6 and 128 characters", errorCode: "INVALID_PASSWORD" }
      }
      if (displayName !== undefined && displayName.length > 64) {
        set.status = 400
        return { ok: false, error: "Display name must be 64 characters or fewer", errorCode: "INVALID_DISPLAY_NAME" }
      }

      const emailCheck = validateEmail(data.email)
      if (!emailCheck.ok) {
        set.status = 400
        return { ok: false, error: emailCheck.error, errorCode: "INVALID_EMAIL" }
      }

      const role: UserRole =
        data.role === undefined ? "user" : data.role === "admin" || data.role === "user" ? data.role : ("" as UserRole)
      if (!role) {
        set.status = 400
        return { ok: false, error: 'role must be "admin" or "user"', errorCode: "INVALID_ROLE" }
      }

      const status: UserStatus =
        data.status === undefined
          ? "active"
          : data.status === "active" || data.status === "disabled"
            ? data.status
            : ("" as UserStatus)
      if (!status) {
        set.status = 400
        return { ok: false, error: 'status must be "active" or "disabled"', errorCode: "INVALID_STATUS" }
      }

      let quotaLimit: number | undefined
      if (data.quotaLimit !== undefined) {
        const parsed = parseIntInRange(data.quotaLimit, -1, 1_000_000_000, "quotaLimit")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_QUOTA" }
        }
        quotaLimit = parsed.value
      }

      const passwordHash = await hashPassword(password)
      try {
        const user = store.createUserByAdmin({
          username,
          passwordHash,
          displayName: displayName || username,
          email: emailCheck.value,
          role,
          status,
          quotaLimit,
        })
        set.status = 201
        return { ok: true, data: { user } }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .patch("/api/admin/users/:id", async ({ request, params, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }

      const data = asRecord(body)
      const patch: {
        displayName?: string
        email?: string | null
        role?: UserRole
        status?: UserStatus
        quotaLimit?: number
        quotaUsed?: number
        passwordHash?: string
      } = {}

      if (data.displayName !== undefined) {
        if (typeof data.displayName !== "string" || !data.displayName.trim() || data.displayName.trim().length > 64) {
          set.status = 400
          return {
            ok: false,
            error: "Display name must be between 1 and 64 characters",
            errorCode: "INVALID_DISPLAY_NAME",
          }
        }
        patch.displayName = data.displayName.trim()
      }

      if (data.email !== undefined) {
        const emailCheck = validateEmail(data.email)
        if (!emailCheck.ok) {
          set.status = 400
          return { ok: false, error: emailCheck.error, errorCode: "INVALID_EMAIL" }
        }
        patch.email = emailCheck.value
      }

      if (data.role !== undefined) {
        if (data.role !== "admin" && data.role !== "user") {
          set.status = 400
          return { ok: false, error: 'role must be "admin" or "user"', errorCode: "INVALID_ROLE" }
        }
        patch.role = data.role
      }

      if (data.status !== undefined) {
        if (data.status !== "active" && data.status !== "disabled") {
          set.status = 400
          return { ok: false, error: 'status must be "active" or "disabled"', errorCode: "INVALID_STATUS" }
        }
        patch.status = data.status
      }

      if (data.quotaLimit !== undefined) {
        const parsed = parseIntInRange(data.quotaLimit, -1, 1_000_000_000, "quotaLimit")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_QUOTA" }
        }
        patch.quotaLimit = parsed.value
      }

      if (data.resetQuota === true) {
        patch.quotaUsed = 0
      } else if (data.quotaUsed !== undefined) {
        const parsed = parseIntInRange(data.quotaUsed, 0, 1_000_000_000, "quotaUsed")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_QUOTA_USED" }
        }
        patch.quotaUsed = parsed.value
      }

      if (data.password !== undefined) {
        if (typeof data.password !== "string" || data.password.length < 6 || data.password.length > 128) {
          set.status = 400
          return { ok: false, error: "Password must be between 6 and 128 characters", errorCode: "INVALID_PASSWORD" }
        }
        patch.passwordHash = await hashPassword(data.password)
      }

      try {
        const user = store.updateUserByAdmin(params.id, patch)
        return { ok: true, data: { user } }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .delete("/api/admin/users/:id", ({ request, params, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }

      try {
        store.deleteUser(params.id)
        return { ok: true, data: { deleted: true, id: params.id } }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .get("/api/admin/settings", ({ request, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }
      return { ok: true, data: { settings: store.getSettings() } }
    })
    .patch("/api/admin/settings", ({ request, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const guard = requireAdmin(request, store)
      if (!guard.ok) {
        set.status = guard.status
        return guard.body
      }

      const data = asRecord(body)
      const patch: Partial<SystemSettings> = {}

      if (data.siteName !== undefined) {
        if (typeof data.siteName !== "string" || !data.siteName.trim() || data.siteName.trim().length > 64) {
          set.status = 400
          return { ok: false, error: "siteName must be between 1 and 64 characters", errorCode: "INVALID_SITE_NAME" }
        }
        patch.siteName = data.siteName.trim()
      }

      if (data.announcement !== undefined) {
        if (typeof data.announcement !== "string" || data.announcement.length > 1000) {
          set.status = 400
          return {
            ok: false,
            error: "announcement must be a string of 1000 characters or fewer",
            errorCode: "INVALID_ANNOUNCEMENT",
          }
        }
        patch.announcement = data.announcement
      }

      if (data.allowRegistration !== undefined) {
        if (typeof data.allowRegistration !== "boolean") {
          set.status = 400
          return {
            ok: false,
            error: "allowRegistration must be a boolean",
            errorCode: "INVALID_SETTING",
          }
        }
        patch.allowRegistration = data.allowRegistration
      }

      if (data.requireApiKeyAuth !== undefined) {
        if (typeof data.requireApiKeyAuth !== "boolean") {
          set.status = 400
          return {
            ok: false,
            error: "requireApiKeyAuth must be a boolean",
            errorCode: "INVALID_SETTING",
          }
        }
        patch.requireApiKeyAuth = data.requireApiKeyAuth
      }

      if (data.defaultUserQuota !== undefined) {
        const parsed = parseIntInRange(data.defaultUserQuota, -1, 1_000_000_000, "defaultUserQuota")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_SETTING" }
        }
        patch.defaultUserQuota = parsed.value
      }

      if (data.defaultKeyRpm !== undefined) {
        const parsed = parseIntInRange(data.defaultKeyRpm, 0, 100_000, "defaultKeyRpm")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_SETTING" }
        }
        patch.defaultKeyRpm = parsed.value
      }

      if (data.maxKeysPerUser !== undefined) {
        const parsed = parseIntInRange(data.maxKeysPerUser, 1, 1000, "maxKeysPerUser")
        if (!parsed.ok) {
          set.status = 400
          return { ok: false, error: parsed.error, errorCode: "INVALID_SETTING" }
        }
        patch.maxKeysPerUser = parsed.value
      }

      const settings = store.updateSettings(patch)
      return { ok: true, data: { settings } }
    })
}
