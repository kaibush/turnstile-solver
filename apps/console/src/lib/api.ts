import type {
  AdminUsersResponse,
  ApiKeyItem,
  ApiKeyScope,
  ApiKeyStatus,
  BootstrapStatus,
  OverviewResponse,
  PaginatedLogsResponse,
  PublicUser,
  SystemSettings,
  UserRole,
  UserStatus,
} from "../types/api"

export const TOKEN_STORAGE_KEY = "trawl_console_token"
export const UNAUTHORIZED_EVENT = "trawl:console:unauthorized"

export class ApiError extends Error {
  status: number
  code?: string
  details?: unknown

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.details = details
  }
}

export function getGatewayPrefix(): string {
  if (typeof window === "undefined") return ""
  const pathname = window.location.pathname || "/"
  const consoleIndex = pathname.indexOf("/console")
  if (consoleIndex >= 0) {
    const prefix = pathname.slice(0, consoleIndex)
    return prefix.endsWith("/") ? prefix.slice(0, -1) : prefix
  }
  if (pathname === "/capsolver" || pathname.startsWith("/capsolver/")) {
    return "/capsolver"
  }
  return ""
}

export function getApiBase(): string {
  return `${getGatewayPrefix()}/api`
}

export function getPublicGatewayUrl(): string {
  if (typeof window === "undefined") return ""
  return `${window.location.origin}${getGatewayPrefix()}`
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    }
  } catch {
    // ignore storage failures
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"
  body?: unknown
  query?: object
  auth?: boolean
  signal?: AbortSignal
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const base = getApiBase()
  const normalized = path.startsWith("/") ? path : `/${path}`
  const url = `${base}${normalized}`
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  return qs ? `${url}?${qs}` : url
}

function extractErrorMessage(payload: unknown, fallback: string): { message: string; code?: string } {
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>
    if (typeof rec.error === "string" && rec.error.trim()) {
      return {
        message: rec.error,
        code: typeof rec.code === "string" ? rec.code : undefined,
      }
    }
    if (rec.error && typeof rec.error === "object") {
      const errObj = rec.error as Record<string, unknown>
      const msg =
        (typeof errObj.message === "string" && errObj.message) ||
        (typeof errObj.description === "string" && errObj.description) ||
        fallback
      return {
        message: msg,
        code: typeof errObj.code === "string" ? errObj.code : undefined,
      }
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      return {
        message: rec.message,
        code: typeof rec.code === "string" ? rec.code : undefined,
      }
    }
    if (typeof rec.errorDescription === "string" && rec.errorDescription.trim()) {
      return {
        message: rec.errorDescription,
        code: typeof rec.errorCode === "string" ? rec.errorCode : undefined,
      }
    }
  }
  return { message: fallback }
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, query, auth = true, signal } = options
  const headers: Record<string, string> = {
    Accept: "application/json",
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
  }
  if (auth) {
    const token = getStoredToken()
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
  }

  let response: Response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network request failed"
    throw new ApiError(msg, 0, "NETWORK_ERROR")
  }

  const contentType = response.headers.get("content-type") || ""
  let payload: unknown = null
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
  } else {
    try {
      const text = await response.text()
      payload = text ? { message: text } : null
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    if (response.status === 401 && auth && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT))
    }
    const { message, code } = extractErrorMessage(payload, `Request failed (${response.status})`)
    throw new ApiError(message, response.status, code, payload)
  }

  if (payload && typeof payload === "object" && "ok" in payload) {
    const envelope = payload as { ok: boolean; data?: T; error?: unknown; message?: string; code?: string }
    if (envelope.ok === false) {
      const { message, code } = extractErrorMessage(envelope, "Request failed")
      throw new ApiError(message, response.status, code, envelope)
    }
    if ("data" in envelope && envelope.data !== undefined) {
      return envelope.data
    }
  }

  return payload as T
}

export interface AuthResponse {
  token: string
  user: PublicUser
}

export interface RegisterPayload {
  username: string
  password: string
  displayName?: string
  email?: string
}

export interface LoginPayload {
  username: string
  password: string
}

export interface CreateKeyPayload {
  name: string
  scopes?: ApiKeyScope[]
  quotaLimit?: number
  rateLimitRpm?: number
  allowedIps?: string[]
  expiresAt?: number | null
}

