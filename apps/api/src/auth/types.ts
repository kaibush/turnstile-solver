export type UserRole = "admin" | "user"
export type UserStatus = "active" | "disabled"
export type ApiKeyStatus = "active" | "disabled"
export type ApiKeyScope = "solver" | "scrape" | "sessions"
export type UsageOutcome = "success" | "error" | "auth_denied" | "rate_limited" | "quota_exceeded"

export const ALL_API_KEY_SCOPES: readonly ApiKeyScope[] = ["solver", "scrape", "sessions"] as const

export interface PublicUser {
  id: string
  username: string
  displayName: string
  email: string | null
  role: UserRole
  status: UserStatus
  quotaLimit: number
  quotaUsed: number
  createdAt: number
  updatedAt: number
  lastLoginAt: number | null
  keyCount?: number
  totalRequests?: number
}

export interface ApiKeyItem {
  id: string
  userId: string
  username?: string
  name: string
  keyPrefix: string
  keySuffix: string
  maskedKey: string
  status: ApiKeyStatus
  scopes: ApiKeyScope[]
  quotaLimit: number
  quotaUsed: number
  rateLimitRpm: number
  allowedIps: string[]
  expiresAt: number | null
  lastUsedAt: number | null
  requestCount: number
  createdAt: number
  updatedAt: number
}

export interface UsageLogItem {
  id: number
  requestId: string
  userId: string | null
  username: string | null
  apiKeyId: string | null
  apiKeyName: string | null
  apiKeyPrefix: string | null
  endpoint: string
  targetDomain: string | null
  statusCode: number
  outcome: UsageOutcome
  errorCode: string | null
  errorMessage: string | null
  durationMs: number
  quotaCost: number
  clientIp: string | null
  userAgent: string | null
  requestBody: string | null
  responseBody: string | null
  createdAt: number
}

export interface SystemSettings {
  siteName: string
  announcement: string
  allowRegistration: boolean
  requireApiKeyAuth: boolean
  defaultUserQuota: number
  defaultKeyRpm: number
  maxKeysPerUser: number
}

export interface AuthContext {
  user: PublicUser
  apiKey: ApiKeyItem
  rawKeyPrefix: string
}

export interface JwtPayload {
  sub: string
  role: UserRole
  username: string
  iat: number
  exp: number
}

export interface GeneratedApiKey {
  rawKey: string
  keyPrefix: string
  keySuffix: string
  keyHash: string
}

export type AuthorizeKeyResult =
  | {
      ok: true
      user: PublicUser
      apiKey: ApiKeyItem
    }
  | {
      ok: false
      status: number
      errorCode: string
      message: string
      outcome: UsageOutcome
      user?: PublicUser
      apiKey?: ApiKeyItem
      retryAfter?: number
    }

export interface RateLimitCheck {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

export interface UsageLogInput {
  requestId?: string
  userId?: string | null
  username?: string | null
  apiKeyId?: string | null
  apiKeyName?: string | null
  apiKeyPrefix?: string | null
  endpoint: string
  targetDomain?: string | null
  targetUrl?: string | null
  statusCode: number
  outcome: UsageOutcome
  errorCode?: string | null
  errorMessage?: string | null
  durationMs?: number
  quotaCost?: number
  clientIp?: string | null
  userAgent?: string | null
  requestBody?: unknown
  responseBody?: unknown
  createdAt?: number
}

export interface OverviewTimelineBucket {
  timestamp: number
  bucket: number
  label: string
  requests: number
  total: number
  successes: number
  success: number
  errors: number
  error: number
  denied: number
  authDenied: number
  avgDurationMs: number
}

export interface OverviewEndpointItem {
  endpoint: string
  requests: number
  count: number
  successes: number
  errors: number
  successRate: number
  avgDurationMs: number
}

export interface OverviewDomainItem {
  domain: string
  requests: number
  count: number
  successes: number
  errors: number
  successRate: number
}

export interface OverviewResult {
  scope: "mine" | "all"
  minutes: number
  summary: {
    totalRequests: number
    successCount: number
    successRequests: number
    errorCount: number
    failedRequests: number
    deniedCount: number
    authDeniedRequests: number
    rateLimitedCount: number
    quotaExceededCount: number
    successRate: number
    avgDurationMs: number
    quotaConsumed: number
    quotaLimit: number
    quotaUsed: number
    activeKeys: number
    totalKeys: number
    totalUsers: number
    activeUsers: number
  }
  timeline: OverviewTimelineBucket[]
  endpoints: OverviewEndpointItem[]
  topDomains: OverviewDomainItem[]
  recentLogs: UsageLogItem[]
}

export interface LogsQuery {
  userId?: string
  isAdmin: boolean
  page?: number
  pageSize?: number
  outcome?: UsageOutcome
  endpoint?: string
  apiKeyId?: string
  filterUserId?: string
  search?: string
  minutes?: number
}

export interface LogsPageResult {
  items: UsageLogItem[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface UsersPageResult {
  items: PublicUser[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  summary: {
    totalUsers: number
    activeUsers: number
    disabledUsers: number
    adminCount: number
  }
}
