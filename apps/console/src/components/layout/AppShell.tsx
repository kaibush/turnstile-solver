import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User as UserIcon,
  Users,
  X,
} from "lucide-react"
import type { ReactNode } from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { formatNumber, formatQuota, getPublicGatewayUrl } from "../../lib/api"
import { useAuth } from "../../lib/auth"
import { useI18n } from "../../lib/i18n"
import { useTheme } from "../../lib/theme"
import { Badge } from "../ui/Badge"
import { useToast } from "../ui/Toast"

export interface AppShellProps {
  route: string
  onNavigate: (route: string) => void
  children: ReactNode
}

interface NavItem {
  id: string
  labelZh: string
  labelEn: string
  descZh: string
  descEn: string
  icon: typeof LayoutDashboard
  adminOnly?: boolean
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "dashboard",
    labelZh: "总览",
    labelEn: "Overview",
    descZh: "实时网关拓扑、解码趋势与配额监控",
    descEn: "Live gateway topology, traffic analytics, and quota telemetry",
    icon: LayoutDashboard,
  },
  {
    id: "keys",
    labelZh: "API 密钥",
    labelEn: "API Keys",
    descZh: "创建与管理隔离密钥、配额、RPM 与 IP 白名单",
    descEn: "Manage isolated API keys, quotas, RPM limits, and IP allowlists",
    icon: KeyRound,
  },
  {
    id: "playground",
    labelZh: "解码实验室",
    labelEn: "Playground",
    descZh: "在线调试 Turnstile / Cloudflare 解码与抓取接口",
    descEn: "Interactive tester for Turnstile, Cloudflare, and scrape endpoints",
    icon: FlaskConical,
  },
  {
    id: "logs",
    labelZh: "调用日志",
    labelEn: "Usage Logs",
    descZh: "检索解码记录、拦截告警与耗时明细",
    descEn: "Search request history, auth blocks, and latency diagnostics",
    icon: ScrollText,
  },
  {
    id: "docs",
    labelZh: "接入文档",
    labelEn: "Integration Docs",
    descZh: "REST、Capsolver 协议与多语言 SDK 接入示例",
    descEn: "REST API, Capsolver compatibility, and SDK snippets",
    icon: BookOpen,
  },
  {
    id: "users",
    labelZh: "用户管理",
    labelEn: "Users",
    descZh: "多租户账号管理、角色权限与配额分配",
    descEn: "Manage tenant accounts, roles, status, and quota limits",
    icon: Users,
    adminOnly: true,
  },
  {
    id: "settings",
    labelZh: "账号与设置",
    labelEn: "Settings",
    descZh: "个人资料、密码安全与全局网关配置",
    descEn: "Profile, password security, and global gateway settings",
    icon: Settings,
  },
]

const SIDEBAR_STORAGE_KEY = "trawl_console_sidebar_collapsed"

export function BrandMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`drop-shadow-[0_2px_6px_rgba(15,23,42,0.06)] dark:drop-shadow-none ${className}`}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        className="fill-white stroke-[#E2E8F0] dark:fill-[#222631] dark:stroke-[#333847]"
        strokeWidth="2.5"
      />
      <rect x="14" y="15.5" width="36" height="7" rx="3.5" fill="#2563EB" />
      <rect x="14" y="28.5" width="25" height="7" rx="3.5" fill="#10B981" />
      <rect x="14" y="41.5" width="36" height="7" rx="3.5" fill="#7C3AED" />
    </svg>
  )
}

export function EditorialLangSwitch({ lang, onChange }: { lang: "zh" | "en"; onChange: (next: "zh" | "en") => void }) {
  return (
    <div className="relative inline-flex h-9 items-center rounded-xl bg-[#F1F2F6] p-[3px] dark:bg-[#222631]">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[3px] left-[3px] h-[30px] w-[34px] rounded-[9px] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.09)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-[#2C3140] dark:shadow-[0_1px_4px_rgba(0,0,0,0.35)]"
        style={{ transform: lang === "en" ? "translateX(34px)" : "translateX(0px)" }}
      />
      <button
        type="button"
        aria-pressed={lang === "zh"}
        onClick={() => onChange("zh")}
        className={`relative z-[1] flex h-[30px] w-[34px] items-center justify-center text-[11.5px] font-semibold transition-colors ${
          lang === "zh"
            ? "text-[#18181B] dark:text-[#F4F4F5]"
            : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
        }`}
      >
        中
      </button>
      <button
        type="button"
        aria-pressed={lang === "en"}
        onClick={() => onChange("en")}
        className={`relative z-[1] flex h-[30px] w-[34px] items-center justify-center text-[11px] font-semibold tracking-tight transition-colors ${
          lang === "en"
            ? "text-[#18181B] dark:text-[#F4F4F5]"
            : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
        }`}
      >
        EN
      </button>
    </div>
  )
}

