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
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="15" className="fill-[#17181A] dark:fill-[#F3F2EE]" />
      <path
        d="M18 21h28M32 21v23M22.5 35.5L32 44l9.5-8.5"
        className="stroke-[#F7F7F5] dark:stroke-[#17181A]"
        strokeWidth="4.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

export function EditorialLangSwitch({ lang, onChange }: { lang: "zh" | "en"; onChange: (next: "zh" | "en") => void }) {
  return (
    <div className="relative inline-flex h-9 items-center rounded-xl bg-[#17181A]/[0.055] p-[3px] dark:bg-white/[0.06]">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[3px] left-[3px] h-[30px] w-[34px] rounded-[9px] bg-white shadow-[0_0_0_1px_rgba(23,24,26,0.06),0_1px_4px_rgba(23,24,26,0.08)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-[#2C2E34] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_2px_6px_rgba(0,0,0,0.35)]"
        style={{ transform: lang === "en" ? "translateX(34px)" : "translateX(0px)" }}
      />
      <button
        type="button"
        aria-pressed={lang === "zh"}
        onClick={() => onChange("zh")}
        className={`relative z-[1] flex h-[30px] w-[34px] items-center justify-center text-[11.5px] font-semibold transition-colors ${
          lang === "zh"
            ? "text-[#17181A] dark:text-[#F3F2EE]"
            : "text-[#73726D] hover:text-[#17181A] dark:text-[#8E8D87] dark:hover:text-[#F3F2EE]"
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
            ? "text-[#17181A] dark:text-[#F3F2EE]"
            : "text-[#73726D] hover:text-[#17181A] dark:text-[#8E8D87] dark:hover:text-[#F3F2EE]"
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
              ? `${t("配额", "Quota")}: ${t("无限制", "Unlimited")}`
              : `${t("已用配额", "Quota Used")}: ${formatNumber(quotaUsed)} / ${formatQuota(quotaLimit, lang)}`
          }
          className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-[#17181A]/[0.08] bg-[#F4F4F1] text-xs font-bold text-[#17181A] transition-colors hover:border-[#17181A]/20 hover:bg-[#ECECE8] dark:border-white/[0.09] dark:bg-[#222429] dark:text-[#F3F2EE] dark:hover:border-white/20"
        >
          {quotaUnlimited ? "∞" : `${quotaPct}%`}
        </button>
      )
    }

    return (
      <div className="rounded-xl border border-[#17181A]/[0.07] bg-[#F4F4F1] p-3.5 dark:border-white/[0.08] dark:bg-[#222429]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#73726D] dark:text-[#8E8D87]">
            {t("我的额度", "My Quota")}
          </span>
          {quotaUnlimited ? (
            <Badge variant="emerald" className="!px-2 !py-0 !text-[10.5px]">
              {t("无限制", "Unlimited")}
            </Badge>
          ) : (
            <span className="tabular-nums text-[11px] font-semibold text-[#17181A] dark:text-[#F3F2EE]">
              {quotaPct}%
            </span>
          )}
        </div>
        <div className="tabular-nums mt-1.5 flex items-baseline justify-between">
          <span className="text-base font-bold tracking-tight text-[#17181A] dark:text-[#F3F2EE]">
            {formatNumber(quotaUsed)}
          </span>
          <span className="text-[11px] text-[#73726D] dark:text-[#8E8D87]">
            / {quotaUnlimited ? t("无上限", "∞") : formatQuota(quotaLimit, lang)}
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#17181A]/[0.09] dark:bg-white/[0.1]">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              quotaUnlimited
                ? "w-full bg-[#17181A]/75 dark:bg-[#F3F2EE]/80"
                : quotaPct >= 90
                  ? "bg-[#B83B3B] dark:bg-[#E06C6C]"
                  : "bg-[#17181A] dark:bg-[#F3F2EE]"
            }`}
            style={quotaUnlimited ? undefined : { width: `${Math.max(4, quotaPct)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* Dismissible Editorial Ink Announcement Ribbon */}
      {showAnnouncement && (
        <div className="relative z-40 border-b border-white/[0.08] bg-[#17181A] px-4 py-2 text-xs text-[#F7F7F5] dark:border-white/[0.08] dark:bg-[#25272C] dark:text-[#F3F2EE]">
          <div className="mx-auto flex max-w-[1600px] items-center justify-center gap-2.5 pr-7">
            <Megaphone className="h-3.5 w-3.5 shrink-0 text-[#A8A7A1]" />
            <p className="truncate font-medium tracking-[-0.01em]">{announcement}</p>
            <button
              type="button"
              onClick={() => setDismissedAnnouncement(announcement)}
              className="absolute right-3 rounded-md p-1 text-[#A8A7A1] transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Dismiss announcement"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Collapsible Gallery Sidebar */}
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-[#17181A]/[0.08] bg-white transition-[width] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex dark:border-white/[0.08] dark:bg-[#191A1E] ${
            collapsed ? "w-[74px]" : "w-[248px]"
          }`}
        >
          {/* Brand Header */}
          <div className="flex h-16 items-center justify-between border-b border-[#17181A]/[0.07] px-3.5 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => handleSelectNav("dashboard")}
              className={`flex items-center gap-2.5 overflow-hidden text-left ${collapsed ? "mx-auto" : "min-w-0"}`}
            >
              <BrandMark className="h-8 w-8 shrink-0" />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold tracking-[-0.02em] text-[#17181A] dark:text-[#F3F2EE]">
                    {siteName}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[#73726D] dark:text-[#8E8D87]">
                    <span>Gateway Studio</span>
                    <span className="rounded bg-[#17181A]/[0.06] px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]">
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
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#9A9993] transition-colors hover:bg-[#17181A]/[0.05] hover:text-[#17181A] dark:hover:bg-white/[0.07] dark:hover:text-[#F3F2EE]"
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
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9A9993] transition-colors hover:bg-[#17181A]/[0.05] hover:text-[#17181A] dark:hover:bg-white/[0.07] dark:hover:text-[#F3F2EE]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Grouped Monochrome Navigation */}
          <div className="flex-1 overflow-y-auto px-2.5 py-4">
            {!collapsed && (
              <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9A9993] dark:text-[#777670]">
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
                    className={`relative flex w-full items-center overflow-hidden rounded-xl py-2.5 text-[13.5px] transition-colors ${
                      collapsed ? "justify-center px-0" : "gap-3 px-3"
                    } ${
                      active
                        ? "bg-[#17181A]/[0.06] font-semibold text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]"
                        : "font-medium text-[#52524E] hover:bg-[#17181A]/[0.035] hover:text-[#17181A] dark:text-[#A8A7A1] dark:hover:bg-white/[0.05] dark:hover:text-[#F3F2EE]"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-[#17181A] dark:bg-[#F3F2EE]"
                      />
                    )}
                    <Icon
                      className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                        active ? "text-[#17181A] dark:text-[#F3F2EE]" : "text-[#73726D] dark:text-[#8E8D87]"
                      }`}
                    />
                    {!collapsed && <span className="truncate">{lang === "zh" ? item.labelZh : item.labelEn}</span>}
                  </button>
                )
              })}
            </div>

            {adminItems.length > 0 && (
              <div className="mt-6">
                {!collapsed ? (
                  <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9A9993] dark:text-[#777670]">
                    {t("系统管理", "Administration")}
                  </div>
                ) : (
                  <div className="mx-3 my-3 h-px bg-[#17181A]/[0.08] dark:bg-white/[0.08]" />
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
                        className={`relative flex w-full items-center overflow-hidden rounded-xl py-2.5 text-[13.5px] transition-colors ${
                          collapsed ? "justify-center px-0" : "gap-3 px-3"
                        } ${
                          active
                            ? "bg-[#17181A]/[0.06] font-semibold text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]"
                            : "font-medium text-[#52524E] hover:bg-[#17181A]/[0.035] hover:text-[#17181A] dark:text-[#A8A7A1] dark:hover:bg-white/[0.05] dark:hover:text-[#F3F2EE]"
                        }`}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-[#17181A] dark:bg-[#F3F2EE]"
                          />
                        )}
                        <Icon
                          className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                            active ? "text-[#17181A] dark:text-[#F3F2EE]" : "text-[#73726D] dark:text-[#8E8D87]"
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
          <div className="border-t border-[#17181A]/[0.07] p-3 dark:border-white/[0.07]">
            {renderQuotaMiniCard(collapsed)}
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Sticky Translucent Gallery Header */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#17181A]/[0.08] bg-[#F7F7F5]/85 px-4 backdrop-blur-xl sm:px-6 dark:border-white/[0.08] dark:bg-[#151619]/85">
            {/* Left: Mobile Trigger + Page Title */}
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#17181A]/[0.1] bg-white text-[#52524E] transition-colors hover:bg-[#17181A]/[0.04] hover:text-[#17181A] lg:hidden dark:border-white/[0.1] dark:bg-[#1D1F23] dark:text-[#A8A7A1]"
                aria-label="Open menu"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[15px] font-semibold tracking-[-0.02em] text-[#17181A] sm:text-base dark:text-[#F3F2EE]">
                  {lang === "zh" ? activeNav.labelZh : activeNav.labelEn}
                </h1>
                <p className="hidden truncate text-xs text-[#73726D] sm:block dark:text-[#8E8D87]">
                  {lang === "zh" ? activeNav.descZh : activeNav.descEn}
                </p>
              </div>
            </div>

            {/* Right: Shield Pill, Gateway URL, Sliding Lang Knob, Theme, Avatar */}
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
                    ? "border-[#17181A]/[0.12] bg-white text-[#17181A] shadow-[0_1px_2px_rgba(23,24,26,0.04)] dark:border-white/[0.14] dark:bg-[#1D1F23] dark:text-[#F3F2EE]"
                    : "border-[#F2D0D0] bg-[#FDF2F2] text-[#B83B3B] dark:border-[#5A2D30] dark:bg-[#2F1D1E] dark:text-[#F09292]"
                } ${isAdmin ? "cursor-pointer hover:border-[#17181A]/25 dark:hover:border-white/25" : "cursor-default"}`}
              >
                <span className="relative flex h-2 w-2">
                  {shieldOn && (
                    <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-[#17181A]/45 dark:bg-[#F3F2EE]/45" />
                  )}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      shieldOn ? "bg-[#17181A] dark:bg-[#F3F2EE]" : "bg-[#B83B3B] dark:bg-[#F09292]"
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
                  className="hidden h-9 items-center gap-1.5 rounded-xl border border-[#17181A]/[0.09] bg-white px-2.5 font-mono text-[11.5px] text-[#52524E] transition-all hover:border-[#17181A]/25 hover:text-[#17181A] active:scale-[0.98] xl:inline-flex dark:border-white/[0.09] dark:bg-[#1D1F23] dark:text-[#A8A7A1] dark:hover:border-white/25 dark:hover:text-[#F3F2EE]"
                >
                  <span className="max-w-[165px] truncate">{shortGatewayUrl}</span>
                  {copiedUrl ? (
                    <Check className="h-3.5 w-3.5 text-[#17181A] dark:text-[#F3F2EE]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-60" />
                  )}
                </button>
              )}

              {/* Effect Atlas Sliding-Knob Language Switcher */}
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
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#17181A]/[0.09] bg-white text-[#52524E] transition-colors hover:border-[#17181A]/25 hover:text-[#17181A] active:scale-[0.97] dark:border-white/[0.09] dark:bg-[#1D1F23] dark:text-[#A8A7A1] dark:hover:border-white/25 dark:hover:text-[#F3F2EE]"
              >
                {theme === "dark" ? <Sun className="h-4 w-4 text-[#F3F2EE]" /> : <Moon className="h-4 w-4" />}
              </button>

              {/* User Avatar Dropdown */}
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex h-9 items-center gap-2 rounded-xl border border-[#17181A]/[0.09] bg-white pr-2.5 pl-1.5 transition-colors hover:border-[#17181A]/25 dark:border-white/[0.09] dark:bg-[#1D1F23] dark:hover:border-white/25"
                >
                  <div className="flex h-6.5 w-6.5 items-center justify-center rounded-lg bg-[#17181A] text-[11px] font-bold text-white dark:bg-[#F3F2EE] dark:text-[#17181A]">
                    {initials}
                  </div>
                  <span className="hidden max-w-[100px] truncate text-xs font-semibold text-[#17181A] sm:inline dark:text-[#F3F2EE]">
                    {user?.displayName || user?.username}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#9A9993] transition-transform duration-150 ${menuOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {menuOpen && (
                  <div className="studio-glass animate-modal-spring absolute right-0 mt-2 w-60 overflow-hidden rounded-2xl p-1.5">
                    <div className="border-b border-[#17181A]/[0.08] px-3 py-2.5 dark:border-white/[0.08]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[#17181A] dark:text-[#F3F2EE]">
                          {user?.displayName || user?.username}
                        </span>
                        <Badge variant={isAdmin ? "indigo" : "neutral"} className="!px-2 !py-0 !text-[10px]">
                          {isAdmin ? t("管理员", "Admin") : t("成员", "User")}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#73726D] dark:text-[#8E8D87]">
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
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#17181A] transition-colors hover:bg-[#17181A]/[0.05] dark:text-[#F3F2EE] dark:hover:bg-white/[0.06]"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-[#73726D]" />
                        <span>{t("我的 API 密钥", "My API Keys")}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          handleSelectNav("logs")
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#17181A] transition-colors hover:bg-[#17181A]/[0.05] dark:text-[#F3F2EE] dark:hover:bg-white/[0.06]"
                      >
                        <UserIcon className="h-3.5 w-3.5 text-[#73726D]" />
                        <span>{t("个人调用记录", "Usage History")}</span>
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false)
                            handleSelectNav("settings")
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#17181A] transition-colors hover:bg-[#17181A]/[0.05] dark:text-[#F3F2EE] dark:hover:bg-white/[0.06]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[#73726D]" />
                          <span>{t("系统设置", "System Settings")}</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-[#17181A]/[0.08] pt-1 dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#B83B3B] transition-colors hover:bg-[#FDF2F2] dark:text-[#F09292] dark:hover:bg-[#2F1D1E]"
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
            className="animate-fade-in fixed inset-0 bg-[#17181A]/32 backdrop-blur-xs dark:bg-[#0D0E10]/65"
          />
          <div className="relative z-10 flex h-full w-[280px] max-w-[84vw] flex-col border-r border-[#17181A]/[0.09] bg-white shadow-2xl dark:border-white/[0.09] dark:bg-[#191A1E]">
            <div className="flex h-16 items-center justify-between border-b border-[#17181A]/[0.07] px-4 dark:border-white/[0.07]">
              <div className="flex items-center gap-2.5">
                <BrandMark className="h-8 w-8" />
                <span className="text-sm font-bold tracking-[-0.02em] text-[#17181A] dark:text-[#F3F2EE]">
                  {siteName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9993] hover:bg-[#17181A]/[0.05] hover:text-[#17181A] dark:hover:bg-white/[0.07] dark:hover:text-[#F3F2EE]"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4">
              <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9A9993] dark:text-[#777670]">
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
                      className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-[13.5px] transition-colors ${
                        active
                          ? "bg-[#17181A]/[0.06] font-semibold text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]"
                          : "font-medium text-[#52524E] hover:bg-[#17181A]/[0.035] dark:text-[#A8A7A1] dark:hover:bg-white/[0.05]"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-[#17181A] dark:bg-[#F3F2EE]"
                        />
                      )}
                      <Icon
                        className={`h-[17px] w-[17px] ${active ? "text-[#17181A] dark:text-[#F3F2EE]" : "text-[#73726D]"}`}
                      />
                      <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                    </button>
                  )
                })}
              </div>

              {adminItems.length > 0 && (
                <div className="mt-6">
                  <div className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9A9993] dark:text-[#777670]">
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
                          className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-[13.5px] transition-colors ${
                            active
                              ? "bg-[#17181A]/[0.06] font-semibold text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]"
                              : "font-medium text-[#52524E] hover:bg-[#17181A]/[0.035] dark:text-[#A8A7A1] dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-[#17181A] dark:bg-[#F3F2EE]"
                            />
                          )}
                          <Icon
                            className={`h-[17px] w-[17px] ${active ? "text-[#17181A] dark:text-[#F3F2EE]" : "text-[#73726D]"}`}
                          />
                          <span>{lang === "zh" ? item.labelZh : item.labelEn}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[#17181A]/[0.07] p-3 dark:border-white/[0.07]">
              {renderQuotaMiniCard(false)}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
