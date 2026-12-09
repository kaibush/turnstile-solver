import {
  Check,
  Eye,
  EyeOff,
  Lock,
  Megaphone,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Badge } from "../components/ui/Badge"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { useToast } from "../components/ui/Toast"
import { ApiError, api, formatDateTime, formatNumber, formatQuota } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { SystemSettings } from "../types/api"

type SettingsTab = "profile" | "system"

const PROTECTED_ENDPOINTS = [
  "/solve",
  "/createTask",
  "/getTaskResult",
  "/turnstile",
  "/cf_clearance",
  "/scrape",
  "/v1",
  "/sessions",
]

function passwordStrength(pwd: string): { score: number; labelZh: string; labelEn: string; barClass: string } {
  if (!pwd) return { score: 0, labelZh: "", labelEn: "", barClass: "bg-slate-200 dark:bg-slate-800" }
  let score = 0
  if (pwd.length >= 6) score += 1
  if (pwd.length >= 10) score += 1
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1
  if (/\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score += 1

  if (score <= 1) return { score: 1, labelZh: "较弱", labelEn: "Weak", barClass: "bg-slate-400 dark:bg-slate-500" }
  if (score === 2) return { score: 2, labelZh: "一般", labelEn: "Fair", barClass: "bg-slate-500 dark:bg-slate-400" }
  if (score === 3) return { score: 3, labelZh: "良好", labelEn: "Good", barClass: "bg-sky-500" }
  return { score: 4, labelZh: "很强", labelEn: "Strong", barClass: "bg-blue-600 dark:bg-blue-500" }
}

export function SettingsPage() {
  const { user, refreshUser, refreshBootstrap } = useAuth()
  const { lang, t } = useI18n()
  const { toast } = useToast()
  const isAdmin = user?.role === "admin"

  const [activeTab, setActiveTab] = useState<SettingsTab>("profile")

  // Profile form
  const [displayName, setDisplayName] = useState(user?.displayName ?? "")
  const [email, setEmail] = useState(user?.email ?? "")
  const [savingProfile, setSavingProfile] = useState(false)

  // Password form
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPwd, setShowPwd] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)

  // Admin system settings
  const [initialSystem, setInitialSystem] = useState<SystemSettings | null>(null)
  const [systemForm, setSystemForm] = useState<SystemSettings | null>(null)
  const [loadingSystem, setLoadingSystem] = useState(false)
  const [savingSystem, setSavingSystem] = useState(false)

  useEffect(() => {
    if (user) {
      setDisplayName(user.displayName)
      setEmail(user.email ?? "")
    }
  }, [user])

  const loadSystemSettings = useCallback(async () => {
    if (!isAdmin) return
    setLoadingSystem(true)
    try {
      const cfg = await api.adminGetSettings()
      setInitialSystem(cfg)
      setSystemForm(cfg)
    } catch (err) {
      toast.error(
        t("加载系统配置失败", "Failed to load system settings"),
        err instanceof ApiError ? err.message : undefined,
      )
    } finally {
      setLoadingSystem(false)
    }
  }, [isAdmin, t, toast])

  useEffect(() => {
    if (activeTab === "system" && isAdmin && !systemForm) {
      void loadSystemSettings()
    }
  }, [activeTab, isAdmin, systemForm, loadSystemSettings])

  const isSystemDirty = useMemo(() => {
    if (!initialSystem || !systemForm) return false
    return (
      initialSystem.siteName !== systemForm.siteName ||
      initialSystem.announcement !== systemForm.announcement ||
      initialSystem.allowRegistration !== systemForm.allowRegistration ||
      initialSystem.requireApiKeyAuth !== systemForm.requireApiKeyAuth ||
      initialSystem.defaultUserQuota !== systemForm.defaultUserQuota ||
      initialSystem.defaultKeyRpm !== systemForm.defaultKeyRpm ||
      initialSystem.maxKeysPerUser !== systemForm.maxKeysPerUser
    )
  }, [initialSystem, systemForm])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    try {
      await api.updateProfile({
        displayName: displayName.trim() || user?.username,
        email: email.trim() || null,
      })
      await refreshUser()
      toast.success(t("个人资料已更新", "Profile updated"))
    } catch (err) {
      toast.error(t("保存资料失败", "Failed to update profile"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentPassword || !newPassword) {
      toast.warning(t("请完整填写当前密码与新密码", "Please fill in current and new passwords"))
      return
    }
    if (newPassword.length < 6) {
      toast.warning(t("新密码长度不能少于 6 位", "New password must be at least 6 characters"))
      return
    }
    if (newPassword !== confirmPassword) {
      toast.warning(t("两次输入的新密码不一致", "New passwords do not match"))
      return
    }
    setSavingPassword(true)
    try {
      await api.changePassword({ currentPassword, newPassword })
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      toast.success(t("登录密码已修改", "Password changed successfully"))
    } catch (err) {
      toast.error(t("修改密码失败", "Password change failed"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setSavingPassword(false)
    }
  }

  const handleSaveSystem = async () => {
    if (!systemForm) return
    setSavingSystem(true)
    try {
      const saved = await api.adminUpdateSettings({
        siteName: systemForm.siteName.trim() || "Trawl Gateway",
        announcement: systemForm.announcement.trim(),
        allowRegistration: systemForm.allowRegistration,
        requireApiKeyAuth: systemForm.requireApiKeyAuth,
        defaultUserQuota: Number.isFinite(systemForm.defaultUserQuota) ? systemForm.defaultUserQuota : -1,
        defaultKeyRpm: Math.max(0, Number(systemForm.defaultKeyRpm) || 0),
        maxKeysPerUser: Math.max(1, Number(systemForm.maxKeysPerUser) || 20),
      })
      setInitialSystem(saved)
      setSystemForm(saved)
      await refreshBootstrap()
      toast.success(
        t("网关系统配置已保存并生效", "System settings saved"),
        saved.requireApiKeyAuth
          ? t("API Key 强制鉴权防护运行中", "API Key authentication guard active")
          : t("当前为开放无鉴权模式", "Open unauthenticated mode active"),
      )
    } catch (err) {
      toast.error(t("保存系统配置失败", "Failed to save settings"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setSavingSystem(false)
    }
  }

  const strength = passwordStrength(newPassword)
  const quotaPct = useMemo(() => {
    if (!user || user.quotaLimit < 0) return 0
    if (user.quotaLimit === 0) return 100
    return Math.min(100, Math.round((user.quotaUsed / user.quotaLimit) * 100))
  }, [user])

  return (
    <div className="space-y-6 pb-20">
      {/* Header & Sliding Segmented Tabs */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t("个人设置与系统配置", "Settings & Gateway Config")}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t(
              "维护您的账户资料、修改登录密码，管理员可在此实时开关 API Key 网关防护与全局配额策略。",
              "Manage your account profile, security credentials, and (for admins) global API gateway protection rules.",
            )}
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-1 dark:border-slate-700/70 dark:bg-[#181C24]">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "profile"
                ? "bg-white text-slate-900 shadow-xs dark:bg-[#1F242E] dark:text-slate-100"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            <User className="h-3.5 w-3.5" />
            {t("个人资料与安全", "Profile & Security")}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab("system")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                activeTab === "system"
                  ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                  : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              {t("网关系统配置", "Gateway Settings")}
              {isSystemDirty && <span className="h-1.5 w-1.5 rounded-full bg-stone-500 dark:bg-stone-400" />}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: Profile & Security */}
      {activeTab === "profile" && user && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Account Summary + Profile Form */}
          <div className="space-y-6 lg:col-span-7">
            {/* Account Identity & Quota Overview */}
            <SpotlightCard className="p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-base font-bold text-white shadow-xs dark:bg-blue-600">
                    {(user.displayName || user.username).slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{user.displayName}</h2>
                      <Badge variant={user.role === "admin" ? "indigo" : "neutral"}>
                        {user.role === "admin" ? t("超级管理员", "Admin") : t("普通用户", "User")}
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono">@{user.username}</span>
                      <span>·</span>
                      <span>
                        {t("注册于", "Joined")} {formatDateTime(user.createdAt, lang).slice(0, 10)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2 text-right dark:border-slate-700/70 dark:bg-[#181C24]">
                  <div className="text-[11px] text-slate-400">{t("账户调用额度", "Account Quota")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {formatNumber(user.quotaUsed)} /{" "}
                    {user.quotaLimit < 0 ? (
                      <span className="text-sky-700 dark:text-sky-300">{t("无限制", "Unlimited")}</span>
                    ) : (
                      formatQuota(user.quotaLimit, lang)
                    )}
                  </div>
                </div>
              </div>

              {user.quotaLimit >= 0 && (
                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>{t("额度使用进度", "Quota Utilization")}</span>
                    <span className="font-mono tabular-nums">{quotaPct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        quotaPct >= 90 ? "bg-rose-500" : quotaPct >= 70 ? "bg-stone-500" : "bg-blue-600"
                      }`}
                      style={{ width: `${quotaPct}%` }}
                    />
                  </div>
                </div>
              )}
            </SpotlightCard>

            {/* Profile Edit Form */}
            <form
              onSubmit={handleSaveProfile}
              className="space-y-4 rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]"
            >
              <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-700/70">
                <User className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t("基本资料", "Profile Information")}
                </h3>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="sp-username"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {t("登录用户名（不可修改）", "Username (Read-only)")}
                  </label>
                  <input
                    id="sp-username"
                    type="text"
                    disabled
                    value={user.username}
                    className="w-full cursor-not-allowed rounded-xl border border-slate-200/80 bg-slate-100/80 px-3.5 py-2 font-mono text-sm text-slate-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-400"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sp-display"
                    className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {t("显示名称", "Display Name")}
                  </label>
                  <input
                    id="sp-display"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={user.username}
                    className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sp-email"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {t("联系邮箱", "Email Address")}
                </label>
                <input
                  id="sp-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {savingProfile ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {t("保存个人资料", "Save Profile")}
                </button>
              </div>
            </form>
          </div>

          {/* Right: Change Password Card */}
          <div className="lg:col-span-5">
            <form
              onSubmit={handleChangePassword}
              className="space-y-4 rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]"
            >
              <div className="flex items-center justify-between border-b border-slate-200/70 pb-3 dark:border-slate-700/70">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {t("修改登录密码", "Change Password")}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showPwd ? t("隐藏", "Hide") : t("显示", "Show")}
                </button>
              </div>

              <div>
                <label
                  htmlFor="sp-cur-pwd"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {t("当前密码", "Current Password")}
                </label>
                <input
                  id="sp-cur-pwd"
                  type={showPwd ? "text" : "password"}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="sp-new-pwd"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {t("新密码", "New Password")}
                </label>
                <input
                  id="sp-new-pwd"
                  type={showPwd ? "text" : "password"}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t("至少 6 位字符", "At least 6 characters")}
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
                {/* 4-bar strength indicator */}
                {newPassword && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((lvl) => (
                        <div
                          key={lvl}
                          className={`h-1.5 rounded-full transition-colors ${
                            lvl <= strength.score ? strength.barClass : "bg-slate-200 dark:bg-slate-800"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{t("密码强度", "Strength")}</span>
                      <span className="font-medium">{t(strength.labelZh, strength.labelEn)}</span>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="sp-cfm-pwd"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {t("确认新密码", "Confirm New Password")}
                </label>
                <input
                  id="sp-cfm-pwd"
                  type={showPwd ? "text" : "password"}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
                {confirmPassword && confirmPassword !== newPassword && (
                  <p className="mt-1 text-xs text-rose-500">{t("两次输入的密码不一致", "Passwords do not match")}</p>
                )}
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-700 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
                >
                  {savingPassword ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Shield className="h-3.5 w-3.5" />
                  )}
                  {t("更新登录密码", "Update Password")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 2: Admin System Settings */}
      {activeTab === "system" && isAdmin && (
        <div className="space-y-6">
          {loadingSystem || !systemForm ? (
            <div className="space-y-4">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-36 animate-pulse rounded-2xl border border-slate-200/80 bg-white/80 dark:border-slate-700/70 dark:bg-[#1F242E]"
                />
              ))}
            </div>
          ) : (
            <>
              {/* Security Shield Banner Card */}
              <div
                className={`overflow-hidden rounded-2xl border p-5 transition-all ${
                  systemForm.requireApiKeyAuth
                    ? "border-blue-200/90 bg-blue-50/75 dark:border-blue-400/25 dark:bg-[#1F242E]"
                    : "border-stone-300/90 bg-stone-100/85 dark:border-stone-700 dark:bg-[#1F242E]"
                }`}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-xs ${
                        systemForm.requireApiKeyAuth
                          ? "bg-blue-600 text-white"
                          : "bg-stone-600 text-white dark:bg-stone-600"
                      }`}
                    >
                      {systemForm.requireApiKeyAuth ? (
                        <ShieldCheck className="h-6 w-6" />
                      ) : (
                        <ShieldAlert className="h-6 w-6" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {t("强制 API Key 网关鉴权", "Enforce API Key Authentication")}
                        </h2>
                        <Badge variant={systemForm.requireApiKeyAuth ? "emerald" : "amber"} dot>
                          {systemForm.requireApiKeyAuth
                            ? t("网关防护已开启", "Gateway Shield Active")
                            : t("开放无鉴权模式", "Open Unauthenticated Mode")}
                        </Badge>
                      </div>
                      <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {systemForm.requireApiKeyAuth
                          ? t(
                              "已启用零信任 API 网关拦截：所有解码与抓取请求必须携带有效的用户 API Key（Bearer / X-API-Key / clientKey / ?key=），未认证请求将直接返回 HTTP 401 并记入审计日志。",
                              "All solver and scraping endpoints require a valid user API key (Bearer, X-API-Key, clientKey, or ?key=). Unauthenticated calls are rejected with HTTP 401 and logged.",
                            )
                          : t(
                              "警告：当前网关处于开放模式！未携带 API Key 的匿名客户端可直接调用解码与抓取接口（携带有效 Key 时仍会正常计费与限流）。生产环境强烈建议开启。",
                              "Warning: Gateway is in open mode! Anonymous callers without an API key can invoke solver and scrape endpoints directly. Strongly recommended to enable in production.",
                            )}
                      </p>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {t("受保护路由：", "Protected routes:")}
                        </span>
                        {PROTECTED_ENDPOINTS.map((ep) => (
                          <code
                            key={ep}
                            className="rounded-md border border-slate-200/80 bg-white/90 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-300"
                          >
                            {ep}
                          </code>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Large Tactile Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={systemForm.requireApiKeyAuth}
                    onClick={() =>
                      setSystemForm((prev) => (prev ? { ...prev, requireApiKeyAuth: !prev.requireApiKeyAuth } : prev))
                    }
                    className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-4 focus:ring-blue-500/20 ${
                      systemForm.requireApiKeyAuth ? "bg-sky-600 dark:bg-sky-500" : "bg-stone-400 dark:bg-stone-600"
                    }`}
                  >
                    <span
                      className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition-transform ${
                        systemForm.requireApiKeyAuth ? "translate-x-7" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* 2-Column Settings Cards */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Registration & Quotas Card */}
                <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
                  <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-700/70">
                    <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t("注册策略与默认配额", "Registration & Default Quotas")}
                    </h3>
                  </div>

                  {/* Allow Registration Toggle */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-700/70 dark:bg-[#181C24]">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {t("开放新用户自助注册", "Allow Self-Service Registration")}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {t(
                          "关闭后仅超级管理员可在「用户管理」中手动创建新账号。",
                          "When disabled, only admins can create new accounts in Users.",
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={systemForm.allowRegistration}
                      onClick={() =>
                        setSystemForm((prev) => (prev ? { ...prev, allowRegistration: !prev.allowRegistration } : prev))
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                        systemForm.allowRegistration ? "bg-blue-600" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                          systemForm.allowRegistration ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Default User Quota */}
                  <div>
                    <label
                      htmlFor="sys-default-quota"
                      className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {t("新用户默认调用额度 (-1 为无限制)", "Default New User Quota (-1 = Unlimited)")}
                    </label>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {[-1, 500, 1000, 5000, 10000].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setSystemForm((prev) => (prev ? { ...prev, defaultUserQuota: v } : prev))}
                          className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-medium transition ${
                            systemForm.defaultUserQuota === v
                              ? "border-blue-500 bg-blue-50/85 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                              : "border-slate-200/80 bg-white text-slate-600 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-400"
                          }`}
                        >
                          {v === -1 ? t("无限 (-1)", "Unlimited (-1)") : formatNumber(v)}
                        </button>
                      ))}
                    </div>
                    <input
                      id="sys-default-quota"
                      type="number"
                      min={-1}
                      value={systemForm.defaultUserQuota}
                      onChange={(e) =>
                        setSystemForm((prev) => (prev ? { ...prev, defaultUserQuota: Number(e.target.value) } : prev))
                      }
                      className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                    />
                  </div>

                  {/* Default RPM & Max Keys */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="sys-default-rpm"
                        className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        {t("默认单密钥限流 (RPM)", "Default Key Rate Limit (RPM)")}
                      </label>
                      <input
                        id="sys-default-rpm"
                        type="number"
                        min={0}
                        value={systemForm.defaultKeyRpm}
                        onChange={(e) =>
                          setSystemForm((prev) => (prev ? { ...prev, defaultKeyRpm: Number(e.target.value) } : prev))
                        }
                        className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="sys-max-keys"
                        className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        {t("单用户最大密钥数", "Max Keys Per User")}
                      </label>
                      <input
                        id="sys-max-keys"
                        type="number"
                        min={1}
                        max={200}
                        value={systemForm.maxKeysPerUser}
                        onChange={(e) =>
                          setSystemForm((prev) => (prev ? { ...prev, maxKeysPerUser: Number(e.target.value) } : prev))
                        }
                        className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Branding & Announcement Card */}
                <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
                  <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-700/70">
                    <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t("品牌名称与站点公告", "Branding & Announcement")}
                    </h3>
                  </div>

                  <div>
                    <label
                      htmlFor="sys-site-name"
                      className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {t("控制台站点名称", "Console Site Name")}
                    </label>
                    <input
                      id="sys-site-name"
                      type="text"
                      value={systemForm.siteName}
                      onChange={(e) => setSystemForm((prev) => (prev ? { ...prev, siteName: e.target.value } : prev))}
                      placeholder="Trawl API Gateway"
                      className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sys-announcement"
                      className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {t("顶部全局公告栏（留空则隐藏）", "Global Announcement Banner (Empty to hide)")}
                    </label>
                    <textarea
                      id="sys-announcement"
                      rows={3}
                      value={systemForm.announcement}
                      onChange={(e) =>
                        setSystemForm((prev) => (prev ? { ...prev, announcement: e.target.value } : prev))
                      }
                      placeholder={t(
                        "例如：欢迎使用 Trawl 解码网关，支持 Turnstile 与 Cloudflare Clearance，请妥善保管您的 API Key。",
                        "e.g., Welcome to Trawl Solver Gateway. Please keep your API keys confidential.",
                      )}
                      className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                    />
                  </div>

                  {/* Live Announcement Preview */}
                  {systemForm.announcement.trim() && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-400">
                        {t("公告条实时预览", "Live Banner Preview")}
                      </div>
                      <div className="flex items-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/85 px-3.5 py-2 text-xs text-blue-800 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-200">
                        <Megaphone className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        <span className="line-clamp-2">{systemForm.announcement}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Sticky Floating Save Changes Bar */}
              {isSystemDirty && (
                <div className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200/90 bg-white/95 px-5 py-3.5 shadow-lg shadow-slate-900/10 backdrop-blur-md dark:border-blue-400/30 dark:bg-[#1F242E]">
                  <div className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <span className="flex h-2.5 w-2.5 rounded-full bg-stone-500 dark:bg-stone-400" />
                    {t("检测到未保存的网关配置更改", "You have unsaved gateway configuration changes")}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => initialSystem && setSystemForm(initialSystem)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t("还原", "Reset")}
                    </button>
                    <button
                      type="button"
                      disabled={savingSystem}
                      onClick={() => void handleSaveSystem()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      {savingSystem ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      {t("保存并全局生效", "Save & Apply")}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