export interface CreateKeyResult {
  key: ApiKeyItem
  secret: string
  rawKey: string
}

export interface RevealKeyResult {
  secret: string
  rawKey: string
  key?: ApiKeyItem
}

export interface UpdateKeyPayload {
  name?: string
  status?: ApiKeyStatus
  scopes?: ApiKeyScope[]
  quotaLimit?: number
  rateLimitRpm?: number
  allowedIps?: string[]
  expiresAt?: number | null
}

export interface OverviewParams {
  range?: "15m" | "1h" | "24h" | "7d" | "30d"
  scope?: "personal" | "all"
}

export interface LogsParams {
  page?: number
  pageSize?: number
  outcome?: string
  endpoint?: string
  apiKeyId?: string
  search?: string
  scope?: "personal" | "all"
  range?: string
}

export interface AdminCreateUserPayload {
  username: string
  password: string
  displayName?: string
  email?: string
  role?: UserRole
  status?: UserStatus
  quotaLimit?: number
}

export interface AdminUpdateUserPayload {
  displayName?: string
  email?: string | null
  role?: UserRole
  status?: UserStatus
  quotaLimit?: number
  quotaUsed?: number
  password?: string
}

export const api = {
  async bootstrapStatus(): Promise<BootstrapStatus> {
    return request<BootstrapStatus>("/auth/bootstrap-status", { auth: false })
  },

  async register(payload: RegisterPayload): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/register", {
      method: "POST",
      body: payload,
      auth: false,
    })
  },

  async login(payload: LoginPayload): Promise<AuthResponse> {
    return request<AuthResponse>("/auth/login", {
      method: "POST",
      body: payload,
      auth: false,
    })
  },

  async me(): Promise<PublicUser> {
    const res = await request<PublicUser | { user: PublicUser }>("/auth/me")
    return "user" in res ? res.user : res
  },

  async updateProfile(payload: { displayName?: string; email?: string | null }): Promise<PublicUser> {
    const res = await request<PublicUser | { user: PublicUser }>("/auth/profile", {
      method: "PATCH",
      body: payload,
    })
    return "user" in res ? res.user : res
  },

  async changePassword(payload: { currentPassword: string; newPassword: string }): Promise<{ updated?: boolean }> {
    return request<{ updated?: boolean }>("/auth/change-password", {
      method: "POST",
      body: payload,
    })
  },

  async listKeys(params?: {
    scope?: "personal" | "mine" | "all"
    userId?: string
    status?: string
    search?: string
  }): Promise<ApiKeyItem[]> {
    const res = await request<ApiKeyItem[] | { keys?: ApiKeyItem[]; items?: ApiKeyItem[] }>("/keys", {
      query: params,
    })
    if (Array.isArray(res)) return res
    return res.keys ?? res.items ?? []
  },

  async createKey(payload: CreateKeyPayload): Promise<CreateKeyResult> {
    const res = await request<CreateKeyResult & { apiKey?: string; plainKey?: string; item?: ApiKeyItem }>("/keys", {
      method: "POST",
      body: payload,
    })
    const secret = res.secret || res.rawKey || res.apiKey || res.plainKey || ""
    const key = res.key || res.item
    return {
      key,
      secret,
      rawKey: secret,
    }
  },

  async revealKey(id: string): Promise<RevealKeyResult> {
    const res = await request<RevealKeyResult & { apiKey?: string; plainKey?: string; item?: ApiKeyItem }>(
      `/keys/${encodeURIComponent(id)}/reveal`,
      {
        method: "GET",
      },
    )
    const secret = res.secret || res.rawKey || res.apiKey || res.plainKey || ""
    return {
      secret,
      rawKey: secret,
      key: res.key || res.item,
    }
  },

  async updateKey(id: string, payload: UpdateKeyPayload): Promise<ApiKeyItem> {
    const res = await request<ApiKeyItem | { key: ApiKeyItem }>(`/keys/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: payload,
    })
    return "key" in res ? res.key : res
  },

  async deleteKey(id: string): Promise<{ deleted?: boolean }> {
    return request<{ deleted?: boolean }>(`/keys/${encodeURIComponent(id)}`, {
      method: "DELETE",
    })
  },

  async getOverview(params?: OverviewParams): Promise<OverviewResponse> {
    return request<OverviewResponse>("/console/overview", {
      query: params,
    })
  },

  async getLogs(params?: LogsParams): Promise<PaginatedLogsResponse> {
    return request<PaginatedLogsResponse>("/console/logs", {
      query: params,
    })
  },

  async adminListUsers(params?: { search?: string; role?: string; status?: string }): Promise<AdminUsersResponse> {
    return request<AdminUsersResponse>("/admin/users", {
      query: params,
    })
  },

  async adminCreateUser(payload: AdminCreateUserPayload): Promise<PublicUser> {
    const res = await request<PublicUser | { user: PublicUser }>("/admin/users", {
      method: "POST",
      body: payload,
    })
    return "user" in res ? res.user : res
  },

  async adminUpdateUser(id: string, payload: AdminUpdateUserPayload): Promise<PublicUser> {
    const res = await request<PublicUser | { user: PublicUser }>(`/admin/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: payload,
    })
    return "user" in res ? res.user : res
  },

  async adminDeleteUser(id: string): Promise<{ deleted?: boolean }> {
    return request<{ deleted?: boolean }>(`/admin/users/${encodeURIComponent(id)}`, {
      method: "DELETE",
    })
  },

  async adminGetSettings(): Promise<SystemSettings> {
    const res = await request<SystemSettings | { settings: SystemSettings }>("/admin/settings")
    return "settings" in res ? res.settings : res
  },

  async adminUpdateSettings(payload: Partial<SystemSettings>): Promise<SystemSettings> {
    const res = await request<SystemSettings | { settings: SystemSettings }>("/admin/settings", {
      method: "PATCH",
      body: payload,
    })
    return "settings" in res ? res.settings : res
  },
}

