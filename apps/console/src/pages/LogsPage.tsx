import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Filter,
  Globe,
  Key,
  RefreshCw,
  Search,
  ShieldAlert,
  User,
  X,
  XCircle,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { CopyButton } from "../components/ui/CopyButton"
import { Drawer } from "../components/ui/Drawer"
import { useToast } from "../components/ui/Toast"
import { ApiError, api, formatDateTime, formatDuration, formatNumber, formatRelativeTime } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem, UsageLogItem, UsageOutcome } from "../types/api"

type OutcomeFilter = "all" | UsageOutcome
type RangeFilter = "1h" | "24h" | "7d" | "30d" | "all"
type PillTone = "ink" | "crimson" | "taupe" | "neutral"

const OUTCOME_META: Record<UsageOutcome, { zh: string; en: string; tone: PillTone }> = {
  success: { zh: "成功", en: "Success", tone: "ink" },
  error: { zh: "失败", en: "Error", tone: "crimson" },
  auth_denied: { zh: "鉴权拦截", en: "Auth Denied", tone: "crimson" },
  rate_limited: { zh: "触发限流", en: "Rate Limited", tone: "taupe" },
  quota_exceeded: { zh: "额度不足", en: "Quota Exceeded", tone: "taupe" },
}

const PILL_TONE_CLASSES: Record<PillTone, { badge: string; dot: string }> = {
  ink: {
    badge:
      "border-[#4D4D4A]/[0.14] bg-[#ECECE9] text-[#333330] dark:border-white/[0.12] dark:bg-[#393A3F] dark:text-[#ECEBE7]",
    dot: "bg-[#4D4D4A] dark:bg-[#D9D8D3]",
  },
  taupe: {
    badge: "border-[#D8D3C7] bg-[#F4F2EC] text-[#5B554C] dark:border-[#4A4740] dark:bg-[#32302C] dark:text-[#C7C1B5]",
    dot: "bg-[#8F877B] dark:bg-[#B2AAA0]",
  },
  crimson: {
    badge: "border-[#EBD4D4] bg-[#F9EFEF] text-[#A65050] dark:border-[#5D4144] dark:bg-[#3D2E30] dark:text-[#E5A0A0]",
    dot: "bg-[#A65050] dark:bg-[#E5A0A0]",
  },
  neutral: {
    badge:
      "border-[#4D4D4A]/[0.11] bg-[#F5F5F3] text-[#62625D] dark:border-white/[0.10] dark:bg-[#2B2C30] dark:text-[#B4B3AD]",
    dot: "bg-[#8B8A84] dark:bg-[#8E8D87]",
  },
}

