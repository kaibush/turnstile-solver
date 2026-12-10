export type UserRole = "admin" | "user"
export type UserStatus = "active" | "disabled"
export type ApiKeyStatus = "active" | "disabled"
export type ApiKeyScope = "solver" | "scrape" | "sessions"
export type UsageOutcome = "success" | "error" | "auth_denied" | "rate_limited" | "quota_exceeded"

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
  requestBody?: string | null
  responseBody?: string | null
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

export interface BootstrapStatus {
  hasUsers: boolean
  allowRegistration: boolean
  siteName: string
  announcement: string
  requireApiKeyAuth: boolean
}

export interface OverviewResponse {
  summary: {
    totalRequests: number
    successRequests: number
    failedRequests: number
    authDeniedRequests: number
    successRate: number
    avgDurationMs: number
    activeKeys: number
    totalKeys: number
    quotaLimit: number
    quotaUsed: number
    totalUsers?: number
    activeUsers?: number
  }
  timeline: Array<{
    bucket: number
    label: string
    total: number
    success: number
    error: number
    authDenied: number
    avgDurationMs: number
  }>
  endpoints: Array<{
    endpoint: string
    count: number
    successRate: number
    avgDurationMs: number
  }>
  topDomains: Array<{
    domain: string
    count: number
    successRate: number
  }>
  recentLogs: UsageLogItem[]
  system: {
    version: string
    uptimeSeconds: number
    requireApiKeyAuth: boolean
    browserPoolReady: boolean
    browserPoolSize: number
    browserPoolAvailable: number
    browserPoolBusy: number
    activeSolverTasks: number
  }
}

export interface PaginatedLogsResponse {
  items: UsageLogItem[]
  total: number
  page: number
  pageSize: number
}

export interface AdminUsersResponse {
  items: PublicUser[]
  total: number
  summary: {
    totalUsers: number
    activeUsers: number
    disabledUsers: number
    adminCount: number
  }
}
