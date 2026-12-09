import type { DashboardEvent, WafDetection } from "./api"

export interface InstanceCapabilities {
  version: 1
  authentication: "bearer"
  settings: boolean
  requests: boolean
  requestEvents: boolean
  requestQuery?: boolean
  logs: boolean
  logEvents: boolean
  captures: boolean
  browserInspection: boolean
  clientRequestIds?: boolean
  requestOptions?: { binaryBodies: boolean; targetAuth: boolean }
  mcp?: { enabled: boolean }
  sessionActivity?: boolean
  sessionActivityRequestIds?: boolean
  sessionActivityPagination?: boolean
  captureMarkdown?: boolean
}

export interface SessionActivityPage {
  entries: SessionActivity[]
  total: number
  page: number
}

export interface ExecutionStage {
  kind: "tier" | "browser-acquire" | "session-cache" | "waf-detection" | "capture"
  tier?: number
  startedAt: string
  durationMs: number
  status: string
  reason?: string
}
export type FailureCause =
  | "browser"
  | "timeout"
  | "network"
  | "http"
  | "security-block"
  | "suspected-security-block"
  | "capacity"
  | "internal"
export interface SessionActivity {
  id: string
  at: string
  sessionId: string
  /** Request that produced the page this script ran against; absent on older records. */
  requestId?: string
  operation: "eval"
  durationMs: number
  success: boolean
  cause?: FailureCause
  scriptBytes: number
  scriptHash: string
}

export interface RequestDiagnostics {
  solver?: SolverDiagnostics
  requestBodyBytes?: number
  responseBytes?: number
  contentType?: string
  responseKind?: "html" | "json" | "text" | "file" | "stream" | "binary"
  challenges: string[]
  timings: { tier: number; status: string; durationMs: number; reason?: string }[]
  startedAt?: string
  sessionId?: string
  operation?: "scrape" | "read" | "extract" | "solve" | "cf_clearance"
  stages?: ExecutionStage[]
  cause?: FailureCause
  verification?: {
    check: "http-status" | "engine-outcome" | "response-content"
    status: "passed" | "failed" | "skipped"
  }[]
}

export type SolverStage =
  | "solver-run"
  | "validate-url"
  | "proxy-setup"
  | "browser-acquire"
  | "context-create"
  | "browser-identity"
  | "page-load"
  | "sdk-load"
  | "widget-solve"
  | "token-read"
  | "clearance-read"
  | "complete"

export interface SolverDiagnostics {
  version: 1
  stage: SolverStage
  reason?: string
  message?: string
  exception?: { name: string; message: string; stack?: string }
  input: {
    url: string
    sitekey?: string
    action?: string
    userAgent?: string
    cdataPresent: boolean
    cdataLength: number
    cdataSha256?: string
    timeoutMs: number
    proxy: { configured: boolean; endpoint?: string; hasCredentials: boolean }
  }
  browser?: {
    id: number
    headful: boolean
    userAgent?: string
    platform?: string
    locale?: string
    timezone?: string
    profileUserAgent?: string
  }
  sdk?: { loaded: boolean; httpStatus?: number; errorCodes: string[]; expiredCount: number; timeoutCount: number }
  proxyConnections?: {
    hostname: string
    address?: string
    port: number
    durationMs: number
    status: "success" | "error"
    reason?: "proxy-authentication-failed" | "proxy-connection-failed"
    message?: string
  }[]
  widget?: { rendered: boolean; frameCount: number | null; tokenLength: number | null; clicks: number }
  clearance?: {
    httpStatus?: number
    cookieIssued: boolean
    userAgent?: string
    attempts: { tier: number; status: string; durationMs: number; reason?: string }[]
  }
  network: {
    resource: "sdk" | "challenge"
    origin: string
    statusCode?: number
    userAgent?: string
    error?: string
    cfRay?: string
    proxyError?: "proxy-authentication-failed" | "proxy-connection-failed"
    elapsedMs?: number
  }[]
  console: { level: string; message: string; stack?: string; elapsedMs?: number }[]
  stages: { stage: SolverStage; durationMs: number; status: "success" | "error" }[]
}

export interface RequestHistoryEntry extends DashboardEvent {
  diagnostics?: RequestDiagnostics
  waf?: WafDetection
  id: string
  method: string | null
  tierStatus: string | null
}

export interface ActiveRequest {
  id: string
  startedAt: string
  domain: string
  source: string
  method: string
}

export type RequestLifecycle =
  | { type: "started"; request: ActiveRequest }
  | { type: "completed" | "failed"; request: RequestHistoryEntry; persisted: boolean }

export interface RequestHistoryQuery {
  page?: number
  search?: string
  source?: "native" | "flaresolverr" | "mcp" | "proxy" | "solver"
  result?: "success" | "failed"
  tier?: number
  sort?: "newest" | "oldest" | "slowest" | "fastest"
}

export interface RequestHistoryResponse {
  total?: number
  page?: number
  entries: RequestHistoryEntry[]
  nextCursor: string | null
  cursor: string
  active: ActiveRequest[]
  activeTruncated: boolean
}

export interface ApplicationLog {
  at: string
  level: "error" | "warn" | "info" | "debug"
  scope: string
  message: string
}

export interface JournalEntry<T> {
  id: string
  data: T
}

export interface LogSnapshot {
  entries: JournalEntry<ApplicationLog>[]
  cursor: string
  coverage: "structured-application-logs-since-start"
}

export interface InstanceSetting {
  name: string
  group: string
  description: string
  kind: "boolean" | "integer" | "enum" | "string" | "json" | "ip"
  value: string | null
  source: "default" | "environment" | "normalized" | "runtime"
  secret: boolean
  configured?: boolean
}

export interface InstanceSettings {
  readOnly: true
  settings: InstanceSetting[]
}
