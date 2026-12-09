import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FlaskConical,
  KeyRound,
  Languages,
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
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="trawl-brand-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#1E40AF" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#trawl-brand-grad)" />
      <path
        d="M18 22h28M32 22v22M22 36l10 8 10-8"
        stroke="#ffffff"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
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
              ? `${t("配额", "Quota")}: ${t("无限制", "Unlimited")}`
              : `${t("已用配额", "Quota Used")}: ${formatNumber(quotaUsed)} / ${formatQuota(quotaLimit, lang)}`
          }
          className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/80 bg-slate-50/90 text-xs font-bold text-blue-600 transition-colors hover:border-blue-300 hover:bg-blue-50/70 dark:border-white/10 dark:bg-[#252B37] dark:text-blue-300 dark:hover:border-blue-400/40"
        >
          {quotaUnlimited ? "∞" : `${quotaPct}%`}
        </button>
      )
    }

    return (
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5 dark:border-white/8 dark:bg-[#252B37]/65">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t("我的额度", "My Quota")}
          </span>
          {quotaUnlimited ? (
            <Badge variant="emerald" className="!px-2 !py-0 !text-[10.5px]">
              {t("无限制", "Unlimited")}
            </Badge>
          ) : (
            <span className="tabular-nums text-[11px] font-semibold text-blue-600 dark:text-blue-300">{quotaPct}%</span>
          )}
        </div>
        <div className="tabular-nums mt-1.5 flex items-baseline justify-between">
          <span className="text-base font-bold text-slate-900 dark:text-slate-100">{formatNumber(quotaUsed)}</span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            / {quotaUnlimited ? t("无上限", "∞") : formatQuota(quotaLimit, lang)}
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              quotaUnlimited
                ? "w-full bg-sky-600/80 dark:bg-sky-400/80"
                : quotaPct >= 90
                  ? "bg-rose-600 dark:bg-rose-500"
                  : "bg-blue-600 dark:bg-blue-500"
            }`}
            style={quotaUnlimited ? undefined : { width: `${Math.max(4, quotaPct)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* Dismissible Global Announcement Banner */}
      {showAnnouncement && (
        <div className="relative z-40 border-b border-blue-200/80 bg-blue-50/95 px-4 py-2 text-xs text-blue-900 dark:border-blue-400/20 dark:bg-blue-500/12 dark:text-blue-200">
          <div className="mx-auto flex max-w-[1600px] items-center justify-center gap-2.5 pr-7">
            <Megaphone className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
            <p className="truncate font-medium">{announcement}</p>
            <button
              type="button"
              onClick={() => setDismissedAnnouncement(announcement)}
              className="absolute right-3 rounded-md p-1 text-blue-700/70 transition-colors hover:bg-blue-600/10 hover:text-blue-900 dark:text-blue-300/70 dark:hover:bg-blue-400/15 dark:hover:text-blue-100"
              aria-label="Dismiss announcement"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Collapsible Sidebar */}
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200/80 bg-white transition-[width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex dark:border-white/8 dark:bg-[#1B2029] ${
            collapsed ? "w-[74px]" : "w-[248px]"
          }`}
        >
          {/* Brand Header */}
          <div className="flex h-16 items-center justify-between border-b border-slate-200/75 px-3.5 dark:border-white/8">
            <button
              type="button"
              onClick={() => handleSelectNav("dashboard")}
              className={`flex items-center gap-2.5 overflow-hidden text-left ${collapsed ? "mx-auto" : "min-w-0"}`}
            >
              <BrandMark className="h-8 w-8 shrink-0 shadow-xs" />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {siteName}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    <span>Gateway Studio</span>
                    <span className="rounded bg-blue-50 px-1 py-0.2 text-[9.5px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                      v2
                    </span>
                  </div>
                </div>
              )}
            </button>

            {!collapsed && (
              <button
                type="button"
                onClick={toggleCollapsed}
                title={t("收起侧边栏", "Collapse sidebar")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/8 dark:hover:text-slate-200"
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
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/8 dark:hover:text-slate-200"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Grouped Navigation with Crisp Per-Item Active State */}
          <div className="flex-1 overflow-y-auto px-2.5 py-4">
            {/* Group 1: Console */}
            {!collapsed && (
              <div className="mb-2 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t("控制台", "Workspace")}
              </div>
            )}
            <div className="space-y-1">
              {workspaceItems.map((item) => {
                const Icon = item.icon
                const active = route === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    title={collapsed ? (lang === "zh" ? item.labelZh : item.labelEn) : undefined}
                    className={`relative flex w-full items-center overflow-hidden rounded-xl py-2.5 text-sm font-medium transition-colors ${
                      collapsed ? "justify-center px-0" : "gap-3 px-3"
                    } ${
                      active
                        ? "bg-blue-50/90 text-blue-700 ring-1 ring-inset ring-blue-200/75 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/20"
                        : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/6 dark:hover:text-slate-100"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-blue-600 dark:bg-blue-400"
                      />
                    )}
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                        active ? "text-blue-600 dark:text-blue-400" : ""
                      }`}
                    />
                    {!collapsed && <span className="truncate">{lang === "zh" ? item.labelZh : item.labelEn}</span>}
                  </button>
                )
              })}
            </div>

            {/* Group 2: Admin Only */}
            {adminItems.length > 0 && (
              <div className="mt-6">
                {!collapsed ? (
                  <div className="mb-2 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {t("系统管理", "Administration")}
                  </div>
                ) : (
                  <div className="mx-3 my-3 h-px bg-slate-200/80 dark:bg-white/8" />
                )}
                <div className="space-y-1">
                  {adminItems.map((item) => {
                    const Icon = item.icon
                    const active = route === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectNav(item.id)}
                        title={collapsed ? (lang === "zh" ? item.labelZh : item.labelEn) : undefined}
                        className={`relative flex w-full items-center overflow-hidden rounded-xl py-2.5 text-sm font-medium transition-colors ${
                          collapsed ? "justify-center px-0" : "gap-3 px-3"
                        } ${
                          active
                            ? "bg-blue-50/90 text-blue-700 ring-1 ring-inset ring-blue-200/75 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/20"
                            : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/6 dark:hover:text-slate-100"
                        }`}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-blue-600 dark:bg-blue-400"
                          />
                        )}
                        <Icon
                          className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                            active ? "text-blue-600 dark:text-blue-400" : ""
                          }`}
                        />
                        {!collapsed && <span className="truncate">{lang === "zh" ? item.labelZh : item.labelEn}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Bottom User Quota Mini-Card */}
          <div className="border-t border-slate-200/75 p-3 dark:border-white/8">{renderQuotaMiniCard(collapsed)}</div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Sticky Translucent Top Header */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-xl sm:px-6 dark:border-white/8 dark:bg-[#1B2029]/90">
            {/* Left: Mobile Trigger + Page Title */}
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-slate-600 transition-colors hover:bg-slate-50 lg:hidden dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300"
                aria-label="Open menu"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[15px] font-semibold tracking-tight text-slate-900 sm:text-base dark:text-slate-100">
                  {lang === "zh" ? activeNav.labelZh : activeNav.labelEn}
                </h1>
                <p className="hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
                  {lang === "zh" ? activeNav.descZh : activeNav.descEn}
                </p>
              </div>
            </div>

            {/* Right: Shield Pill, Gateway URL, Theme, Language, Avatar */}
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
                className={`hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-all md:inline-flex ${
                  shieldOn
                    ? "border-sky-200/80 bg-sky-50/80 text-sky-700 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300"
                    : "border-stone-300/90 bg-stone-100/90 text-stone-700 dark:border-stone-600/50 dark:bg-stone-700/35 dark:text-stone-300"
                } ${isAdmin ? "cursor-pointer hover:brightness-95" : "cursor-default"}`}
              >
                <span className="relative flex h-2 w-2">
                  {shieldOn && (
                    <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-sky-400" />
                  )}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${shieldOn ? "bg-sky-600 dark:bg-sky-400" : "bg-stone-500 dark:bg-stone-400"}`}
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
                  className="hidden items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/80 px-2.5 py-1.5 font-mono text-[11.5px] text-slate-600 transition-all hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 active:scale-[0.98] xl:inline-flex dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300 dark:hover:border-blue-400/40 dark:hover:text-blue-300"
                >
                  <span className="max-w-[165px] truncate">{shortGatewayUrl}</span>
                  {copiedUrl ? (
                    <Check className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-70" />
                  )}
                </button>
              )}

              {/* Language Switcher */}
              <button
                type="button"
                onClick={() => setLang(lang === "zh" ? "en" : "zh")}
                title={t("切换语言", "Switch language")}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200/80 bg-white px-2.5 text-xs font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300 dark:hover:border-white/20 dark:hover:text-white"
              >
                <Languages className="h-3.5 w-3.5 opacity-80" />
                <span>{lang === "zh" ? "EN" : "中"}</span>
              </button>

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                title={
                  theme === "dark"
                    ? t("切换浅色主题", "Switch to light mode")
                    : t("切换深色主题", "Switch to dark mode")
                }
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300 dark:hover:border-white/20 dark:hover:text-white"
              >
                {theme === "dark" ? <Sun className="h-4 w-4 text-slate-200" /> : <Moon className="h-4 w-4" />}
              </button>

              {/* User Avatar Dropdown */}
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex h-9 items-center gap-2 rounded-xl border border-slate-200/80 bg-white pr-2.5 pl-1.5 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:bg-[#252B37] dark:hover:border-white/20"
                >
                  <div className="flex h-6.5 w-6.5 items-center justify-center rounded-lg bg-blue-600 text-[11px] font-bold text-white dark:bg-blue-500">
                    {initials}
                  </div>
                  <span className="hidden max-w-[100px] truncate text-xs font-semibold text-slate-700 sm:inline dark:text-slate-200">
                    {user?.displayName || user?.username}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${menuOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {menuOpen && (
                  <div className="studio-glass animate-modal-spring absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl p-1.5">
                    <div className="border-b border-slate-200/75 px-3 py-2.5 dark:border-white/8">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {user?.displayName || user?.username}
                        </span>
                        <Badge variant={isAdmin ? "indigo" : "neutral"} className="!px-2 !py-0 !text-[10px]">
                          {isAdmin ? t("管理员", "Admin") : t("成员", "User")}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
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
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100/80 dark:text-slate-200 dark:hover:bg-white/6"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                        <span>{t("我的 API 密钥", "My API Keys")}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          handleSelectNav("logs")
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100/80 dark:text-slate-200 dark:hover:bg-white/6"
                      >
                        <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                        <span>{t("个人调用记录", "Usage History")}</span>
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false)
                            handleSelectNav("settings")
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100/80 dark:text-slate-200 dark:hover:bg-white/6"
                        >
                          <Settings className="h-3.5 w-3.5 text-slate-400" />
                          <span>{t("系统设置", "System Settings")}</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-slate-200/75 pt-1 dark:border-white/8">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/12"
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
            className="animate-fade-in fixed inset-0 bg-slate-900/35 backdrop-blur-xs dark:bg-slate-950/55"
          />
          <div className="relative z-10 flex h-full w-[280px] max-w-[84vw] flex-col border-r border-slate-200/80 bg-white shadow-2xl dark:border-white/8 dark:bg-[#1B2029]">
            <div className="flex h-16 items-center justify-between border-b border-slate-200/75 px-4 dark:border-white/8">
              <div className="flex items-center gap-2.5">
                <BrandMark className="h-8 w-8" />
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{siteName}</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/8 dark:hover:text-slate-200"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4">
              <div className="mb-2 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t("控制台", "Workspace")}
              </div>
              <div className="space-y-1">
                {workspaceItems.map((item) => {
                  const Icon = item.icon
                  const active = route === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectNav(item.id)}
                      className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                        active
                          ? "bg-blue-50/90 text-blue-700 ring-1 ring-inset ring-blue-200/75 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/20"
                          : "text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-white/6"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-blue-600 dark:bg-blue-400"
                        />
                      )}
                      <Icon className={`h-[18px] w-[18px] ${active ? "text-blue-600 dark:text-blue-400" : ""}`} />
                      <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                    </button>
                  )
                })}
              </div>

              {adminItems.length > 0 && (
                <div className="mt-6">
                  <div className="mb-2 px-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {t("系统管理", "Administration")}
                  </div>
                  <div className="space-y-1">
                    {adminItems.map((item) => {
                      const Icon = item.icon
                      const active = route === item.id
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectNav(item.id)}
                          className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                            active
                              ? "bg-blue-50/90 text-blue-700 ring-1 ring-inset ring-blue-200/75 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/20"
                              : "text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-white/6"
                          }`}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-blue-600 dark:bg-blue-400"
                            />
                          )}
                          <Icon className={`h-[18px] w-[18px] ${active ? "text-blue-600 dark:text-blue-400" : ""}`} />
                          <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200/75 p-3 dark:border-white/8">{renderQuotaMiniCard(false)}</div>
          </div>
        </div>
      )}
    </div>
  )
}
