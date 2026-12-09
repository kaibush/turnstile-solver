import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  Gauge,
  Globe,
  KeyRound,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { TrafficChart } from "../components/charts/TrafficChart"
import { Badge, type BadgeVariant } from "../components/ui/Badge"
import { KineticNumber } from "../components/ui/KineticNumber"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { useToast } from "../components/ui/Toast"
import { GatewayCanvas } from "../components/whiteboard/GatewayCanvas"
import {
  ApiError,
  api,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatQuota,
  formatRelativeTime,
  type OverviewParams,
} from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { OverviewResponse, UsageOutcome } from "../types/api"

export interface DashboardPageProps {
  onNavigate: (route: string) => void
}

type TimeRange = NonNullable<OverviewParams["range"]>

const TIME_RANGES: Array<{ value: TimeRange; labelZh: string; labelEn: string }> = [
  { value: "15m", labelZh: "15分钟", labelEn: "15m" },
  { value: "1h", labelZh: "1小时", labelEn: "1h" },
  { value: "24h", labelZh: "24小时", labelEn: "24h" },
  { value: "7d", labelZh: "7天", labelEn: "7d" },
  { value: "30d", labelZh: "30天", labelEn: "30d" },
]

function formatUptime(seconds: number | undefined, lang: "zh" | "en"): string {
  if (!seconds || !Number.isFinite(seconds)) return "—"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return lang === "zh" ? `${d}天 ${h}时` : `${d}d ${h}h`
  if (h > 0) return lang === "zh" ? `${h}时 ${m}分` : `${h}h ${m}m`
  return lang === "zh" ? `${Math.max(1, m)}分钟` : `${Math.max(1, m)}m`
}