export function AppShell({ route, onNavigate, children }: AppShellProps) {
  const { user, bootstrap, logout } = useAuth()
  const { lang, setLang, t } = useI18n()
  const { theme, toggleTheme } = useTheme()
  const { toast } = useToast()

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1"
    } catch {
      return false
    }
  })
  const [mobileOpen, setMobileOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState<string>("")

  const menuRef = useRef<HTMLDivElement>(null)

  const isAdmin = user?.role === "admin"
  const workspaceItems = useMemo(() => NAV_ITEMS.filter((item) => !item.adminOnly), [])
  const adminItems = useMemo(() => (isAdmin ? NAV_ITEMS.filter((item) => item.adminOnly) : []), [isAdmin])
  const activeNav = useMemo(() => NAV_ITEMS.find((item) => item.id === route) ?? NAV_ITEMS[0], [route])

  const gatewayUrl = useMemo(() => getPublicGatewayUrl(), [])
  const shortGatewayUrl = useMemo(() => gatewayUrl.replace(/^https?:\/\//, ""), [gatewayUrl])
  const siteName = bootstrap?.siteName || "Trawl Gateway"
  const announcement = bootstrap?.announcement?.trim() || ""
  const showAnnouncement = Boolean(announcement) && dismissedAnnouncement !== announcement
  const shieldOn = bootstrap?.requireApiKeyAuth !== false

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0")
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }
    document.addEventListener("mousedown", handleOutside)
    document.addEventListener("keydown", handleEsc)
    return () => {
      document.removeEventListener("mousedown", handleOutside)
      document.removeEventListener("keydown", handleEsc)
    }
  }, [menuOpen])

  const handleCopyGatewayUrl = useCallback(async () => {
    if (!gatewayUrl) return
    try {
      await navigator.clipboard.writeText(gatewayUrl)
    } catch {
      const ta = document.createElement("textarea")
      ta.value = gatewayUrl
      ta.style.position = "fixed"
      ta.style.opacity = "0"
      document.body.appendChild(ta)
      ta.select()
      document.execCommand("copy")
      document.body.removeChild(ta)
    }
    setCopiedUrl(true)
    toast.success(t("网关地址已复制", "Gateway URL copied"), gatewayUrl)
    window.setTimeout(() => setCopiedUrl(false), 1800)
  }, [gatewayUrl, t, toast])

  const handleSelectNav = useCallback(
    (id: string) => {
      onNavigate(id)
      setMobileOpen(false)
    },
    [onNavigate],
  )

  const handleLogout = useCallback(() => {
    setMenuOpen(false)
    logout()
    toast.info(t("已安全退出登录", "Signed out safely"))
  }, [logout, t, toast])

  const initials = useMemo(() => {
    const source = (user?.displayName || user?.username || "U").trim()
    return source.slice(0, 2).toUpperCase()
  }, [user?.displayName, user?.username])

  const quotaUnlimited = (user?.quotaLimit ?? -1) < 0
  const quotaUsed = user?.quotaUsed ?? 0
  const quotaLimit = user?.quotaLimit ?? 0
  const quotaPct = quotaUnlimited ? 0 : quotaLimit > 0 ? Math.min(100, Math.round((quotaUsed / quotaLimit) * 100)) : 100

  const renderQuotaMiniCard = (compact: boolean) => {
    if (compact) {
      return (
        <button
          type="button"
          onClick={() => handleSelectNav("keys")}
          title={
            quotaUnlimited
              ? `${t("配额", "Quota")}: ${t("无限额度", "Unlimited")}`
              : `${t("已用配额", "Quota Used")}: ${formatNumber(quotaUsed)} / ${formatQuota(quotaLimit, lang)}`
          }
          className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/80 bg-[#F8F9FB] text-xs font-bold text-[#18181B] transition-colors hover:border-slate-300 hover:bg-[#F1F2F6] dark:border-white/[0.08] dark:bg-[#1A1D25] dark:text-[#F4F4F5] dark:hover:border-white/20"
        >
          {quotaUnlimited ? <span className="text-emerald-600 dark:text-emerald-400">∞</span> : `${quotaPct}%`}
        </button>
      )
    }

    return (
      <div className="rounded-2xl border border-slate-200/80 bg-[#F8F9FB] p-3.5 dark:border-white/[0.08] dark:bg-[#1A1D25]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold text-[#52525B] dark:text-[#A1A1AA]">
            {t("账户额度", "My Quota")}
          </span>
          {quotaUnlimited ? (
            <span className="text-[11.5px] font-semibold text-emerald-600 dark:text-emerald-400">
              {t("无限额度", "Unlimited")}
            </span>
          ) : (
            <span className="tabular-nums text-[11px] font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {quotaPct}%
            </span>
          )}
        </div>
        <div className="tabular-nums mt-1.5 flex items-baseline justify-between gap-1">
          <span className="text-lg font-bold tracking-[-0.02em] text-[#18181B] dark:text-[#F4F4F5]">
            {formatNumber(quotaUsed)}
          </span>
          <span className="text-[11.5px] font-medium text-[#71717A] dark:text-[#A1A1AA]">
            {quotaUnlimited ? t("次已用", "used") : `/ ${formatQuota(quotaLimit, lang)}`}
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E8EBF0] dark:bg-white/[0.1]">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              quotaUnlimited
                ? "w-[68%] bg-gradient-to-r from-blue-500 to-emerald-500"
                : quotaPct >= 90
                  ? "bg-rose-500"
                  : quotaPct >= 75
                    ? "bg-amber-500"
                    : "bg-gradient-to-r from-blue-500 to-emerald-500"
            }`}
            style={quotaUnlimited ? undefined : { width: `${Math.max(6, quotaPct)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* Dismissible Soft Blue-Slate Announcement Ribbon */}
      {showAnnouncement && (
        <div className="relative z-40 border-b border-blue-200/70 bg-blue-50/90 px-4 py-2 text-xs text-blue-900 dark:border-blue-400/20 dark:bg-blue-500/15 dark:text-blue-200">
          <div className="mx-auto flex max-w-[1600px] items-center justify-center gap-2.5 pr-7">
            <Megaphone className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
            <p className="truncate font-medium tracking-[-0.01em]">{announcement}</p>
            <button
              type="button"
              onClick={() => setDismissedAnnouncement(announcement)}
              className="absolute right-3 rounded-md p-1 text-blue-700/70 transition-colors hover:bg-blue-100 hover:text-blue-900 dark:text-blue-300 dark:hover:bg-blue-500/20 dark:hover:text-white"
              aria-label="Dismiss announcement"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Collapsible Pure White Sidebar */}
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200/80 bg-white transition-[width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex dark:border-white/[0.08] dark:bg-[#161920] ${
            collapsed ? "w-[74px]" : "w-[248px]"
          }`}
        >
          {/* Brand Header */}
          <div className="flex h-16 items-center justify-between border-b border-slate-200/70 px-4 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => handleSelectNav("dashboard")}
              className={`flex items-center gap-2.5 overflow-hidden text-left ${collapsed ? "mx-auto" : "min-w-0"}`}
            >
              <BrandMark className="h-8 w-8 shrink-0" />
              {!collapsed && (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[15px] font-bold tracking-[-0.025em] text-[#18181B] dark:text-[#F4F4F5]">
                    {siteName}
                  </span>
                  <span className="shrink-0 rounded-md bg-[#F1F2F6] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#52525B] dark:bg-white/[0.08] dark:text-[#A1A1AA]">
                    v2
                  </span>
                </div>
              )}
            </button>

            {!collapsed && (
              <button
                type="button"
                onClick={toggleCollapsed}
                title={t("收起侧边栏", "Collapse sidebar")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8A8F9B] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
          </div>

          {collapsed && (
            <div className="flex justify-center pt-2.5">
              <button
                type="button"
                onClick={toggleCollapsed}
                title={t("展开侧边栏", "Expand sidebar")}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8A8F9B] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Grouped Clean Studio Navigation */}
          <div className="flex-1 overflow-y-auto px-3 py-4">
            {!collapsed && (
              <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A8F9B] dark:text-[#71717A]">
                {t("控制台", "Workspace")}
              </div>
            )}
            <div className="space-y-0.5">
              {workspaceItems.map((item) => {
                const Icon = item.icon
                const active = route === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    title={collapsed ? (lang === "zh" ? item.labelZh : item.labelEn) : undefined}
                    className={`relative flex w-full items-center rounded-[11px] py-2.5 text-[14px] tracking-[-0.005em] transition-colors ${
                      collapsed ? "justify-center px-0" : "gap-2.5 px-3"
                    } ${
                      active
                        ? "bg-[#F3F5F9] font-semibold text-[#18181B] ring-1 ring-inset ring-slate-900/[0.06] dark:bg-white/[0.08] dark:text-white dark:ring-white/[0.08]"
                        : "font-medium text-[#4B5160] hover:bg-slate-100/75 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.06] dark:hover:text-white"
                    }`}
                  >
                    <Icon
                      strokeWidth={active ? 2.1 : 1.85}
                      className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                        active ? "text-[#18181B] dark:text-white" : "text-[#71717A] dark:text-[#71717A]"
                      }`}
                    />
                    {!collapsed && <span className="truncate">{lang === "zh" ? item.labelZh : item.labelEn}</span>}
                    {active && !collapsed && (
                      <span
                        aria-hidden="true"
                        className="ml-auto h-[6.5px] w-[6.5px] shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
                      />
                    )}
                    {active && collapsed && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400"
                      />
                    )}
                  </button>
                )
              })}
            </div>

            {adminItems.length > 0 && (
              <div className="mt-6">
                {!collapsed ? (
                  <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A8F9B] dark:text-[#71717A]">
                    {t("系统管理", "Administration")}
                  </div>
                ) : (
                  <div className="mx-3 my-3 h-px bg-slate-200/80 dark:bg-white/[0.08]" />
                )}
                <div className="space-y-0.5">
                  {adminItems.map((item) => {
                    const Icon = item.icon
                    const active = route === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectNav(item.id)}
                        title={collapsed ? (lang === "zh" ? item.labelZh : item.labelEn) : undefined}
                        className={`relative flex w-full items-center rounded-[11px] py-2.5 text-[14px] tracking-[-0.005em] transition-colors ${
                          collapsed ? "justify-center px-0" : "gap-2.5 px-3"
                        } ${
                          active
                            ? "bg-[#F3F5F9] font-semibold text-[#18181B] ring-1 ring-inset ring-slate-900/[0.06] dark:bg-white/[0.08] dark:text-white dark:ring-white/[0.08]"
                            : "font-medium text-[#4B5160] hover:bg-slate-100/75 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.06] dark:hover:text-white"
                        }`}
                      >
                        <Icon
                          strokeWidth={active ? 2.1 : 1.85}
                          className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                            active ? "text-[#18181B] dark:text-white" : "text-[#71717A] dark:text-[#71717A]"
                          }`}
                        />
                        {!collapsed && <span className="truncate">{lang === "zh" ? item.labelZh : item.labelEn}</span>}
                        {active && !collapsed && (
                          <span
                            aria-hidden="true"
                            className="ml-auto h-[6.5px] w-[6.5px] shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
                          />
                        )}
                        {active && collapsed && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400"
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Bottom User Quota Mini-Card */}
          <div className="p-3.5">{renderQuotaMiniCard(collapsed)}</div>
        </aside>

        {/* Main Column with Subtle Studio Ambient Aura */}
        <div className="bg-studio-ambient flex min-w-0 flex-1 flex-col">
          {/* Sticky Translucent White Topbar */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/88 px-4 backdrop-blur-xl sm:px-6 lg:px-8 dark:border-white/[0.08] dark:bg-[#161920]/88">
            {/* Left: Mobile Trigger + Page Title */}
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-[#52525B] transition-colors hover:bg-slate-50 hover:text-[#18181B] lg:hidden dark:border-white/[0.08] dark:bg-[#1A1D25] dark:text-[#A1A1AA]"
                aria-label="Open menu"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[15px] font-semibold tracking-[-0.02em] text-[#18181B] sm:text-base dark:text-[#F4F4F5]">
                  {lang === "zh" ? activeNav.labelZh : activeNav.labelEn}
                </h1>
                <p className="hidden truncate text-xs text-[#71717A] sm:block dark:text-[#A1A1AA]">
                  {lang === "zh" ? activeNav.descZh : activeNav.descEn}
                </p>
              </div>
            </div>

            {/* Right: Semantic Shield Pill, Gateway URL, Sliding Lang Knob, Theme, Avatar */}
            <div className="flex shrink-0 items-center gap-2">
              {/* Security Shield Status Pill */}
              <button
                type="button"
                onClick={() => {
                  if (isAdmin) handleSelectNav("settings")
                }}
                title={
                  shieldOn
                    ? t("API Key 强制鉴权防护已启用", "Mandatory API Key authentication is active")
                    : t("警告：当前未强制启用 API Key 鉴权", "Warning: API Key authentication is currently disabled")
                }
                className={`hidden h-9 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all md:inline-flex ${
                  shieldOn
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300"
                } ${isAdmin ? "cursor-pointer hover:brightness-[0.98]" : "cursor-default"}`}
              >
                <span className="relative flex h-2 w-2">
                  {shieldOn && (
                    <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-500/50" />
                  )}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      shieldOn ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                </span>
                {shieldOn ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                <span>{shieldOn ? t("API Key 防护已开启", "Auth Guard ON") : t("未启用鉴权", "Auth OFF")}</span>
              </button>

              {/* Gateway URL Quick-Copy Pill */}
              {gatewayUrl && (
                <button
                  type="button"
                  onClick={handleCopyGatewayUrl}
                  title={`${t("点击复制网关地址", "Copy Gateway URL")}: ${gatewayUrl}`}
                  className="hidden h-9 items-center gap-1.5 rounded-xl border border-slate-200/80 bg-[#F3F4F6] px-3 font-mono text-[11.5px] text-[#52525B] transition-all hover:border-slate-300 hover:bg-white hover:text-[#18181B] active:scale-[0.98] xl:inline-flex dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:border-white/20 dark:hover:text-[#F4F4F5]"
                >
                  <span className="max-w-[175px] truncate">{shortGatewayUrl}</span>
                  {copiedUrl ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-60" />
                  )}
                </button>
              )}

              {/* Sliding-Knob Language Switcher */}
              <EditorialLangSwitch lang={lang} onChange={setLang} />

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                title={
                  theme === "dark"
                    ? t("切换浅色主题", "Switch to light mode")
                    : t("切换深色主题", "Switch to dark mode")
                }
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-[#52525B] transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-[#18181B] active:scale-[0.97] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:border-white/20 dark:hover:text-[#F4F4F5]"
              >
                {theme === "dark" ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
              </button>

              {/* User Avatar Dropdown */}
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex h-9 items-center gap-2 rounded-xl border border-slate-200/80 bg-white pr-2.5 pl-1.5 transition-colors hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#222631] dark:hover:border-white/20"
                >
                  <div className="flex h-6.5 w-6.5 items-center justify-center rounded-lg bg-[#22252D] text-[11px] font-bold text-white dark:bg-[#F4F4F5] dark:text-[#18181B]">
                    {initials}
                  </div>
                  <span className="hidden max-w-[100px] truncate text-xs font-semibold text-[#18181B] sm:inline dark:text-[#F4F4F5]">
                    {user?.displayName || user?.username}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#71717A] transition-transform duration-150 ${menuOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {menuOpen && (
                  <div className="studio-glass animate-modal-spring absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl p-1.5">
                    <div className="border-b border-slate-200/80 px-3 py-2.5 dark:border-white/[0.08]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          {user?.displayName || user?.username}
                        </span>
                        <Badge variant={isAdmin ? "indigo" : "neutral"} className="!px-2 !py-0 !text-[10px]">
                          {isAdmin ? t("管理员", "Admin") : t("成员", "User")}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#71717A] dark:text-[#A1A1AA]">
                        @{user?.username}
                        {user?.email ? ` · ${user.email}` : ""}
                      </p>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          handleSelectNav("keys")
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-slate-100 dark:text-[#F4F4F5] dark:hover:bg-white/[0.08]"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-[#71717A] dark:text-[#A1A1AA]" />
                        <span>{t("我的 API 密钥", "My API Keys")}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          handleSelectNav("logs")
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-slate-100 dark:text-[#F4F4F5] dark:hover:bg-white/[0.08]"
                      >
                        <UserIcon className="h-3.5 w-3.5 text-[#71717A] dark:text-[#A1A1AA]" />
                        <span>{t("个人调用记录", "Usage History")}</span>
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false)
                            handleSelectNav("settings")
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-slate-100 dark:text-[#F4F4F5] dark:hover:bg-white/[0.08]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[#71717A] dark:text-[#A1A1AA]" />
                          <span>{t("系统设置", "System Settings")}</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-slate-200/80 pt-1 dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>{t("退出登录", "Sign Out")}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Page Content Area */}
          <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
        </div>
      </div>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
            className="animate-fade-in fixed inset-0 bg-slate-900/30 backdrop-blur-xs dark:bg-black/60"
          />
          <div className="relative z-10 flex h-full w-[280px] max-w-[84vw] flex-col border-r border-slate-200/80 bg-white shadow-2xl dark:border-white/[0.08] dark:bg-[#161920]">
            <div className="flex h-16 items-center justify-between border-b border-slate-200/70 px-4 dark:border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <BrandMark className="h-8 w-8" />
                <span className="text-[15px] font-bold tracking-[-0.025em] text-[#18181B] dark:text-[#F4F4F5]">
                  {siteName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#71717A] hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4">
              <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A8F9B] dark:text-[#71717A]">
                {t("控制台", "Workspace")}
              </div>
              <div className="space-y-0.5">
                {workspaceItems.map((item) => {
                  const Icon = item.icon
                  const active = route === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectNav(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-[11px] px-3 py-2.5 text-[14px] tracking-[-0.005em] transition-colors ${
                        active
                          ? "bg-[#F3F5F9] font-semibold text-[#18181B] ring-1 ring-inset ring-slate-900/[0.06] dark:bg-white/[0.08] dark:text-white dark:ring-white/[0.08]"
                          : "font-medium text-[#4B5160] hover:bg-slate-100/75 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.06] dark:hover:text-white"
                      }`}
                    >
                      <Icon
                        strokeWidth={active ? 2.1 : 1.85}
                        className={`h-[17px] w-[17px] ${active ? "text-[#18181B] dark:text-white" : "text-[#71717A]"}`}
                      />
                      <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="ml-auto h-[6.5px] w-[6.5px] shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
                        />
                      )}
                    </button>
                  )
                })}
              </div>

              {adminItems.length > 0 && (
                <div className="mt-6">
                  <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A8F9B] dark:text-[#71717A]">
                    {t("系统管理", "Administration")}
                  </div>
                  <div className="space-y-0.5">
                    {adminItems.map((item) => {
                      const Icon = item.icon
                      const active = route === item.id
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectNav(item.id)}
                          className={`flex w-full items-center gap-2.5 rounded-[11px] px-3 py-2.5 text-[14px] tracking-[-0.005em] transition-colors ${
                            active
                              ? "bg-[#F3F5F9] font-semibold text-[#18181B] ring-1 ring-inset ring-slate-900/[0.06] dark:bg-white/[0.08] dark:text-white dark:ring-white/[0.08]"
                              : "font-medium text-[#4B5160] hover:bg-slate-100/75 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.06] dark:hover:text-white"
                          }`}
                        >
                          <Icon
                            strokeWidth={active ? 2.1 : 1.85}
                            className={`h-[17px] w-[17px] ${active ? "text-[#18181B] dark:text-white" : "text-[#71717A]"}`}
                          />
                          <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                          {active && (
                            <span
                              aria-hidden="true"
                              className="ml-auto h-[6.5px] w-[6.5px] shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="p-3.5">{renderQuotaMiniCard(false)}</div>
          </div>
        </div>
      )}
    </div>
  )
}
