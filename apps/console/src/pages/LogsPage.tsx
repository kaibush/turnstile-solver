import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Filter,
  Globe,
  Key,
  Layers,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  User,
  X,
  XCircle,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { CopyButton } from "../components/ui/CopyButton"
import { Drawer } from "../components/ui/Drawer"
import { useToast } from "../components/ui/Toast"
import { ApiError, api, formatDateTime, formatDuration, formatNumber, formatRelativeTime } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem, UsageLogItem, UsageOutcome } from "../types/api"

type OutcomeFilter = "all" | UsageOutcome
type RangeFilter = "1h" | "24h" | "7d" | "30d" | "all"
type PayloadTab = "response" | "request"
type PillTone = "emerald" | "blue" | "violet" | "rose" | "amber" | "neutral"

const OUTCOME_META: Record<UsageOutcome, { zh: string; en: string; tone: PillTone }> = {
  success: { zh: "成功", en: "Success", tone: "emerald" },
  error: { zh: "失败", en: "Error", tone: "rose" },
  auth_denied: { zh: "鉴权拦截", en: "Auth Denied", tone: "rose" },
  rate_limited: { zh: "触发限流", en: "Rate Limited", tone: "amber" },
  quota_exceeded: { zh: "额度不足", en: "Quota Exceeded", tone: "amber" },
}

const PILL_TONE_CLASSES: Record<PillTone, { badge: string; dot: string }> = {
  emerald: {
    badge:
      "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  blue: {
    badge: "border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300",
    dot: "bg-blue-500",
  },
  violet: {
    badge:
      "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-300",
    dot: "bg-violet-500",
  },
  amber: {
    badge:
      "border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  rose: {
    badge: "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  neutral: {
    badge:
      "border-slate-200/80 bg-[#F8F9FB] text-[#52525B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA]",
    dot: "bg-slate-400 dark:bg-slate-500",
  },
}

const RANGE_OPTIONS: Array<{ id: RangeFilter; zh: string; en: string }> = [
  { id: "1h", zh: "1 小时", en: "1h" },
  { id: "24h", zh: "24 小时", en: "24h" },
  { id: "7d", zh: "7 天", en: "7d" },
  { id: "30d", zh: "30 天", en: "30d" },
  { id: "all", zh: "全部", en: "All" },
]

const ENDPOINT_OPTIONS: Array<{ value: string; zh: string; en: string }> = [
  { value: "", zh: "全部接口", en: "All Endpoints" },
  { value: "POST /solve", zh: "POST /solve", en: "POST /solve" },
  { value: "POST /createTask", zh: "POST /createTask", en: "POST /createTask" },
  { value: "POST /getTaskResult", zh: "POST /getTaskResult", en: "POST /getTaskResult" },
  { value: "GET /turnstile", zh: "GET /turnstile", en: "GET /turnstile" },
  { value: "POST /turnstile", zh: "POST /turnstile", en: "POST /turnstile" },
  { value: "GET /result", zh: "GET /result", en: "GET /result" },
  { value: "POST /cf_clearance", zh: "POST /cf_clearance", en: "POST /cf_clearance" },
  { value: "GET /cf_clearance", zh: "GET /cf_clearance", en: "GET /cf_clearance" },
  { value: "POST /scrape", zh: "POST /scrape", en: "POST /scrape" },
  { value: "POST /read", zh: "POST /read", en: "POST /read" },
  { value: "POST /extract", zh: "POST /extract", en: "POST /extract" },
  { value: "POST /v1", zh: "POST /v1", en: "POST /v1" },
  { value: "/sessions", zh: "浏览器会话 /sessions", en: "Sessions /sessions" },
]

interface ParsedPayload {
  hasContent: boolean
  isJson: boolean
  parsed: unknown
  prettyText: string
  rawText: string
}

interface ResponsePreview {
  tone: PillTone
  zh: string
  en: string
  detail?: string
  title?: string
}

function parseBodyPayload(raw: string | null | undefined): ParsedPayload {
  if (!raw?.trim()) {
    return { hasContent: false, isJson: false, parsed: null, prettyText: "", rawText: "" }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return {
      hasContent: true,
      isJson: true,
      parsed,
      prettyText: JSON.stringify(parsed, null, 2),
      rawText: raw,
    }
  } catch {
    return {
      hasContent: true,
      isJson: false,
      parsed: null,
      prettyText: raw,
      rawText: raw,
    }
  }
}