function getOutcomeBadge(
  outcome: UsageOutcome,
  t: (zh: string, en: string) => string,
): { variant: BadgeVariant; label: string } {
  switch (outcome) {
    case "success":
      return { variant: "emerald", label: t("成功", "Success") }
    case "auth_denied":
      return { variant: "amber", label: t("鉴权拦截", "Auth Denied") }
    case "rate_limited":
      return { variant: "amber", label: t("限流拦截", "Rate Limited") }
    case "quota_exceeded":
      return { variant: "rose", label: t("额度不足", "Quota Exceeded") }
    default:
      return { variant: "rose", label: t("失败", "Error") }
  }
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, bootstrap } = useAuth()
  const { lang, t } = useI18n()
  const { toast } = useToast()

  const isAdmin = user?.role === "admin"
  const [range, setRange] = useState<TimeRange>("24h")
  const [scope, setScope] = useState<"personal" | "all">(() => (isAdmin ? "all" : "personal"))
  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [canvasExpanded, setCanvasExpanded] = useState(false)
  const [breakdownTab, setBreakdownTab] = useState<"endpoints" | "domains">("endpoints")

  const reqSeqRef = useRef(0)

  const fetchOverview = useCallback(
    async (silent = false) => {
      const seq = ++reqSeqRef.current
      if (silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      try {
        const data = await api.getOverview({
          range,
          scope: isAdmin ? scope : "personal",
        })
        if (seq !== reqSeqRef.current) return
        setOverview(data)
      } catch (err) {
        if (seq !== reqSeqRef.current) return
        const msg = err instanceof ApiError ? err.message : t("加载概览数据失败", "Failed to load overview metrics")
        toast.error(t("数据刷新失败", "Refresh failed"), msg)
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [isAdmin, range, scope, t, toast],
  )

  useEffect(() => {
    void fetchOverview(Boolean(overview))
  }, [fetchOverview])

  const summary = overview?.summary
  const system = overview?.system
  const endpoints = overview?.endpoints ?? []
  const topDomains = overview?.topDomains ?? []
  const recentLogs = overview?.recentLogs ?? []

  const quotaLimit = summary?.quotaLimit ?? user?.quotaLimit ?? -1
  const quotaUsed = summary?.quotaUsed ?? user?.quotaUsed ?? 0
  const quotaUnlimited = quotaLimit < 0
  const quotaRemaining = quotaUnlimited ? -1 : Math.max(0, quotaLimit - quotaUsed)
  const quotaPct = quotaUnlimited ? 0 : quotaLimit > 0 ? Math.min(100, Math.round((quotaUsed / quotaLimit) * 100)) : 100

  const maxEndpointCount = useMemo(() => endpoints.reduce((m, e) => Math.max(m, e.count), 1), [endpoints])
  const maxDomainCount = useMemo(() => topDomains.reduce((m, d) => Math.max(m, d.count), 1), [topDomains])

  const displayName = user?.displayName || user?.username || "Operator"

  return (
    <div className="space-y-6 pb-8">
      {/* Top Hero Greeting & Controls Bar */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
              {t(`欢迎回来，${displayName}`, `Welcome back, ${displayName}`)}
            </h2>
            <Badge variant={isAdmin ? "indigo" : "neutral"} dot>
              {isAdmin ? t("超级管理员", "Administrator") : t("普通成员", "Member")}
            </Badge>
            {system && (
              <span className="hidden items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-500 sm:inline-flex dark:border-white/8 dark:bg-[#1F242E] dark:text-slate-400">
                <Cpu className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                <span className="tabular-nums">v{system.version}</span>
                <span>·</span>
                <span className="tabular-nums">
                  {t("运行", "Up")} {formatUptime(system.uptimeSeconds, lang)}
                </span>
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {isAdmin && scope === "all"
              ? t(
                  "当前正在查看全站解码流量、安全拦截与浏览器池实时状态。",
                  "Viewing cluster-wide traffic, auth blocks, and live browser pool health.",
                )
              : t(
                  "实时追踪个人 API 密钥调用成功率、配额消耗与最近解码记录。",
                  "Monitoring your API key success rate, quota usage, and recent solves.",
                )}
          </p>
        </div>

        {/* Action & Filter Strip */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Admin All / Personal Sliding Toggle */}
          {isAdmin && (
            <div className="relative inline-grid grid-cols-2 rounded-xl border border-slate-200/80 bg-slate-100/90 p-0.5 text-xs dark:border-white/8 dark:bg-[#1B2029]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-[10px] bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-[#252B37]"
                style={{ transform: scope === "personal" ? "translateX(100%)" : "translateX(0%)" }}
              />
              <button
                type="button"
                onClick={() => setScope("all")}
                className={`relative z-[1] px-3 py-1.5 font-semibold transition-colors ${
                  scope === "all" ? "text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {t("全站视角", "All Users")}
              </button>
              <button
                type="button"
                onClick={() => setScope("personal")}
                className={`relative z-[1] px-3 py-1.5 font-semibold transition-colors ${
                  scope === "personal" ? "text-blue-700 dark:text-blue-300" : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {t("仅看个人", "Personal")}
              </button>
            </div>
          )}

          {/* Time Range Sliding Pill */}
          <div className="inline-flex items-center rounded-xl border border-slate-200/80 bg-white p-0.5 text-xs shadow-2xs dark:border-white/8 dark:bg-[#1F242E]">
            {TIME_RANGES.map((item) => {
              const active = range === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setRange(item.value)}
                  className={`rounded-[10px] px-2.5 py-1.5 font-medium transition-all ${
                    active
                      ? "bg-blue-600 text-white shadow-2xs dark:bg-blue-500"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {lang === "zh" ? item.labelZh : item.labelEn}
                </button>
              )
            })}
          </div>

          {/* Refresh Button */}
          <button
            type="button"
            onClick={() => void fetchOverview(true)}
            disabled={refreshing}
            title={t("刷新数据", "Refresh telemetry")}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-slate-600 transition-colors hover:border-blue-300 hover:text-blue-700 disabled:opacity-60 dark:border-white/10 dark:bg-[#1F242E] dark:text-slate-300 dark:hover:border-blue-400/40 dark:hover:text-blue-300"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing || loading ? "animate-spin" : ""}`} />
          </button>

          {/* Quick CTAs */}
          <button
            type="button"
            onClick={() => onNavigate("keys")}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-xs transition-all hover:bg-blue-700 active:scale-[0.98] dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("创建 API 密钥", "New API Key")}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("playground")}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-all hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700 active:scale-[0.98] dark:border-white/10 dark:bg-[#1F242E] dark:text-slate-200 dark:hover:border-blue-400/40 dark:hover:text-blue-300"
          >
            <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>{t("解码实验室", "Playground")}</span>
          </button>
        </div>
      </div>

      {/* 4 SpotlightCard KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* KPI 1: Total Requests */}
        <SpotlightCard className="p-5" onClick={() => onNavigate("logs")}>
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t("总解码调用", "Total Requests")}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
              <Activity className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <KineticNumber
              value={summary?.totalRequests ?? 0}
              className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            />
            <span className="text-xs font-medium text-slate-400 dark:text-slate-500">{t("次", "calls")}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="tabular-nums font-medium text-sky-700 dark:text-sky-300">
              {t("成功", "OK")} {formatNumber(summary?.successRequests ?? 0)}
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="tabular-nums text-slate-500 dark:text-slate-400">
              {t("失败", "Err")} {formatNumber(summary?.failedRequests ?? 0)}
            </span>
            {(summary?.authDeniedRequests ?? 0) > 0 && (
              <Badge variant="rose" className="!px-2 !py-0 !text-[10.5px] tabular-nums">
                <ShieldAlert className="h-3 w-3" />
                {t("拦截", "Blocked")} {formatNumber(summary?.authDeniedRequests ?? 0)}
              </Badge>
            )}
          </div>
        </SpotlightCard>

        {/* KPI 2: Quota Usage */}
        <SpotlightCard className="p-5" onClick={() => onNavigate("keys")}>
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t("额度使用情况", "Quota Usage")}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-700/50 dark:text-slate-300">
              <Gauge className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <KineticNumber
                value={quotaUnlimited ? quotaUsed : quotaRemaining}
                className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
              />
              <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                {quotaUnlimited ? t("已用", "used") : t("剩余", "left")}
              </span>
            </div>
            {quotaUnlimited && (
              <Badge variant="emerald" dot>
                {t("无限制", "Unlimited")}
              </Badge>
            )}
          </div>
          <div className="mt-3">
            {quotaUnlimited ? (
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{t("超级配额通道已激活", "Unlimited quota tier active")}</span>
                <span className="font-semibold text-sky-700 dark:text-sky-300">∞</span>
              </div>
            ) : (
              <>
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="tabular-nums">
                    {t("已消耗", "Used")} {formatNumber(quotaUsed)} / {formatQuota(quotaLimit, lang)}
                  </span>
                  <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">{quotaPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      quotaPct >= 90 ? "bg-rose-600 dark:bg-rose-500" : "bg-blue-600 dark:bg-blue-500"
                    }`}
                    style={{ width: `${Math.max(4, quotaPct)}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </SpotlightCard>

        {/* KPI 3: Success Rate & Latency */}
        <SpotlightCard className="p-5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t("解码成功率", "Success Rate")}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
              <CheckCircle2 className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <KineticNumber
              value={summary?.successRate ?? 100}
              decimals={1}
              suffix="%"
              className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              {t("平均耗时", "Avg Latency")}
            </span>
            <Badge variant="sky" className="!px-2 !py-0.5 !text-[11px] tabular-nums">
              {formatDuration(summary?.avgDurationMs ?? 0)}
            </Badge>
          </div>
        </SpotlightCard>

        {/* KPI 4: Active API Keys (& Users for Admin All-Scope) */}
        <SpotlightCard className="p-5" onClick={() => onNavigate("keys")}>
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t("活跃 API 密钥", "Active API Keys")}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
              <KeyRound className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <KineticNumber
              value={summary?.activeKeys ?? 0}
              className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            />
            <span className="tabular-nums text-sm font-medium text-slate-400 dark:text-slate-500">
              / {formatNumber(summary?.totalKeys ?? 0)}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            {isAdmin && scope === "all" && summary?.totalUsers !== undefined ? (
              <>
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  {t("活跃用户", "Active Users")}
                </span>
                <Badge variant="indigo" className="!px-2 !py-0.5 !text-[11px] tabular-nums">
                  {formatNumber(summary.activeUsers ?? 0)} / {formatNumber(summary.totalUsers)}
                </Badge>
              </>
            ) : (
              <>
                <span className="text-slate-500 dark:text-slate-400">{t("密钥隔离保护中", "Isolated key vault")}</span>
                <span className="inline-flex items-center gap-0.5 font-semibold text-blue-600 dark:text-blue-400">
                  {t("管理", "Manage")}
                  <ArrowRight className="h-3 w-3" />
                </span>
              </>
            )}
          </div>
        </SpotlightCard>
      </div>

      {/* Signature Interactive Whiteboard Topology Section */}
      <section className="studio-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 px-5 py-3.5 dark:border-white/8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t("实时网关拓扑白板", "Live Gateway Topology Whiteboard")}
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                {t(
                  "端到端解码链路可视化 · 自由拖拽编排节点与点击查看遥测",
                  "End-to-end decoding pipeline · Drag nodes freely or click to inspect",
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {system && (
              <>
                <Badge variant={system.browserPoolReady ? "emerald" : "amber"} dot className="tabular-nums">
                  {t("浏览器池", "Pool")} {system.browserPoolAvailable}/{system.browserPoolSize}
                </Badge>
                <Badge variant="indigo" className="tabular-nums">
                  <Zap className="h-3 w-3" />
                  {t("并发任务", "In-Flight")} {system.activeSolverTasks}
                </Badge>
              </>
            )}
            <button
              type="button"
              onClick={() => setCanvasExpanded((prev) => !prev)}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:border-blue-300 hover:text-blue-700 dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300 dark:hover:border-blue-400/40 dark:hover:text-blue-300"
            >
              {canvasExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span>{canvasExpanded ? t("紧凑视图", "Compact") : t("展开画布", "Expand")}</span>
            </button>
          </div>
        </div>

        <div className="p-3 sm:p-4">
          <div
            className={`transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${canvasExpanded ? "h-[520px]" : "h-[385px]"}`}
          >
            <GatewayCanvas
              overview={overview}
              mode="full"
              onNavigate={onNavigate}
              requireApiKeyAuth={system?.requireApiKeyAuth ?? bootstrap?.requireApiKeyAuth}
            />
          </div>
        </div>
      </section>

      {/* 2-Column Analytics Row */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: SVG Traffic Chart */}
        <section className="studio-card rounded-2xl p-5 lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t("调用流量趋势", "Decoding Traffic Timeline")}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t(
                  "实时统计总请求、解码成功与失败/鉴权拦截分布",
                  "Real-time volume across total, succeeded, and failed or blocked calls",
                )}
              </p>
            </div>
            {summary && (
              <div className="tabular-nums flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {t("窗口总量", "Total")}:{" "}
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatNumber(summary.totalRequests)}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  {t("均耗", "Avg")}:{" "}
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatDuration(summary.avgDurationMs)}
                  </strong>
                </span>
              </div>
            )}
          </div>

          <TrafficChart data={overview?.timeline ?? []} loading={loading && !overview} height={264} />
        </section>

        {/* Right: Endpoint Breakdown & Top Domains */}
        <section className="studio-card flex flex-col rounded-2xl p-5 lg:col-span-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t("调用分布洞察", "Traffic Breakdown")}
            </h3>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11.5px] dark:bg-[#171B22]">
              <button
                type="button"
                onClick={() => setBreakdownTab("endpoints")}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  breakdownTab === "endpoints"
                    ? "bg-white text-blue-700 shadow-2xs dark:bg-[#252B37] dark:text-blue-300"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                {t("端点分布", "Endpoints")}
              </button>
              <button
                type="button"
                onClick={() => setBreakdownTab("domains")}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  breakdownTab === "domains"
                    ? "bg-white text-blue-700 shadow-2xs dark:bg-[#252B37] dark:text-blue-300"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                }`}
              >
                {t("热门域名", "Domains")}
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-3.5">
            {breakdownTab === "endpoints" ? (
              endpoints.length === 0 ? (
                <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/80 text-center dark:border-white/10">
                  <Activity className="h-5 w-5 text-slate-400" />
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    {t("暂无端点调用记录", "No endpoint activity yet")}
                  </p>
                </div>
              ) : (
                endpoints.slice(0, 6).map((ep) => {
                  const pct = Math.max(6, Math.round((ep.count / maxEndpointCount) * 100))
                  return (
                    <div key={ep.endpoint} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-mono font-medium text-slate-800 dark:text-slate-200">
                          {ep.endpoint}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {formatNumber(ep.count)}
                          </span>
                          <Badge
                            variant={ep.successRate >= 90 ? "emerald" : ep.successRate >= 70 ? "amber" : "rose"}
                            className="!px-1.5 !py-0 !text-[10px] tabular-nums"
                          >
                            {ep.successRate.toFixed(0)}%
                          </Badge>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                        <div
                          className="h-full rounded-full bg-blue-600 transition-all duration-500 dark:bg-blue-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="tabular-nums flex justify-end text-[10.5px] text-slate-400 dark:text-slate-500">
                        {t("平均耗时", "Avg")} {formatDuration(ep.avgDurationMs)}
                      </div>
                    </div>
                  )
                })
              )
            ) : topDomains.length === 0 ? (
              <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/80 text-center dark:border-white/10">
                <Globe className="h-5 w-5 text-slate-400" />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {t("暂无目标域名统计", "No target domains recorded yet")}
                </p>
              </div>
            ) : (
              topDomains.slice(0, 6).map((item) => {
                const pct = Math.max(6, Math.round((item.count / maxDomainCount) * 100))
                return (
                  <div key={item.domain} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{item.domain}</span>
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatNumber(item.count)}
                        </span>
                        <Badge
                          variant={item.successRate >= 90 ? "emerald" : item.successRate >= 70 ? "amber" : "rose"}
                          className="!px-1.5 !py-0 !text-[10px] tabular-nums"
                        >
                          {item.successRate.toFixed(0)}%
                        </Badge>
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                      <div
                        className="h-full rounded-full bg-sky-600 transition-all duration-500 dark:bg-sky-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>
      </div>

      {/* Recent Activity Table */}
      <section className="studio-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 px-5 py-4 dark:border-white/8">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t("最近解码调用记录", "Recent Decoding Activity")}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t(
                "实时展示最近通过网关处理的解码请求与鉴权状态",
                "Latest solver calls and authentication checks processed by the gateway",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("logs")}
            className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/12"
          >
            <span>{t("查看全部日志", "View all logs")}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <FlaskConical className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
              {t("暂无调用记录", "No recent activity yet")}
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              {t(
                "您可以立即前往解码实验室发起一次测试调用，体验完整链路与实时日志追踪。",
                "Send a test request in the Playground to see live telemetry and audit logs here.",
              )}
            </p>
            <button
              type="button"
              onClick={() => onNavigate("playground")}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{t("前往解码实验室", "Open Playground")}</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/75 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-white/8 dark:bg-[#1B2029]/80 dark:text-slate-400">
                  <th className="px-5 py-3">{t("状态", "Outcome")}</th>
                  <th className="px-4 py-3">{t("接口端点", "Endpoint")}</th>
                  <th className="px-4 py-3">{t("目标域名", "Target Domain")}</th>
                  <th className="px-4 py-3">{t("API 密钥", "API Key")}</th>
                  <th className="px-4 py-3 text-right">{t("耗时", "Duration")}</th>
                  <th className="px-5 py-3 text-right">{t("时间", "Time")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/8">
                {recentLogs.map((log) => {
                  const badge = getOutcomeBadge(log.outcome, t)
                  return (
                    <tr
                      key={log.id}
                      onClick={() => onNavigate("logs")}
                      className="cursor-pointer transition-colors hover:bg-blue-50/40 dark:hover:bg-blue-500/8"
                    >
                      <td className="px-5 py-3 whitespace-nowrap">
                        <Badge variant={badge.variant} dot>
                          {badge.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded-lg bg-slate-100/90 px-2 py-0.5 font-mono text-[11.5px] font-medium text-slate-700 dark:bg-[#252B37] dark:text-slate-300">
                          {log.endpoint}
                        </span>
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-3 text-slate-700 dark:text-slate-300">
                        {log.targetDomain || <span className="text-slate-400">—</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {log.apiKeyName ? (
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-800 dark:text-slate-200">{log.apiKeyName}</span>
                            {log.apiKeyPrefix && (
                              <span className="font-mono text-[10.5px] text-slate-400">{log.apiKeyPrefix}…</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">{t("匿名 / 无密钥", "Anonymous")}</span>
                        )}
                      </td>
                      <td className="tabular-nums px-4 py-3 text-right font-medium text-slate-700 whitespace-nowrap dark:text-slate-300">
                        {formatDuration(log.durationMs)}
                      </td>
                      <td
                        className="tabular-nums px-5 py-3 text-right text-slate-500 whitespace-nowrap dark:text-slate-400"
                        title={formatDateTime(log.createdAt, lang)}
                      >
                        {formatRelativeTime(log.createdAt, lang)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
