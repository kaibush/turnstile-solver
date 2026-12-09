import { Elysia } from "elysia"
import {
  type AuthStore,
  AuthStoreError,
  authenticateSession,
  authStore,
  hashPassword,
  signJwt,
  verifyPassword,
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

export function authRoute(store: AuthStore = authStore) {
  return new Elysia()
    .get("/api/auth/bootstrap-status", ({ set }) => {
      set.headers["Cache-Control"] = "no-store"
      const settings = store.getSettings()
      const hasUsers = store.hasUsers()
      return {
        ok: true,
        data: {
          hasUsers,
          allowRegistration: settings.allowRegistration,
          siteName: settings.siteName,
          announcement: settings.announcement,
          requireApiKeyAuth: settings.requireApiKeyAuth,
        },
      }
    })
    .post("/api/auth/register", async ({ body, set }) => {
      set.headers["Cache-Control"] = "no-store"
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
        return {
          ok: false,
          error: "Password must be between 6 and 128 characters",
          errorCode: "INVALID_PASSWORD",
        }
      }
      if (displayName !== undefined && displayName.length > 64) {
        set.status = 400
        return {
          ok: false,
          error: "Display name must be 64 characters or fewer",
          errorCode: "INVALID_DISPLAY_NAME",
        }
      }

      const emailCheck = validateEmail(data.email)
      if (!emailCheck.ok) {
        set.status = 400
        return { ok: false, error: emailCheck.error, errorCode: "INVALID_EMAIL" }
      }

      if (store.hasUsers() && !store.getSettings().allowRegistration) {
        set.status = 403
        return {
          ok: false,
          error: "User registration is currently disabled",
          errorCode: "REGISTRATION_DISABLED",
        }
      }

      const passwordHash = await hashPassword(password)
      try {
        const user = store.registerUser({
          username,
          passwordHash,
          displayName: displayName || username,
          email: emailCheck.value,
        })
        const token = signJwt({ sub: user.id, role: user.role, username: user.username }, store.getJwtSecret())
        set.status = 201
        return { ok: true, data: { token, user } }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .post("/api/auth/login", async ({ body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const data = asRecord(body)
      const identifier =
        (typeof data.username === "string" && data.username.trim()) ||
        (typeof data.email === "string" && data.email.trim()) ||
        (typeof data.identifier === "string" && data.identifier.trim()) ||
        ""
      const password = typeof data.password === "string" ? data.password : ""

      if (!identifier || !password) {
        set.status = 400
        return {
          ok: false,
          error: "Username/email and password are required",
          errorCode: "MISSING_CREDENTIALS",
        }
      }

      const found = store.findUserForLogin(identifier)
      if (!found) {
        set.status = 401
        return {
          ok: false,
          error: "Invalid username or password",
          errorCode: "INVALID_CREDENTIALS",
        }
      }

      const valid = await verifyPassword(password, found.passwordHash)
      if (!valid) {
        set.status = 401
        return {
          ok: false,
          error: "Invalid username or password",
          errorCode: "INVALID_CREDENTIALS",
        }
      }

      if (found.user.status !== "active") {
        set.status = 403
        return {
          ok: false,
          error: "Your account has been disabled",
          errorCode: "ACCOUNT_DISABLED",
        }
      }

      const user = store.touchLastLogin(found.user.id) ?? found.user
      const token = signJwt({ sub: user.id, role: user.role, username: user.username }, store.getJwtSecret())
      return { ok: true, data: { token, user } }
    })
    .get("/api/auth/me", ({ request, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }
      return { ok: true, data: { user } }
    })
    .patch("/api/auth/profile", ({ request, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const data = asRecord(body)
      const patch: { displayName?: string; email?: string | null } = {}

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

      try {
        const updated = store.updateProfile(user.id, patch)
        return { ok: true, data: { user: updated } }
      } catch (error) {
        if (error instanceof AuthStoreError) {
          set.status = error.statusCode
          return { ok: false, error: error.message, errorCode: error.code }
        }
        throw error
      }
    })
    .post("/api/auth/change-password", async ({ request, body, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const data = asRecord(body)
      const currentPassword = typeof data.currentPassword === "string" ? data.currentPassword : ""
      const newPassword = typeof data.newPassword === "string" ? data.newPassword : ""

      if (!currentPassword || !newPassword) {
        set.status = 400
        return {
          ok: false,
          error: "Current password and new password are required",
          errorCode: "MISSING_PASSWORD",
        }
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        set.status = 400
        return {
          ok: false,
          error: "New password must be between 6 and 128 characters",
          errorCode: "INVALID_PASSWORD",
        }
      }

      const existingHash = store.getUserPasswordHash(user.id)
      if (!existingHash || !(await verifyPassword(currentPassword, existingHash))) {
        set.status = 400
        return {
          ok: false,
          error: "Current password is incorrect",
          errorCode: "INVALID_CURRENT_PASSWORD",
        }
      }

      const nextHash = await hashPassword(newPassword)
      store.updatePasswordHash(user.id, nextHash)
      return { ok: true, data: { changed: true } }
    })
}
