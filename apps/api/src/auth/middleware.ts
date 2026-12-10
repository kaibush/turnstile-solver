import { randomUUID } from "node:crypto"
import { verifyJwt } from "./crypto"
import type { AuthStore } from "./store"
import type { ApiKeyScope, AuthContext, PublicUser, UsageOutcome } from "./types"

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function getClientIp(request: Request): string | null {
  const cfIp = nonEmptyString(request.headers.get("cf-connecting-ip"))
  if (cfIp) return cfIp

  const forwardedFor = nonEmptyString(request.headers.get("x-forwarded-for"))
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim()
    if (first) return first
  }

  return nonEmptyString(request.headers.get("x-real-ip"))
}

export function extractApiKey(request: Request, body?: unknown, query?: Record<string, unknown>): string | null {
  const authorization = request.headers.get("authorization")
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
    const bearer = match?.[1]?.trim()
    if (bearer) return bearer
  }

  const headerKey = nonEmptyString(request.headers.get("x-api-key"))
  if (headerKey) return headerKey

  if (isPlainObject(body)) {
    const clientKey = nonEmptyString(body.clientKey)
    if (clientKey) return clientKey
    const apiKey = nonEmptyString(body.apiKey)
    if (apiKey) return apiKey
  }

  if (query) {
    const qKey = nonEmptyString(query.key) ?? nonEmptyString(query.apiKey) ?? nonEmptyString(query.clientKey)
    if (qKey) return qKey
  }

  return null
}

function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    if (key !== name) continue
    const rawValue = part.slice(eq + 1).trim()
    if (!rawValue) return null
    try {
      return decodeURIComponent(rawValue)
    } catch {
      return rawValue
    }
  }
  return null
}

export function extractBearerJwt(request: Request): string | null {
  const authorization = request.headers.get("authorization")
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim())
    const bearer = match?.[1]?.trim()
    if (bearer) return bearer
  }
  return readCookie(request.headers.get("cookie"), "trawl_session")
}

export function authenticateSession(request: Request, store: AuthStore): PublicUser | null {
  const token = extractBearerJwt(request)
  if (!token) return null
  const payload = verifyJwt(token, store.getJwtSecret())
  if (!payload) return null
  const user = store.getUserById(payload.sub, true)
  if (user?.status !== "active") return null
  return user
}

export interface EnforceApiKeyOptions {
  store: AuthStore
  request: Request
  body?: unknown
  query?: Record<string, unknown>
  scope: ApiKeyScope
  endpoint: string
  targetUrl?: string
  requestId?: string
  requireAuthOverride?: boolean
  /** Skip per-minute RPM counting for read-only polling routes like /getTaskResult and /result. */
  skipRateLimit?: boolean
}

export type EnforceApiKeyResult =
  | {
      allowed: true
      auth: AuthContext | null
    }
  | {
      allowed: false
      status: number
      headers?: Record<string, string>
      body: {
        errorId: 1
        errorCode: string
        errorDescription: string
        error: string
        requestId: string
      }
    }

export function enforceApiKey(options: EnforceApiKeyOptions): EnforceApiKeyResult {
  const reqId = options.requestId ?? randomUUID()
  const requireAuth = options.requireAuthOverride ?? options.store.getSettings().requireApiKeyAuth
  const rawKey = extractApiKey(options.request, options.body, options.query)

  if (!requireAuth && !rawKey) {
    return { allowed: true, auth: null }
  }

  const clientIp = getClientIp(options.request)
  const userAgent = options.request.headers.get("user-agent")
  const decision = options.store.authorizeKey(rawKey ?? "", options.scope, clientIp, {
    skipRateLimit: options.skipRateLimit,
  })

  if (!decision.ok) {
    const denialBody = {
      errorId: 1 as const,
      errorCode: decision.errorCode,
      errorDescription: decision.message,
      error: decision.message,
      requestId: reqId,
    }
    const requestPayload =
      options.body !== undefined
        ? options.body
        : options.query && Object.keys(options.query).length > 0
          ? options.query
          : null

    options.store.consumeQuotaAndLog({
      requestId: reqId,
      userId: decision.user?.id ?? null,
      username: decision.user?.username ?? null,
      apiKeyId: decision.apiKey?.id ?? null,
      apiKeyName: decision.apiKey?.name ?? null,
      apiKeyPrefix: decision.apiKey?.keyPrefix ?? (rawKey ? rawKey.slice(0, 14) : null),
      endpoint: options.endpoint,
      targetUrl: options.targetUrl ?? null,
      statusCode: decision.status,
      outcome: decision.outcome,
      errorCode: decision.errorCode,
      errorMessage: decision.message,
      durationMs: 0,
      quotaCost: 0,
      clientIp,
      userAgent,
      requestBody: requestPayload,
      responseBody: denialBody,
    })

    return {
      allowed: false,
      status: decision.status,
      ...(decision.retryAfter !== undefined ? { headers: { "Retry-After": String(decision.retryAfter) } } : {}),
      body: denialBody,
    }
  }

  return {
    allowed: true,
    auth: {
      user: decision.user,
      apiKey: decision.apiKey,
      rawKeyPrefix: decision.apiKey.keyPrefix,
    },
  }
}

export function recordApiUsage(options: {
  store: AuthStore
  auth: AuthContext | null
  request: Request
  requestId?: string
  endpoint: string
  targetUrl?: string | null
  statusCode: number
  outcome: UsageOutcome
  errorCode?: string | null
  errorMessage?: string | null
  durationMs: number
  quotaCost?: number
  requestBody?: unknown
  responseBody?: unknown
}): void {
  options.store.consumeQuotaAndLog({
    requestId: options.requestId,
    userId: options.auth?.user.id ?? null,
    username: options.auth?.user.username ?? null,
    apiKeyId: options.auth?.apiKey.id ?? null,
    apiKeyName: options.auth?.apiKey.name ?? null,
    apiKeyPrefix: options.auth?.rawKeyPrefix ?? null,
    endpoint: options.endpoint,
    targetUrl: options.targetUrl ?? null,
    statusCode: options.statusCode,
    outcome: options.outcome,
    errorCode: options.errorCode ?? null,
    errorMessage: options.errorMessage ?? null,
    durationMs: options.durationMs,
    quotaCost: options.quotaCost ?? (options.auth && options.outcome === "success" ? 1 : 0),
    clientIp: getClientIp(options.request),
    userAgent: options.request.headers.get("user-agent"),
    requestBody: options.requestBody,
    responseBody: options.responseBody,
  })
}