/* Formatters */

export function formatNumber(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "0"
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value)
}

export function formatQuota(limit: number | null | undefined, lang: "zh" | "en" = "zh"): string {
  if (limit === null || limit === undefined || limit < 0 || limit === 0) {
    if (limit !== undefined && limit !== null && limit < 0) {
      return lang === "zh" ? "无限制" : "Unlimited"
    }
  }
  if (limit === null || limit === undefined || !Number.isFinite(limit)) {
    return "0"
  }
  if (limit < 0) return lang === "zh" ? "无限制" : "Unlimited"
  if (limit >= 1_000_000) return `${(limit / 1_000_000).toFixed(limit % 1_000_000 === 0 ? 0 : 1)}M`
  if (limit >= 10_000) return `${(limit / 1_000).toFixed(limit % 1_000 === 0 ? 0 : 1)}K`
  return formatNumber(limit)
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "0ms"
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`
  const mins = Math.floor(ms / 60_000)
  const secs = Math.round((ms % 60_000) / 1000)
  return `${mins}m ${secs}s`
}

export function formatDateTime(ts: number | null | undefined, lang: "zh" | "en" = "zh"): string {
  if (!ts) return "—"
  const date = new Date(ts > 1e12 ? ts : ts * 1000)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date)
}

export function formatRelativeTime(ts: number | null | undefined, lang: "zh" | "en" = "zh"): string {
  if (!ts) return lang === "zh" ? "从未" : "Never"
  const ms = ts > 1e12 ? ts : ts * 1000
  const diff = Date.now() - ms
  const abs = Math.abs(diff)
  const future = diff < 0

  const sec = Math.floor(abs / 1000)
  const min = Math.floor(sec / 60)
  const hr = Math.floor(min / 60)
  const day = Math.floor(hr / 24)

  if (sec < 15) return lang === "zh" ? "刚刚" : "Just now"
  if (sec < 60) {
    return lang === "zh" ? `${sec} 秒${future ? "后" : "前"}` : future ? `in ${sec}s` : `${sec}s ago`
  }
  if (min < 60) {
    return lang === "zh" ? `${min} 分钟${future ? "后" : "前"}` : future ? `in ${min}m` : `${min}m ago`
  }
  if (hr < 24) {
    return lang === "zh" ? `${hr} 小时${future ? "后" : "前"}` : future ? `in ${hr}h` : `${hr}h ago`
  }
  if (day < 30) {
    return lang === "zh" ? `${day} 天${future ? "后" : "前"}` : future ? `in ${day}d` : `${day}d ago`
  }
  return formatDateTime(ts, lang)
}