function extractSolvedArtifacts(parsed: unknown): { token: string | null; cfClearance: string | null } {
  if (!parsed || typeof parsed !== "object") {
    return { token: null, cfClearance: null }
  }
  const rec = parsed as Record<string, unknown>
  const solution =
    rec.solution && typeof rec.solution === "object" ? (rec.solution as Record<string, unknown>) : undefined

  const tokenCandidate =
    (typeof rec.token === "string" && rec.token.trim()) ||
    (solution && typeof solution.token === "string" && solution.token.trim()) ||
    null

  let cfClearance: string | null = null
  const cfCandidate = solution?.cf_clearance ?? rec.cf_clearance
  if (typeof cfCandidate === "string" && cfCandidate.trim()) {
    cfClearance = cfCandidate.trim()
  } else if (cfCandidate && typeof cfCandidate === "object") {
    const val = (cfCandidate as Record<string, unknown>).value
    if (typeof val === "string" && val.trim()) {
      cfClearance = val.trim()
    }
  }

  if (!cfClearance) {
    const cookies = solution?.cookies ?? rec.cookies
    if (Array.isArray(cookies)) {
      const cfCookie = cookies.find(
        (c): c is Record<string, unknown> =>
          Boolean(c) && typeof c === "object" && (c as Record<string, unknown>).name === "cf_clearance",
      )
      if (cfCookie && typeof cfCookie.value === "string" && cfCookie.value.trim()) {
        cfClearance = cfCookie.value.trim()
      }
    }
  }

  return { token: tokenCandidate, cfClearance }
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, maxLen)}…`
}

function getResponsePreview(log: UsageLogItem): ResponsePreview | null {
  const payload = parseBodyPayload(log.responseBody)

  if (payload.isJson && payload.parsed && typeof payload.parsed === "object" && !Array.isArray(payload.parsed)) {
    const rec = payload.parsed as Record<string, unknown>
    const { token, cfClearance } = extractSolvedArtifacts(rec)

    if (token) {
      return {
        tone: "emerald",
        zh: "已出码 token",
        en: "Token ready",
        detail: `${token.length}c`,
        title: truncateText(token, 72),
      }
    }

    if (cfClearance) {
      return {
        tone: "emerald",
        zh: "cf_clearance",
        en: "cf_clearance",
        detail: `${cfClearance.length}c`,
        title: truncateText(cfClearance, 72),
      }
    }

    if (rec.status === "processing") {
      return {
        tone: "blue",
        zh: "求解中",
        en: "Processing",
        title: typeof rec.taskId === "string" ? `taskId: ${rec.taskId}` : "status: processing",
      }
    }

    if (typeof rec.taskId === "string" && rec.taskId.trim()) {
      const shortId = truncateText(rec.taskId.trim(), 10)
      return {
        tone: "violet",
        zh: `taskId: ${shortId}`,
        en: `taskId: ${shortId}`,
        title: rec.taskId.trim(),
      }
    }

    const sessionId =
      (typeof rec.sessionId === "string" && rec.sessionId.trim()) ||
      (log.endpoint.includes("/sessions") && typeof rec.id === "string" && rec.id.trim()) ||
      null
    if (sessionId) {
      const shortId = truncateText(sessionId, 10)
      return {
        tone: "violet",
        zh: `session: ${shortId}`,
        en: `session: ${shortId}`,
        title: sessionId,
      }
    }

    if (typeof rec.errorCode === "string" && rec.errorCode.trim()) {
      const code = rec.errorCode.trim()
      return {
        tone: "rose",
        zh: truncateText(code, 22),
        en: truncateText(code, 22),
        title: typeof rec.errorDescription === "string" ? `${code}: ${rec.errorDescription}` : code,
      }
    }

    if (typeof rec.error === "string" && rec.error.trim()) {
      const err = rec.error.trim()
      return {
        tone: "rose",
        zh: truncateText(err, 22),
        en: truncateText(err, 22),
        title: err,
      }
    }

    if (rec.error && typeof rec.error === "object") {
      const errObj = rec.error as Record<string, unknown>
      const errLabel =
        (typeof errObj.code === "string" && errObj.code.trim()) ||
        (typeof errObj.message === "string" && errObj.message.trim()) ||
        "Error"
      return {
        tone: "rose",
        zh: truncateText(errLabel, 22),
        en: truncateText(errLabel, 22),
        title: typeof errObj.message === "string" ? errObj.message : errLabel,
      }
    }

    const dataObj = rec.data && typeof rec.data === "object" ? (rec.data as Record<string, unknown>) : undefined
    const solutionObj =
      rec.solution && typeof rec.solution === "object" ? (rec.solution as Record<string, unknown>) : undefined
    const textContent =
      (typeof rec.markdown === "string" && rec.markdown) ||
      (typeof rec.content === "string" && rec.content) ||
      (typeof rec.html === "string" && rec.html) ||
      (dataObj && typeof dataObj.markdown === "string" && dataObj.markdown) ||
      (dataObj && typeof dataObj.content === "string" && dataObj.content) ||
      (dataObj && typeof dataObj.html === "string" && dataObj.html) ||
      (solutionObj && typeof solutionObj.response === "string" && solutionObj.response) ||
      null
    if (textContent) {
      return {
        tone: "emerald",
        zh: `内容 ${formatNumber(textContent.length)} 字符`,
        en: `${formatNumber(textContent.length)} chars`,
        title: truncateText(textContent.replace(/\s+/g, " ").trim(), 120),
      }
    }

    if (rec.status === "ready" || rec.status === "ok" || rec.ok === true) {
      const label = typeof rec.status === "string" ? rec.status : "ok"
      return {
        tone: "emerald",
        zh: label,
        en: label,
        title: truncateText(payload.rawText, 120),
      }
    }

    const compact = payload.rawText.replace(/\s+/g, " ").trim()
    return {
      tone: "neutral",
      zh: truncateText(compact, 24),
      en: truncateText(compact, 24),
      title: truncateText(compact, 140),
    }
  }

  if (log.errorCode) {
    return {
      tone: "rose",
      zh: truncateText(log.errorCode, 22),
      en: truncateText(log.errorCode, 22),
      title: log.errorMessage ? `${log.errorCode}: ${log.errorMessage}` : log.errorCode,
    }
  }

  if (payload.hasContent) {
    const compact = payload.rawText.replace(/\s+/g, " ").trim()
    return {
      tone: "neutral",
      zh: truncateText(compact, 24),
      en: truncateText(compact, 24),
      title: truncateText(compact, 140),
    }
  }

  return null
}

function JsonPayloadCodeBlock({
  payload,
  emptyMessage,
  copyJsonLabel,
  copyRawLabel,
}: {
  payload: ParsedPayload
  emptyMessage: string
  copyJsonLabel: string
  copyRawLabel: string
}) {
  const lines = useMemo(
    () => (payload.hasContent ? payload.prettyText.split("\n").map((text, n) => ({ id: `ln-${n}`, text })) : []),
    [payload.hasContent, payload.prettyText],
  )

  if (!payload.hasContent) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/90 bg-[#F8F9FB] px-4 py-8 text-center dark:border-white/[0.10] dark:bg-[#14171F]">
        <FileText className="h-5 w-5 text-[#A1A1AA] dark:text-[#71717A]" />
        <p className="mt-2 text-xs text-[#71717A] dark:text-[#A1A1AA]">{emptyMessage}</p>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#161922] text-slate-100">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-[#1B1F2B] px-3.5 py-2 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5 font-mono">
          <Layers className="h-3.5 w-3.5 text-sky-400" />
          {payload.isJson ? "application/json" : "text/plain"}
          <span className="text-slate-500">· {formatNumber(payload.rawText.length)} chars</span>
        </span>
        <CopyButton
          text={payload.prettyText}
          label={payload.isJson ? copyJsonLabel : copyRawLabel}
          size="sm"
          className="!border-slate-700/80 !bg-slate-800/80 !text-slate-200 hover:!border-slate-600 hover:!bg-slate-700 hover:!text-white"
        />
      </div>
      {payload.isJson ? (
        <pre className="max-h-[380px] overflow-auto p-3.5 font-mono text-[11.5px] leading-relaxed text-slate-100">
          <code>
            {lines.map(({ id, text: line }) => {
              const kvMatch = line.match(/^(\s*)"([^"]+)":\s*(.*)$/)
              if (kvMatch) {
                const [, indent, key, rest] = kvMatch
                const isString = rest.startsWith('"')
                const isNumber = /^-?\d/.test(rest)
                const isBoolOrNull = /^(true|false|null)/.test(rest)
                const isErrorKey = /error/i.test(key) && !/^(0|null|false|"")\s*,?$/.test(rest)
                const keyClass = isErrorKey ? "font-medium text-rose-300" : "font-medium text-sky-300"
                const valClass = isErrorKey
                  ? "text-rose-300"
                  : isString
                    ? "text-emerald-300"
                    : isNumber || isBoolOrNull
                      ? "text-amber-300"
                      : "text-slate-400"
                return (
                  <div key={id}>
                    <span>{indent}</span>
                    <span className={keyClass}>"{key}"</span>
                    <span className="text-slate-400">: </span>
                    <span className={valClass}>{rest}</span>
                  </div>
                )
              }

              const strItemMatch = line.match(/^(\s*)(".*")(,?)$/)
              if (strItemMatch) {
                const [, indent, strVal, comma] = strItemMatch
                return (
                  <div key={id}>
                    <span>{indent}</span>
                    <span className="text-emerald-300">{strVal}</span>
                    {comma && <span className="text-slate-400">{comma}</span>}
                  </div>
                )
              }

              const primItemMatch = line.match(/^(\s*)(-?\d+(?:\.\d+)?|true|false|null)(,?)$/)
              if (primItemMatch) {
                const [, indent, primVal, comma] = primItemMatch
                return (
                  <div key={id}>
                    <span>{indent}</span>
                    <span className="text-amber-300">{primVal}</span>
                    {comma && <span className="text-slate-400">{comma}</span>}
                  </div>
                )
              }

              return (
                <div key={id} className="text-slate-400">
                  {line}
                </div>
              )
            })}
          </code>
        </pre>
      ) : (
        <pre className="max-h-[380px] overflow-auto whitespace-pre-wrap break-all p-3.5 font-mono text-[11.5px] leading-relaxed text-slate-200">
          <code>{payload.prettyText}</code>
        </pre>
      )}
    </div>
  )
}

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

export function LogsPage() {
  const { user } = useAuth()
  const { lang, t } = useI18n()
  const { toast } = useToast()
  const isAdmin = user?.role === "admin"

  const [scope, setScope] = useState<"personal" | "all">(isAdmin ? "all" : "personal")
  const [items, setItems] = useState<UsageLogItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [autoRefresh, setAutoRefresh] = useState(false)

  // Filters
  const [searchInput, setSearchInput] = useState("")
  const [search, setSearch] = useState("")
  const [outcome, setOutcome] = useState<OutcomeFilter>("all")
  const [endpointFilter, setEndpointFilter] = useState<string>("")
  const [range, setRange] = useState<RangeFilter>("24h")
  const [apiKeyId, setApiKeyId] = useState<string>("")
  const [keys, setKeys] = useState<ApiKeyItem[]>([])

  // Slide-over Drawer
  const [selectedLog, setSelectedLog] = useState<UsageLogItem | null>(null)
  const [payloadTab, setPayloadTab] = useState<PayloadTab>("response")

  const selectedResponsePayload = useMemo(
    () => parseBodyPayload(selectedLog?.responseBody),
    [selectedLog?.responseBody],
  )
  const selectedRequestPayload = useMemo(() => parseBodyPayload(selectedLog?.requestBody), [selectedLog?.requestBody])
  const selectedArtifacts = useMemo(
    () => extractSolvedArtifacts(selectedResponsePayload.parsed),
    [selectedResponsePayload.parsed],
  )

  const openLogDetail = useCallback((log: UsageLogItem) => {
    setSelectedLog(log)
    setPayloadTab("response")
  }, [])

  // Debounce search input
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 280)
    return () => window.clearTimeout(id)
  }, [searchInput])

  // Load keys for filter dropdown
  useEffect(() => {
    let active = true
    api
      .listKeys({ scope: isAdmin ? scope : "personal" })
      .then((list) => {
        if (active) setKeys(list)
      })
      .catch(() => {
        // ignore
      })
    return () => {
      active = false
    }
  }, [isAdmin, scope])

  const fetchLogs = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const res = await api.getLogs({
          page,
          pageSize,
          outcome: outcome === "all" ? undefined : outcome,
          endpoint: endpointFilter || undefined,
          range: range === "all" ? undefined : range,
          apiKeyId: apiKeyId || undefined,
          search: search || undefined,
          scope: isAdmin ? scope : "personal",
        })
        setItems(res.items ?? [])
        setTotal(res.total ?? 0)
      } catch (err) {
        if (!silent) {
          toast.error(t("加载日志失败", "Failed to load logs"), err instanceof ApiError ? err.message : undefined)
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [page, pageSize, outcome, endpointFilter, range, apiKeyId, search, isAdmin, scope, t, toast],
  )

  useEffect(() => {
    void fetchLogs()
  }, [fetchLogs])

  // Auto-refresh every 10s
  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      void fetchLogs(true)
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, fetchLogs])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const handleExportCsv = () => {
    if (items.length === 0) {
      toast.info(t("当前筛选下暂无可导出的日志", "No logs to export"))
      return
    }
    const headers = [
      "ID",
      "Request ID",
      "Time",
      "Outcome",
      "Status",
      "Endpoint",
      "Target Domain",
      "API Key Name",
      "API Key Prefix",
      "Username",
      "Duration (ms)",
      "Quota Cost",
      "Client IP",
      "Error Code",
      "Error Message",
      "Response Preview",
      "Response Body",
    ]
    const rows = items.map((row) => {
      const preview = getResponsePreview(row)
      const previewText = preview ? (lang === "zh" ? preview.zh : preview.en) : ""
      const bodySnippet = row.responseBody ? truncateText(row.responseBody, 1000) : ""
      return [
        row.id,
        row.requestId,
        formatDateTime(row.createdAt, lang),
        row.outcome,
        row.statusCode,
        row.endpoint,
        row.targetDomain ?? "",
        row.apiKeyName ?? "",
        row.apiKeyPrefix ?? "",
        row.username ?? "",
        row.durationMs,
        row.quotaCost,
        row.clientIp ?? "",
        row.errorCode ?? "",
        row.errorMessage ?? "",
        previewText,
        bodySnippet,
      ]
        .map(csvEscape)
        .join(",")
    })
    const csvContent = `\uFEFF${[headers.join(","), ...rows].join("\n")}`
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `trawl-usage-logs-p${page}-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success(t(`已导出 ${items.length} 条日志`, `Exported ${items.length} log entries`))
  }

  const outcomePills: Array<{ id: OutcomeFilter; zh: string; en: string }> = [
    { id: "all", zh: "全部", en: "All" },
    { id: "success", zh: "成功", en: "Success" },
    { id: "error", zh: "失败", en: "Error" },
    { id: "auth_denied", zh: "鉴权拦截", en: "Auth Denied" },
    { id: "rate_limited", zh: "触发限流", en: "Rate Limited" },
    { id: "quota_exceeded", zh: "额度不足", en: "Quota Exceeded" },
  ]

  const hasActiveFilters = Boolean(search || outcome !== "all" || endpointFilter || apiKeyId || range !== "24h")

  const statusPillTone = useCallback((code: number): PillTone => {
    if (code >= 200 && code < 300) return "emerald"
    if (code === 429 || code === 402) return "amber"
    if (code >= 400) return "rose"
    return "neutral"
  }, [])

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
              {t("调用与审计日志", "Usage & Audit Logs")}
            </h1>
            <span className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-0.5 font-mono text-xs font-medium text-blue-700 tabular-nums dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300">
              {formatNumber(total)} {t("条", "rows")}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">
            {t(
              "完整记录每一次 API 解码请求、鉴权拦截、限流触发与响应耗时，点击任意行查看完整审计详情。",
              "Inspect every gateway call, auth block, rate-limit hit, and latency trace. Click any row for full audit details.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
              <button
                type="button"
                onClick={() => {
                  setScope("personal")
                  setApiKeyId("")
                  setPage(1)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  scope === "personal"
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t("我的日志", "Mine")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("all")
                  setApiKeyId("")
                  setPage(1)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  scope === "all"
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t("全站日志", "All Users")}
              </button>
            </div>
          )}

          {/* Auto-refresh toggle */}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              autoRefresh
                ? "border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "border-slate-200/90 bg-white text-[#52525B] hover:bg-[#F8F9FB] hover:text-[#18181B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? "animate-pulse bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"
              }`}
            />
            {t("自动刷新 (10s)", "Live (10s)")}
          </button>

          <button
            type="button"
            onClick={() => void fetchLogs(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#52525B] transition hover:bg-[#F8F9FB] hover:text-[#18181B] disabled:opacity-60 dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {t("刷新", "Refresh")}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-3.5 py-2 text-xs font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
          >
            <Download className="h-3.5 w-3.5" />
            {t("导出 CSV", "Export CSV")}
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-white/[0.08] dark:bg-[#1A1D25]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t(
                "搜索目标域名、Request ID、密钥名称、用户名或错误码...",
                "Search domain, Request ID, key name, username, or error code...",
              )}
              className="w-full rounded-xl border border-slate-200/90 bg-[#F8F9FB] py-2 pl-9 pr-8 text-xs text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.09] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#1A1D25] dark:focus:ring-blue-500/20"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Endpoint & API Key Filters + Time Range */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={endpointFilter}
              onChange={(e) => {
                setEndpointFilter(e.target.value)
                setPage(1)
              }}
              aria-label={t("筛选接口", "Filter endpoint")}
              className="rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            >
              {ENDPOINT_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {t(opt.zh, opt.en)}
                </option>
              ))}
            </select>

            <select
              value={apiKeyId}
              onChange={(e) => {
                setApiKeyId(e.target.value)
                setPage(1)
              }}
              aria-label={t("筛选 API 密钥", "Filter API key")}
              className="rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            >
              <option value="">{t("全部 API 密钥", "All API Keys")}</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.keyPrefix}...)
                </option>
              ))}
            </select>

            {/* Time Range Pills */}
            <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRange(opt.id)
                    setPage(1)
                  }}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    range === opt.id
                      ? "bg-white text-blue-600 shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-blue-400"
                      : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                  }`}
                >
                  {t(opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Outcome Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#71717A]">
              <Filter className="h-3 w-3" />
              {t("状态筛选", "Outcome")}:
            </span>
            {outcomePills.map((pill) => {
              const dotClass = pill.id === "all" ? null : PILL_TONE_CLASSES[OUTCOME_META[pill.id].tone].dot
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setOutcome(pill.id)
                    setPage(1)
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    outcome === pill.id
                      ? "bg-[#22252D] text-white shadow-xs dark:bg-[#F4F4F5] dark:text-[#18181B]"
                      : "bg-[#F1F2F6] text-[#52525B] hover:bg-slate-200/80 hover:text-[#18181B] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
                  }`}
                >
                  {dotClass && <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />}
                  {t(pill.zh, pill.en)}
                </button>
              )
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("")
                setSearch("")
                setOutcome("all")
                setEndpointFilter("")
                setRange("24h")
                setApiKeyId("")
                setPage(1)
              }}
              className="text-xs font-medium text-blue-600 underline underline-offset-4 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
            >
              {t("重置筛选", "Reset filters")}
            </button>
          )}
        </div>
      </div>

      {/* High-Density Logs Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D25]">
        {loading ? (
          <div className="divide-y divide-slate-200/75 p-4 dark:divide-white/[0.07]">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-3">
                <div className="h-4 w-32 animate-pulse rounded bg-slate-200/75 dark:bg-[#222631]" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-4 w-24 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-4 w-40 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-4 w-16 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-400">
              <FileText className="h-5 w-5" />
            </div>
            <h3 className="mt-3.5 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("暂无调用日志记录", "No usage logs found")}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#52525B] dark:text-[#A1A1AA]">
              {t(
                "当前时间范围与筛选条件下没有匹配的调用记录。您可以前往「解码实验室」发起一次实时测试。",
                "No logs matched your current time range and filters. Try running a request in the Solver Playground.",
              )}
            </p>
            <a
              href="#/playground"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-3.5 py-2 text-xs font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              <Zap className="h-3.5 w-3.5" />
              {t("前往在线实验室", "Open Playground")}
            </a>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-[#F8F9FB] text-[11px] font-semibold uppercase tracking-wider text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]">
                <tr>
                  <th className="px-4 py-3">{t("时间", "Time")}</th>
                  <th className="px-3 py-3">{t("结果", "Outcome")}</th>
                  <th className="px-3 py-3">{t("接口", "Endpoint")}</th>
                  <th className="px-3 py-3">{t("响应摘要", "Response")}</th>
                  <th className="px-3 py-3">{t("目标域名", "Target Domain")}</th>
                  <th className="px-3 py-3">{t("API 密钥 / 用户", "API Key / User")}</th>
                  <th className="px-3 py-3">HTTP</th>
                  <th className="px-3 py-3 text-right">{t("耗时", "Latency")}</th>
                  <th className="px-3 py-3 text-right">{t("消耗", "Cost")}</th>
                  <th className="px-4 py-3 text-right">{t("客户端 IP", "Client IP")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.07]">
                {items.map((log) => {
                  const meta = OUTCOME_META[log.outcome] ?? {
                    zh: log.outcome,
                    en: log.outcome,
                    tone: "neutral" as const,
                  }
                  const toneStyle = PILL_TONE_CLASSES[meta.tone]
                  const statusToneStyle = PILL_TONE_CLASSES[statusPillTone(log.statusCode)]
                  const responsePreview = getResponsePreview(log)
                  const previewToneStyle = responsePreview ? PILL_TONE_CLASSES[responsePreview.tone] : null
                  return (
                    <tr
                      key={log.id}
                      onClick={() => openLogDetail(log)}
                      className="cursor-pointer transition hover:bg-[#F8F9FB] dark:hover:bg-white/[0.025]"
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-mono text-[11.5px] text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                          {formatDateTime(log.createdAt, lang).slice(5)}
                        </div>
                        <div className="text-[10.5px] text-[#71717A]">{formatRelativeTime(log.createdAt, lang)}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${toneStyle.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${toneStyle.dot}`} />
                          {t(meta.zh, meta.en)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <code className="rounded-md border border-blue-200/70 bg-blue-50/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-700 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-300">
                          {log.endpoint}
                        </code>
                      </td>
                      <td className="max-w-[210px] px-3 py-3">
                        {responsePreview && previewToneStyle ? (
                          <span
                            title={responsePreview.title}
                            className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${previewToneStyle.badge}`}
                          >
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${previewToneStyle.dot}`} />
                            <span className="truncate">{t(responsePreview.zh, responsePreview.en)}</span>
                            {responsePreview.detail && (
                              <span className="shrink-0 opacity-70">· {responsePreview.detail}</span>
                            )}
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-[#A1A1AA] dark:text-[#52525B]">—</span>
                        )}
                      </td>
                      <td className="max-w-[180px] px-3 py-3">
                        <div
                          className="truncate font-mono text-[11.5px] text-[#52525B] dark:text-[#A1A1AA]"
                          title={log.targetDomain ?? "—"}
                        >
                          {log.targetDomain || "—"}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col">
                          <span className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                            {log.apiKeyName || <span className="italic text-[#71717A]">{t("无密钥", "No key")}</span>}
                          </span>
                          <span className="font-mono text-[10.5px] text-[#71717A]">
                            {log.apiKeyPrefix ? `${log.apiKeyPrefix}...` : ""}
                            {isAdmin && log.username ? ` · @${log.username}` : ""}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${statusToneStyle.badge}`}
                        >
                          {log.statusCode}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                        {formatDuration(log.durationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-[#52525B] tabular-nums dark:text-[#A1A1AA]">
                        {log.quotaCost > 0 ? `-${log.quotaCost}` : "0"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[11px] text-[#71717A]">
                        {log.clientIp || "—"}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="flex flex-col gap-3 border-t border-slate-200/80 bg-[#F8F9FB] px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-white/[0.08] dark:bg-[#14171F]">
          <div className="flex items-center gap-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">
            <span>{t(`共 ${formatNumber(total)} 条记录`, `Total ${formatNumber(total)} entries`)}</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="rounded-lg border border-slate-200/90 bg-white px-2 py-1 text-xs text-[#18181B] outline-none focus:border-blue-500/60 dark:border-white/[0.10] dark:bg-[#1A1D25] dark:text-[#F4F4F5]"
            >
              <option value={20}>20 / {t("页", "page")}</option>
              <option value={50}>50 / {t("页", "page")}</option>
              <option value={100}>100 / {t("页", "page")}</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] transition hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.10] dark:bg-[#222631] dark:text-[#F4F4F5] dark:hover:bg-[#2A2F3D]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {t("上一页", "Prev")}
            </button>
            <span className="px-2 font-mono text-xs text-[#52525B] tabular-nums dark:text-[#A1A1AA]">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] transition hover:bg-[#F1F2F6] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.10] dark:bg-[#222631] dark:text-[#F4F4F5] dark:hover:bg-[#2A2F3D]"
            >
              {t("下一页", "Next")}
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Audit Detail Slide-over Drawer */}
      <Drawer
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={t("调用审计详情", "Request Audit Detail")}
        subtitle={selectedLog ? `Log #${selectedLog.id} · ${selectedLog.endpoint}` : undefined}
        footer={
          <div className="flex items-center justify-between">
            {selectedLog && (
              <CopyButton text={selectedLog.requestId} label={t("复制 Request ID", "Copy Request ID")} size="sm" />
            )}
            <button
              type="button"
              onClick={() => setSelectedLog(null)}
              className="rounded-xl bg-[#22252D] px-4 py-2 text-xs font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {t("关闭", "Close")}
            </button>
          </div>
        }
      >
        {selectedLog && (
          <div className="space-y-5">
            {/* Hero Status Banner */}
            <div className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-[#F8F9FB] p-4 dark:border-white/[0.08] dark:bg-[#14171F]">
              <div className="flex items-center gap-3">
                {selectedLog.outcome === "success" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-white shadow-xs">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                ) : selectedLog.outcome === "auth_denied" || selectedLog.outcome === "error" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-200/80 bg-rose-50 text-rose-600 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-400">
                    {selectedLog.outcome === "auth_denied" ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : (
                      <XCircle className="h-5 w-5" />
                    )}
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200/80 bg-amber-50 text-amber-600 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-400">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                )}
                <div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const meta = OUTCOME_META[selectedLog.outcome] ?? {
                        zh: selectedLog.outcome,
                        en: selectedLog.outcome,
                        tone: "neutral" as const,
                      }
                      const toneStyle = PILL_TONE_CLASSES[meta.tone]
                      const statusStyle = PILL_TONE_CLASSES[statusPillTone(selectedLog.statusCode)]
                      return (
                        <>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${toneStyle.badge}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${toneStyle.dot}`} />
                            {t(meta.zh, meta.en)}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${statusStyle.badge}`}
                          >
                            HTTP {selectedLog.statusCode}
                          </span>
                        </>
                      )
                    })()}
                  </div>
                  <div className="mt-1 font-mono text-xs text-[#71717A]">
                    {formatDateTime(selectedLog.createdAt, lang)}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-lg font-semibold text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                  {formatDuration(selectedLog.durationMs)}
                </div>
                <div className="text-[11px] text-[#71717A]">{t("总耗时", "Latency")}</div>
              </div>
            </div>

            {/* Highlight Solved Turnstile Token Card */}
            {selectedArtifacts.token && (
              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/80 p-4 dark:border-emerald-500/25 dark:bg-emerald-500/12">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    {t("已解出 Turnstile Token", "Solved Turnstile Token")}
                    <span className="rounded-full border border-emerald-200/80 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-[#14171F] dark:text-emerald-300">
                      {formatNumber(selectedArtifacts.token.length)} chars
                    </span>
                  </span>
                  <CopyButton
                    text={selectedArtifacts.token}
                    label={t("复制 Token", "Copy Token")}
                    size="sm"
                    toastMessage={t("已复制 Turnstile Token", "Turnstile Token copied")}
                  />
                </div>
                <div className="max-h-24 overflow-y-auto break-all rounded-lg border border-emerald-200/80 bg-white px-3 py-2 font-mono text-[11px] leading-relaxed text-[#18181B] dark:border-emerald-500/25 dark:bg-[#14171F] dark:text-emerald-200">
                  {selectedArtifacts.token}
                </div>
              </div>
            )}

            {/* Highlight cf_clearance Cookie Card */}
            {selectedArtifacts.cfClearance && (
              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/80 p-4 dark:border-emerald-500/25 dark:bg-emerald-500/12">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    cf_clearance Cookie
                    <span className="rounded-full border border-emerald-200/80 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-[#14171F] dark:text-emerald-300">
                      {formatNumber(selectedArtifacts.cfClearance.length)} chars
                    </span>
                  </span>
                  <CopyButton
                    text={selectedArtifacts.cfClearance}
                    label={t("复制 Cookie", "Copy Cookie")}
                    size="sm"
                    toastMessage={t("已复制 cf_clearance Cookie", "cf_clearance Cookie copied")}
                  />
                </div>
                <div className="max-h-24 overflow-y-auto break-all rounded-lg border border-emerald-200/80 bg-white px-3 py-2 font-mono text-[11px] leading-relaxed text-[#18181B] dark:border-emerald-500/25 dark:bg-[#14171F] dark:text-emerald-200">
                  {selectedArtifacts.cfClearance}
                </div>
              </div>
            )}

            {/* Error Card if present */}
            {(selectedLog.errorCode || selectedLog.errorMessage) && (
              <div className="rounded-2xl border border-rose-200/80 bg-rose-50/80 p-4 dark:border-rose-500/25 dark:bg-rose-500/12">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="h-4 w-4" />
                  {t("错误信息", "Error Details")}
                </div>
                {selectedLog.errorCode && (
                  <code className="mt-2 inline-block rounded-md border border-rose-200/80 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-[#1A1D25] dark:text-rose-300">
                    {selectedLog.errorCode}
                  </code>
                )}
                {selectedLog.errorMessage && (
                  <p className="mt-1.5 text-xs leading-relaxed text-rose-800/90 dark:text-rose-200/90">
                    {selectedLog.errorMessage}
                  </p>
                )}
              </div>
            )}

            {/* Request & Response Payload Inspector */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
                  <button
                    type="button"
                    onClick={() => setPayloadTab("response")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      payloadTab === "response"
                        ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                        : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                    }`}
                  >
                    <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    {t("响应内容 Response", "Response")}
                    {selectedResponsePayload.hasContent && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayloadTab("request")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      payloadTab === "request"
                        ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                        : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                    }`}
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    {t("请求参数 Request", "Request")}
                    {selectedRequestPayload.hasContent && <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />}
                  </button>
                </div>
              </div>

              {payloadTab === "response" ? (
                <JsonPayloadCodeBlock
                  payload={selectedResponsePayload}
                  emptyMessage={t("该历史记录未保存响应正文", "Response body was not saved for this historical log")}
                  copyJsonLabel={t("复制 JSON", "Copy JSON")}
                  copyRawLabel={t("复制正文", "Copy Body")}
                />
              ) : (
                <JsonPayloadCodeBlock
                  payload={selectedRequestPayload}
                  emptyMessage={t("该历史记录未保存请求参数", "Request payload was not saved for this historical log")}
                  copyJsonLabel={t("复制 JSON", "Copy JSON")}
                  copyRawLabel={t("复制参数", "Copy Body")}
                />
              )}
            </div>

            {/* Metadata Grid */}
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#71717A]">
                  <span>Request ID</span>
                  <CopyButton text={selectedLog.requestId} size="sm" />
                </div>
                <code className="block break-all font-mono text-xs text-[#18181B] dark:text-[#F4F4F5]">
                  {selectedLog.requestId}
                </code>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <Activity className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                    {t("请求接口", "Endpoint")}
                  </div>
                  <code className="mt-1 block font-mono text-xs font-semibold text-blue-700 dark:text-blue-300">
                    {selectedLog.endpoint}
                  </code>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <Zap className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                    {t("额度消耗", "Quota Cost")}
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                    {selectedLog.quotaCost}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <Key className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    {t("API 密钥", "API Key")}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {selectedLog.apiKeyName || "—"}
                  </div>
                  {selectedLog.apiKeyPrefix && (
                    <div className="font-mono text-[10px] text-[#71717A]">{selectedLog.apiKeyPrefix}...</div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <User className="h-3 w-3 text-violet-600 dark:text-violet-400" />
                    {t("归属用户", "User")}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {selectedLog.username ? `@${selectedLog.username}` : "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <Globe className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                    {t("目标域名", "Target Domain")}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-[#18181B] dark:text-[#F4F4F5]">
                    {selectedLog.targetDomain || "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <Clock className="h-3 w-3 text-[#71717A]" />
                    {t("客户端 IP", "Client IP")}
                  </div>
                  <div className="mt-1 font-mono text-xs text-[#18181B] dark:text-[#F4F4F5]">
                    {selectedLog.clientIp || "—"}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#71717A]">
                  <span>User-Agent</span>
                  {selectedLog.userAgent && <CopyButton text={selectedLog.userAgent} size="sm" />}
                </div>
                <code className="block break-all font-mono text-[11px] leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                  {selectedLog.userAgent || "—"}
                </code>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  )
}