const RANGE_OPTIONS: Array<{ id: RangeFilter; zh: string; en: string }> = [
  { id: "1h", zh: "1 小时", en: "1h" },
  { id: "24h", zh: "24 小时", en: "24h" },
  { id: "7d", zh: "7 天", en: "7d" },
  { id: "30d", zh: "30 天", en: "30d" },
  { id: "all", zh: "全部", en: "All" },
]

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
  const [range, setRange] = useState<RangeFilter>("24h")
  const [apiKeyId, setApiKeyId] = useState<string>("")
  const [keys, setKeys] = useState<ApiKeyItem[]>([])

  // Slide-over Drawer
  const [selectedLog, setSelectedLog] = useState<UsageLogItem | null>(null)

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
    [page, pageSize, outcome, range, apiKeyId, search, isAdmin, scope, t, toast],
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
    ]
    const rows = items.map((row) =>
      [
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
      ]
        .map(csvEscape)
        .join(","),
    )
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

  const hasActiveFilters = Boolean(search || outcome !== "all" || apiKeyId || range !== "24h")

  const statusPillTone = useCallback((code: number): PillTone => {
    if (code >= 200 && code < 300) return "ink"
    if (code === 429 || code === 402) return "taupe"
    if (code >= 400) return "crimson"
    return "neutral"
  }, [])

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#333330] dark:text-[#ECEBE7]">
              {t("调用与审计日志", "Usage & Audit Logs")}
            </h1>
            <span className="inline-flex items-center rounded-full border border-[#4D4D4A]/[0.12] bg-[#ECECE9] px-2.5 py-0.5 font-mono text-xs font-medium text-[#333330] tabular-nums dark:border-white/[0.12] dark:bg-[#393A3F] dark:text-[#ECEBE7]">
              {formatNumber(total)} {t("条", "rows")}
            </span>
          </div>
          <p className="mt-1 text-sm text-[#62625D] dark:text-[#B4B3AD]">
            {t(
              "完整记录每一次 API 解码请求、鉴权拦截、限流触发与响应耗时，点击任意行查看完整审计详情。",
              "Inspect every gateway call, auth block, rate-limit hit, and latency trace. Click any row for full audit details.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="inline-flex rounded-xl bg-[#4D4D4A]/[0.065] p-1 dark:bg-white/[0.07]">
              <button
                type="button"
                onClick={() => {
                  setScope("personal")
                  setApiKeyId("")
                  setPage(1)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  scope === "personal"
                    ? "bg-white text-[#333330] shadow-[0_0_0_1px_rgba(77,77,74,0.08),0_1px_4px_rgba(77,77,74,0.08)] dark:bg-[#3F4046] dark:text-[#ECEBE7]"
                    : "text-[#8B8A84] hover:text-[#333330] dark:text-[#8E8D87] dark:hover:text-[#ECEBE7]"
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
                    ? "bg-white text-[#333330] shadow-[0_0_0_1px_rgba(77,77,74,0.08),0_1px_4px_rgba(77,77,74,0.08)] dark:bg-[#3F4046] dark:text-[#ECEBE7]"
                    : "text-[#8B8A84] hover:text-[#333330] dark:text-[#8E8D87] dark:hover:text-[#ECEBE7]"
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
                ? "border-[#4D4D4A] bg-[#4D4D4A] text-white dark:border-[#D9D8D3] dark:bg-[#D9D8D3] dark:text-[#2D2D2A]"
                : "border-[#4D4D4A]/[0.12] bg-white text-[#62625D] hover:bg-[#F5F5F3] hover:text-[#333330] dark:border-white/[0.10] dark:bg-[#303135] dark:text-[#B4B3AD] dark:hover:bg-[#393A3F] dark:hover:text-[#ECEBE7]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? "animate-pulse bg-white dark:bg-[#2D2D2A]" : "bg-[#D4D4CF] dark:bg-[#5B5C63]"
              }`}
            />
            {t("自动刷新 (10s)", "Live (10s)")}
          </button>

          <button
            type="button"
            onClick={() => void fetchLogs(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#4D4D4A]/[0.12] bg-white px-3 py-2 text-xs font-medium text-[#62625D] transition hover:bg-[#F5F5F3] hover:text-[#333330] disabled:opacity-60 dark:border-white/[0.10] dark:bg-[#303135] dark:text-[#B4B3AD] dark:hover:bg-[#393A3F] dark:hover:text-[#ECEBE7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {t("刷新", "Refresh")}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D4D4A] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#3F3F3C] active:scale-[0.98] dark:bg-[#D9D8D3] dark:text-[#2D2D2A] dark:hover:bg-[#E7E6E2]"
          >
            <Download className="h-3.5 w-3.5" />
            {t("导出 CSV", "Export CSV")}
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-3 rounded-2xl border border-[#4D4D4A]/[0.11] bg-white p-4 dark:border-white/[0.10] dark:bg-[#303135]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B8A84] dark:text-[#8E8D87]" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t(
                "搜索目标域名、Request ID、密钥名称、用户名或错误码...",
                "Search domain, Request ID, key name, username, or error code...",
              )}
              className="w-full rounded-xl border border-[#4D4D4A]/[0.11] bg-[#F5F5F3] py-2 pl-9 pr-8 text-xs text-[#333330] outline-none transition placeholder:text-[#8B8A84]/75 focus:border-[#4D4D4A]/45 focus:bg-white focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.10] dark:bg-[#2B2C30] dark:text-[#ECEBE7] dark:placeholder:text-[#8E8D87]/75 dark:focus:border-white/35 dark:focus:ring-white/10"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8B8A84] hover:text-[#333330] dark:text-[#8E8D87] dark:hover:text-[#ECEBE7]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* API Key Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={apiKeyId}
              onChange={(e) => {
                setApiKeyId(e.target.value)
                setPage(1)
              }}
              className="rounded-xl border border-[#4D4D4A]/[0.13] bg-white px-3 py-2 text-xs font-medium text-[#333330] outline-none transition focus:border-[#4D4D4A]/45 focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.12] dark:bg-[#2B2C30] dark:text-[#ECEBE7] dark:focus:border-white/35 dark:focus:ring-white/10"
            >
              <option value="">{t("全部 API 密钥", "All API Keys")}</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.keyPrefix}...)
                </option>
              ))}
            </select>

            {/* Time Range Pills */}
            <div className="inline-flex rounded-xl bg-[#4D4D4A]/[0.065] p-1 dark:bg-white/[0.07]">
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
                      ? "bg-white text-[#333330] shadow-[0_0_0_1px_rgba(77,77,74,0.08),0_1px_4px_rgba(77,77,74,0.08)] dark:bg-[#3F4046] dark:text-[#ECEBE7]"
                      : "text-[#8B8A84] hover:text-[#333330] dark:text-[#8E8D87] dark:hover:text-[#ECEBE7]"
                  }`}
                >
                  {t(opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Outcome Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#4D4D4A]/[0.08] pt-3 dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#8B8A84] dark:text-[#8E8D87]">
              <Filter className="h-3 w-3" />
              {t("状态筛选", "Outcome")}:
            </span>
            {outcomePills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setOutcome(pill.id)
                  setPage(1)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  outcome === pill.id
                    ? "bg-[#4D4D4A] text-white dark:bg-[#D9D8D3] dark:text-[#2D2D2A]"
                    : "bg-[#ECECE9] text-[#62625D] hover:bg-[#E2E2DE] hover:text-[#333330] dark:bg-[#393A3F] dark:text-[#B4B3AD] dark:hover:bg-[#43444A] dark:hover:text-[#ECEBE7]"
                }`}
              >
                {t(pill.zh, pill.en)}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("")
                setSearch("")
                setOutcome("all")
                setRange("24h")
                setApiKeyId("")
                setPage(1)
              }}
              className="text-xs font-medium text-[#333330] underline underline-offset-4 hover:opacity-70 dark:text-[#ECEBE7]"
            >
              {t("重置筛选", "Reset filters")}
            </button>
          )}
        </div>
      </div>

      {/* High-Density Logs Table */}
      <div className="overflow-hidden rounded-2xl border border-[#4D4D4A]/[0.11] bg-white dark:border-white/[0.10] dark:bg-[#303135]">
        {loading ? (
          <div className="divide-y divide-[#4D4D4A]/[0.08] p-4 dark:divide-white/[0.08]">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-3">
                <div className="h-4 w-32 animate-pulse rounded bg-[#ECECE9] dark:bg-[#393A3F]" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-[#F5F5F3] dark:bg-[#2B2C30]" />
                <div className="h-4 w-24 animate-pulse rounded bg-[#F5F5F3] dark:bg-[#2B2C30]" />
                <div className="h-4 w-40 animate-pulse rounded bg-[#F5F5F3] dark:bg-[#2B2C30]" />
                <div className="h-4 w-16 animate-pulse rounded bg-[#F5F5F3] dark:bg-[#2B2C30]" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#4D4D4A]/[0.11] bg-[#ECECE9] text-[#8B8A84] dark:border-white/[0.10] dark:bg-[#393A3F] dark:text-[#8E8D87]">
              <FileText className="h-5 w-5" />
            </div>
            <h3 className="mt-3.5 text-sm font-semibold text-[#333330] dark:text-[#ECEBE7]">
              {t("暂无调用日志记录", "No usage logs found")}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#62625D] dark:text-[#B4B3AD]">
              {t(
                "当前时间范围与筛选条件下没有匹配的调用记录。您可以前往「解码实验室」发起一次实时测试。",
                "No logs matched your current time range and filters. Try running a request in the Solver Playground.",
              )}
            </p>
            <a
              href="#/playground"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#4D4D4A] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#3F3F3C] active:scale-[0.98] dark:bg-[#D9D8D3] dark:text-[#2D2D2A] dark:hover:bg-[#E7E6E2]"
            >
              <Zap className="h-3.5 w-3.5" />
              {t("前往在线实验室", "Open Playground")}
            </a>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="border-b border-[#4D4D4A]/[0.09] bg-[#F5F5F3] text-[11px] font-semibold uppercase tracking-wider text-[#8B8A84] dark:border-white/[0.08] dark:bg-[#2B2C30] dark:text-[#8E8D87]">
                <tr>
                  <th className="px-4 py-3">{t("时间", "Time")}</th>
                  <th className="px-3 py-3">{t("结果", "Outcome")}</th>
                  <th className="px-3 py-3">{t("接口", "Endpoint")}</th>
                  <th className="px-3 py-3">{t("目标域名", "Target Domain")}</th>
                  <th className="px-3 py-3">{t("API 密钥 / 用户", "API Key / User")}</th>
                  <th className="px-3 py-3">HTTP</th>
                  <th className="px-3 py-3 text-right">{t("耗时", "Latency")}</th>
                  <th className="px-3 py-3 text-right">{t("消耗", "Cost")}</th>
                  <th className="px-4 py-3 text-right">{t("客户端 IP", "Client IP")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#4D4D4A]/[0.08] dark:divide-white/[0.08]">
                {items.map((log) => {
                  const meta = OUTCOME_META[log.outcome] ?? {
                    zh: log.outcome,
                    en: log.outcome,
                    tone: "neutral" as const,
                  }
                  const toneStyle = PILL_TONE_CLASSES[meta.tone]
                  const statusToneStyle = PILL_TONE_CLASSES[statusPillTone(log.statusCode)]
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setSelectedLog(log)}
                      className="cursor-pointer transition hover:bg-[#F5F5F3] dark:hover:bg-white/[0.03]"
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-mono text-[11.5px] text-[#333330] tabular-nums dark:text-[#ECEBE7]">
                          {formatDateTime(log.createdAt, lang).slice(5)}
                        </div>
                        <div className="text-[10.5px] text-[#8B8A84] dark:text-[#8E8D87]">
                          {formatRelativeTime(log.createdAt, lang)}
                        </div>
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
                        <code className="rounded-md border border-[#4D4D4A]/[0.10] bg-[#ECECE9] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#333330] dark:border-white/[0.10] dark:bg-[#393A3F] dark:text-[#ECEBE7]">
                          {log.endpoint}
                        </code>
                      </td>
                      <td className="max-w-[200px] px-3 py-3">
                        <div
                          className="truncate font-mono text-[11.5px] text-[#62625D] dark:text-[#B4B3AD]"
                          title={log.targetDomain ?? "—"}
                        >
                          {log.targetDomain || "—"}
                        </div>
                        {log.errorCode && (
                          <div className="truncate font-mono text-[10px] text-[#A65050] dark:text-[#E5A0A0]">
                            {log.errorCode}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col">
                          <span className="font-medium text-[#333330] dark:text-[#ECEBE7]">
                            {log.apiKeyName || (
                              <span className="italic text-[#8B8A84] dark:text-[#8E8D87]">{t("无密钥", "No key")}</span>
                            )}
                          </span>
                          <span className="font-mono text-[10.5px] text-[#8B8A84] dark:text-[#8E8D87]">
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
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-[#333330] tabular-nums dark:text-[#ECEBE7]">
                        {formatDuration(log.durationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-[#62625D] tabular-nums dark:text-[#B4B3AD]">
                        {log.quotaCost > 0 ? `-${log.quotaCost}` : "0"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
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
        <div className="flex flex-col gap-3 border-t border-[#4D4D4A]/[0.09] bg-[#F5F5F3] px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-white/[0.08] dark:bg-[#2B2C30]">
          <div className="flex items-center gap-3 text-xs text-[#62625D] dark:text-[#B4B3AD]">
            <span>{t(`共 ${formatNumber(total)} 条记录`, `Total ${formatNumber(total)} entries`)}</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="rounded-lg border border-[#4D4D4A]/[0.13] bg-white px-2 py-1 text-xs text-[#333330] outline-none focus:border-[#4D4D4A]/45 dark:border-white/[0.12] dark:bg-[#303135] dark:text-[#ECEBE7]"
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
              className="inline-flex items-center gap-1 rounded-lg border border-[#4D4D4A]/[0.13] bg-white px-2.5 py-1.5 text-xs font-medium text-[#333330] transition hover:bg-[#ECECE9] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.12] dark:bg-[#303135] dark:text-[#ECEBE7] dark:hover:bg-[#393A3F]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {t("上一页", "Prev")}
            </button>
            <span className="px-2 font-mono text-xs text-[#62625D] tabular-nums dark:text-[#B4B3AD]">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#4D4D4A]/[0.13] bg-white px-2.5 py-1.5 text-xs font-medium text-[#333330] transition hover:bg-[#ECECE9] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/[0.12] dark:bg-[#303135] dark:text-[#ECEBE7] dark:hover:bg-[#393A3F]"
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
              className="rounded-xl bg-[#4D4D4A] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#3F3F3C] active:scale-[0.98] dark:bg-[#D9D8D3] dark:text-[#2D2D2A] dark:hover:bg-[#E7E6E2]"
            >
              {t("关闭", "Close")}
            </button>
          </div>
        }
      >
        {selectedLog && (
          <div className="space-y-5">
            {/* Hero Status Banner */}
            <div className="flex items-center justify-between rounded-2xl border border-[#4D4D4A]/[0.11] bg-[#F5F5F3] p-4 dark:border-white/[0.10] dark:bg-[#2B2C30]">
              <div className="flex items-center gap-3">
                {selectedLog.outcome === "success" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#4D4D4A] text-white dark:bg-[#D9D8D3] dark:text-[#2D2D2A]">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                ) : selectedLog.outcome === "auth_denied" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#EBD4D4] bg-[#F9EFEF] text-[#A65050] dark:border-[#5D4144] dark:bg-[#3D2E30] dark:text-[#E5A0A0]">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#D8D3C7] bg-[#F4F2EC] text-[#5B554C] dark:border-[#4A4740] dark:bg-[#32302C] dark:text-[#C7C1B5]">
                    <XCircle className="h-5 w-5" />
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
                  <div className="mt-1 font-mono text-xs text-[#8B8A84] dark:text-[#8E8D87]">
                    {formatDateTime(selectedLog.createdAt, lang)}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-lg font-semibold text-[#333330] tabular-nums dark:text-[#ECEBE7]">
                  {formatDuration(selectedLog.durationMs)}
                </div>
                <div className="text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">{t("总耗时", "Latency")}</div>
              </div>
            </div>

            {/* Error Card if present */}
            {(selectedLog.errorCode || selectedLog.errorMessage) && (
              <div className="rounded-2xl border border-[#EBD4D4] bg-[#F9EFEF] p-4 dark:border-[#5D4144] dark:bg-[#3D2E30]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#A65050] dark:text-[#E5A0A0]">
                  <AlertTriangle className="h-4 w-4" />
                  {t("错误信息", "Error Details")}
                </div>
                {selectedLog.errorCode && (
                  <code className="mt-2 inline-block rounded-md border border-[#EBD4D4] bg-white/85 px-2 py-0.5 font-mono text-xs font-semibold text-[#A65050] dark:border-[#5D4144] dark:bg-[#303135] dark:text-[#E5A0A0]">
                    {selectedLog.errorCode}
                  </code>
                )}
                {selectedLog.errorMessage && (
                  <p className="mt-1.5 text-xs leading-relaxed text-[#914343] dark:text-[#E5A0A0]/90">
                    {selectedLog.errorMessage}
                  </p>
                )}
              </div>
            )}

            {/* Metadata Grid */}
            <div className="space-y-3">
              <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3.5 dark:border-white/[0.10] dark:bg-[#303135]">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#8B8A84] dark:text-[#8E8D87]">
                  <span>Request ID</span>
                  <CopyButton text={selectedLog.requestId} size="sm" />
                </div>
                <code className="block break-all font-mono text-xs text-[#333330] dark:text-[#ECEBE7]">
                  {selectedLog.requestId}
                </code>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <Activity className="h-3 w-3" />
                    {t("请求接口", "Endpoint")}
                  </div>
                  <code className="mt-1 block font-mono text-xs font-semibold text-[#333330] dark:text-[#ECEBE7]">
                    {selectedLog.endpoint}
                  </code>
                </div>
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <Zap className="h-3 w-3" />
                    {t("额度消耗", "Quota Cost")}
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-[#333330] tabular-nums dark:text-[#ECEBE7]">
                    {selectedLog.quotaCost}
                  </div>
                </div>
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <Key className="h-3 w-3" />
                    {t("API 密钥", "API Key")}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-[#333330] dark:text-[#ECEBE7]">
                    {selectedLog.apiKeyName || "—"}
                  </div>
                  {selectedLog.apiKeyPrefix && (
                    <div className="font-mono text-[10px] text-[#8B8A84] dark:text-[#8E8D87]">
                      {selectedLog.apiKeyPrefix}...
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <User className="h-3 w-3" />
                    {t("归属用户", "User")}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-[#333330] dark:text-[#ECEBE7]">
                    {selectedLog.username ? `@${selectedLog.username}` : "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <Globe className="h-3 w-3" />
                    {t("目标域名", "Target Domain")}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-[#333330] dark:text-[#ECEBE7]">
                    {selectedLog.targetDomain || "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3 dark:border-white/[0.10] dark:bg-[#303135]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8B8A84] dark:text-[#8E8D87]">
                    <Clock className="h-3 w-3" />
                    {t("客户端 IP", "Client IP")}
                  </div>
                  <div className="mt-1 font-mono text-xs text-[#333330] dark:text-[#ECEBE7]">
                    {selectedLog.clientIp || "—"}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#4D4D4A]/[0.11] bg-white p-3.5 dark:border-white/[0.10] dark:bg-[#303135]">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#8B8A84] dark:text-[#8E8D87]">
                  <span>User-Agent</span>
                  {selectedLog.userAgent && <CopyButton text={selectedLog.userAgent} size="sm" />}
                </div>
                <code className="block break-all font-mono text-[11px] leading-relaxed text-[#62625D] dark:text-[#B4B3AD]">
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
