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
import { Badge } from "../components/ui/Badge"
import { CopyButton } from "../components/ui/CopyButton"
import { Drawer } from "../components/ui/Drawer"
import { useToast } from "../components/ui/Toast"
import { ApiError, api, formatDateTime, formatDuration, formatNumber, formatRelativeTime } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem, UsageLogItem, UsageOutcome } from "../types/api"

type OutcomeFilter = "all" | UsageOutcome
type RangeFilter = "1h" | "24h" | "7d" | "30d" | "all"

const OUTCOME_META: Record<
  UsageOutcome,
  { zh: string; en: string; variant: "emerald" | "rose" | "amber" | "neutral" }
> = {
  success: { zh: "成功", en: "Success", variant: "emerald" },
  error: { zh: "失败", en: "Error", variant: "rose" },
  auth_denied: { zh: "鉴权拦截", en: "Auth Denied", variant: "rose" },
  rate_limited: { zh: "触发限流", en: "Rate Limited", variant: "amber" },
  quota_exceeded: { zh: "额度不足", en: "Quota Exceeded", variant: "amber" },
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

  const statusBadgeVariant = useCallback((code: number): "emerald" | "amber" | "rose" | "neutral" => {
    if (code >= 200 && code < 300) return "emerald"
    if (code === 429 || code === 402) return "amber"
    if (code >= 400) return "rose"
    return "neutral"
  }, [])

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {t("调用与审计日志", "Usage & Audit Logs")}
            </h1>
            <Badge variant="indigo" className="font-mono tabular-nums">
              {formatNumber(total)} {t("条", "rows")}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t(
              "完整记录每一次 API 解码请求、鉴权拦截、限流触发与响应耗时，点击任意行查看完整审计详情。",
              "Inspect every gateway call, auth block, rate-limit hit, and latency trace. Click any row for full audit details.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-slate-700/70 dark:bg-[#181C24]">
              <button
                type="button"
                onClick={() => {
                  setScope("personal")
                  setApiKeyId("")
                  setPage(1)
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  scope === "personal"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-[#1F242E] dark:text-slate-100"
                    : "text-slate-500 dark:text-slate-400"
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
                    ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                    : "text-slate-500 dark:text-slate-400"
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
                ? "border-sky-200/80 bg-sky-50/80 text-sky-700 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300"
                : "border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-300 dark:hover:bg-slate-800/70"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? "animate-pulse bg-sky-500" : "bg-slate-300 dark:bg-slate-600"
              }`}
            />
            {t("自动刷新 (10s)", "Live (10s)")}
          </button>

          <button
            type="button"
            onClick={() => void fetchLogs(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-300 dark:hover:bg-slate-800/70"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {t("刷新", "Refresh")}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-slate-700 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
          >
            <Download className="h-3.5 w-3.5" />
            {t("导出 CSV", "Export CSV")}
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t(
                "搜索目标域名、Request ID、密钥名称、用户名或错误码...",
                "Search domain, Request ID, key name, username, or error code...",
              )}
              className="w-full rounded-xl border border-slate-200/80 bg-slate-50/70 py-2 pl-9 pr-8 text-xs text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:bg-white focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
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
              className="rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs font-medium text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-200"
            >
              <option value="">{t("全部 API 密钥", "All API Keys")}</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.keyPrefix}...)
                </option>
              ))}
            </select>

            {/* Time Range Pills */}
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 dark:border-slate-700/70 dark:bg-[#181C24]">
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
                      ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {t(opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Outcome Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-700/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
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
                    ? "bg-blue-600 text-white shadow-xs dark:bg-blue-600"
                    : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 dark:bg-[#181C24] dark:text-slate-300 dark:hover:bg-slate-800/70"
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
              className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {t("重置筛选", "Reset filters")}
            </button>
          )}
        </div>
      </div>

      {/* High-Density Logs Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
        {loading ? (
          <div className="divide-y divide-slate-200/70 p-4 dark:divide-slate-700/70">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-3">
                <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-700/70" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800/70" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
                <div className="h-4 w-40 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
                <div className="h-4 w-16 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200/80 bg-slate-50 text-slate-400 dark:border-slate-700/70 dark:bg-[#181C24]">
              <FileText className="h-6 w-6" />
            </div>
            <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t("暂无调用日志记录", "No usage logs found")}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              {t(
                "当前时间范围与筛选条件下没有匹配的调用记录。您可以前往「解码实验室」发起一次实时测试。",
                "No logs matched your current time range and filters. Try running a request in the Solver Playground.",
              )}
            </p>
            <a
              href="#/playground"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Zap className="h-3.5 w-3.5" />
              {t("前往在线实验室", "Open Playground")}
            </a>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-xs">
              <thead className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700/70 dark:bg-[#181C24]/70 dark:text-slate-400">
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
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/70">
                {items.map((log) => {
                  const meta = OUTCOME_META[log.outcome] ?? {
                    zh: log.outcome,
                    en: log.outcome,
                    variant: "neutral" as const,
                  }
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setSelectedLog(log)}
                      className="cursor-pointer transition hover:bg-blue-50/45 dark:hover:bg-blue-500/10"
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-mono text-[11.5px] text-slate-800 tabular-nums dark:text-slate-200">
                          {formatDateTime(log.createdAt, lang).slice(5)}
                        </div>
                        <div className="text-[10.5px] text-slate-400">{formatRelativeTime(log.createdAt, lang)}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <Badge variant={meta.variant} dot>
                          {t(meta.zh, meta.en)}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <code className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                          {log.endpoint}
                        </code>
                      </td>
                      <td className="max-w-[200px] px-3 py-3">
                        <div
                          className="truncate font-mono text-[11.5px] text-slate-700 dark:text-slate-300"
                          title={log.targetDomain ?? "—"}
                        >
                          {log.targetDomain || "—"}
                        </div>
                        {log.errorCode && (
                          <div className="truncate font-mono text-[10px] text-rose-500 dark:text-rose-400">
                            {log.errorCode}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {log.apiKeyName || <span className="italic text-slate-400">{t("无密钥", "No key")}</span>}
                          </span>
                          <span className="font-mono text-[10.5px] text-slate-400">
                            {log.apiKeyPrefix ? `${log.apiKeyPrefix}...` : ""}
                            {isAdmin && log.username ? ` · @${log.username}` : ""}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <Badge variant={statusBadgeVariant(log.statusCode)} className="font-mono tabular-nums">
                          {log.statusCode}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-slate-700 tabular-nums dark:text-slate-300">
                        {formatDuration(log.durationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-slate-600 tabular-nums dark:text-slate-400">
                        {log.quotaCost > 0 ? `-${log.quotaCost}` : "0"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400">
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
        <div className="flex flex-col gap-3 border-t border-slate-200/80 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700/70 dark:bg-[#181C24]/70">
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>{t(`共 ${formatNumber(total)} 条记录`, `Total ${formatNumber(total)} entries`)}</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="rounded-lg border border-slate-200/80 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-300"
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
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-300 dark:hover:bg-slate-800/70"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              {t("上一页", "Prev")}
            </button>
            <span className="px-2 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-300 dark:hover:bg-slate-800/70"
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
              className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-700 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
            >
              {t("关闭", "Close")}
            </button>
          </div>
        }
      >
        {selectedLog && (
          <div className="space-y-5">
            {/* Hero Status Banner */}
            <div className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-slate-700/70 dark:bg-[#181C24]">
              <div className="flex items-center gap-3">
                {selectedLog.outcome === "success" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50/80 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                ) : selectedLog.outcome === "auth_denied" ? (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50/80 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-stone-100/90 text-stone-700 dark:bg-stone-800/70 dark:text-stone-300">
                    <XCircle className="h-5 w-5" />
                  </div>
                )}
                <div>
                  <div className="flex items-center gap-2">
                    <Badge variant={OUTCOME_META[selectedLog.outcome]?.variant ?? "neutral"} dot>
                      {t(
                        OUTCOME_META[selectedLog.outcome]?.zh ?? selectedLog.outcome,
                        OUTCOME_META[selectedLog.outcome]?.en ?? selectedLog.outcome,
                      )}
                    </Badge>
                    <Badge variant={statusBadgeVariant(selectedLog.statusCode)} className="font-mono">
                      HTTP {selectedLog.statusCode}
                    </Badge>
                  </div>
                  <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {formatDateTime(selectedLog.createdAt, lang)}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                  {formatDuration(selectedLog.durationMs)}
                </div>
                <div className="text-[11px] text-slate-400">{t("总耗时", "Latency")}</div>
              </div>
            </div>

            {/* Error Card if present */}
            {(selectedLog.errorCode || selectedLog.errorMessage) && (
              <div className="rounded-2xl border border-rose-200/80 bg-rose-50/80 p-4 dark:border-rose-400/25 dark:bg-rose-500/15">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                  {t("错误信息", "Error Details")}
                </div>
                {selectedLog.errorCode && (
                  <code className="mt-2 inline-block rounded-md bg-rose-100 px-2 py-0.5 font-mono text-xs font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                    {selectedLog.errorCode}
                  </code>
                )}
                {selectedLog.errorMessage && (
                  <p className="mt-1.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                    {selectedLog.errorMessage}
                  </p>
                )}
              </div>
            )}

            {/* Metadata Grid */}
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200/80 p-3.5 dark:border-slate-700/70">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
                  <span>Request ID</span>
                  <CopyButton text={selectedLog.requestId} size="sm" />
                </div>
                <code className="block break-all font-mono text-xs text-slate-800 dark:text-slate-200">
                  {selectedLog.requestId}
                </code>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Activity className="h-3 w-3" />
                    {t("请求接口", "Endpoint")}
                  </div>
                  <code className="mt-1 block font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {selectedLog.endpoint}
                  </code>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Zap className="h-3 w-3" />
                    {t("额度消耗", "Quota Cost")}
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {selectedLog.quotaCost}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Key className="h-3 w-3" />
                    {t("API 密钥", "API Key")}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {selectedLog.apiKeyName || "—"}
                  </div>
                  {selectedLog.apiKeyPrefix && (
                    <div className="font-mono text-[10px] text-slate-400">{selectedLog.apiKeyPrefix}...</div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <User className="h-3 w-3" />
                    {t("归属用户", "User")}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {selectedLog.username ? `@${selectedLog.username}` : "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Globe className="h-3 w-3" />
                    {t("目标域名", "Target Domain")}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-slate-800 dark:text-slate-200">
                    {selectedLog.targetDomain || "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 p-3 dark:border-slate-700/70">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Clock className="h-3 w-3" />
                    {t("客户端 IP", "Client IP")}
                  </div>
                  <div className="mt-1 font-mono text-xs text-slate-800 dark:text-slate-200">
                    {selectedLog.clientIp || "—"}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 p-3.5 dark:border-slate-700/70">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
                  <span>User-Agent</span>
                  {selectedLog.userAgent && <CopyButton text={selectedLog.userAgent} size="sm" />}
                </div>
                <code className="block break-all font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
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
