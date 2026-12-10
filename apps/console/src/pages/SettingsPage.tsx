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

const STRENGTH_STEP_CLASSES = ["bg-rose-500", "bg-amber-500", "bg-blue-500", "bg-emerald-500"] as const

const STRENGTH_TEXT_CLASSES = [
  "text-rose-600 dark:text-rose-400",
  "text-amber-600 dark:text-amber-400",
  "text-blue-600 dark:text-blue-400",
  "text-emerald-600 dark:text-emerald-400",
] as const

function passwordStrength(pwd: string): { score: number; labelZh: string; labelEn: string } {
  if (!pwd) return { score: 0, labelZh: "", labelEn: "" }
  let score = 0
  if (pwd.length >= 6) score += 1
  if (pwd.length >= 10) score += 1
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1
  if (/\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score += 1

  if (score <= 1) return { score: 1, labelZh: "较弱", labelEn: "Weak" }
  if (score === 2) return { score: 2, labelZh: "一般", labelEn: "Fair" }
  if (score === 3) return { score: 3, labelZh: "良好", labelEn: "Good" }
  return { score: 4, labelZh: "很强", labelEn: "Strong" }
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
          <h1 className="text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
            {t("个人设置与系统配置", "Settings & Gateway Config")}
          </h1>
          <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">
            {t(
              "维护您的账户资料、修改登录密码，管理员可在此实时开关 API Key 网关防护与全局配额策略。",
              "Manage your account profile, security credentials, and (for admins) global API gateway protection rules.",
            )}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "profile"
                ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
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
                  ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                  : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              {t("网关系统配置", "Gateway Settings")}
              {isSystemDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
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
                  <div
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold ring-1 ring-inset ${
                      user.role === "admin"
                        ? "bg-violet-100 text-violet-800 ring-violet-200/80 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-400/25"
                        : "bg-blue-100 text-blue-800 ring-blue-200/80 dark:bg-blue-500/20 dark:text-blue-200 dark:ring-blue-400/25"
                    }`}
                  >
                    {(user.displayName || user.username).slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">{user.displayName}</h2>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          user.role === "admin"
                            ? "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/15 dark:text-violet-300"
                            : "border-slate-200/80 bg-[#F8F9FB] text-[#52525B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA]"
                        }`}
                      >
                        {user.role === "admin" ? t("超级管理员", "Admin") : t("普通用户", "User")}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[#71717A]">
                      <span className="font-mono">@{user.username}</span>
                      <span>·</span>
                      <span>
                        {t("注册于", "Joined")} {formatDateTime(user.createdAt, lang).slice(0, 10)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2 text-right dark:border-white/[0.08] dark:bg-[#14171F]">
                  <div className="text-[11px] text-[#71717A]">{t("账户调用额度", "Account Quota")}</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                    {formatNumber(user.quotaUsed)} /{" "}
                    {user.quotaLimit < 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400">{t("无限制", "Unlimited")}</span>
                    ) : (
                      formatQuota(user.quotaLimit, lang)
                    )}
                  </div>
                </div>
              </div>

              {user.quotaLimit >= 0 && (
                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-between text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    <span>{t("额度使用进度", "Quota Utilization")}</span>
                    <span className="font-mono tabular-nums">{quotaPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        quotaPct >= 95
                          ? "bg-rose-500"
                          : quotaPct >= 80
                            ? "bg-amber-500"
                            : "bg-gradient-to-r from-blue-500 to-emerald-500"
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
              className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1A1D25]"
            >
              <div className="flex items-center gap-2 border-b border-slate-200/80 pb-3 dark:border-white/[0.08]">
                <User className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {t("基本资料", "Profile Information")}
                </h3>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="sp-username"
                    className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                  >
                    {t("登录用户名（不可修改）", "Username (Read-only)")}
                  </label>
                  <input
                    id="sp-username"
                    type="text"
                    disabled
                    value={user.username}
                    className="w-full cursor-not-allowed rounded-xl border border-slate-200/80 bg-[#F1F2F6] px-3.5 py-2 font-mono text-sm text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sp-display"
                    className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                  >
                    {t("显示名称", "Display Name")}
                  </label>
                  <input
                    id="sp-display"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={user.username}
                    className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sp-email"
                  className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                >
                  {t("联系邮箱", "Email Address")}
                </label>
                <input
                  id="sp-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-xs font-semibold text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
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
              className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1A1D25]"
            >
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3 dark:border-white/[0.08]">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {t("修改登录密码", "Change Password")}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-[#71717A] transition hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                >
                  {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showPwd ? t("隐藏", "Hide") : t("显示", "Show")}
                </button>
              </div>

              <div>
                <label
                  htmlFor="sp-cur-pwd"
                  className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="sp-new-pwd"
                  className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
                {/* 4-step natural color strength progression */}
                {newPassword && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((lvl) => (
                        <div
                          key={lvl}
                          className={`h-1.5 rounded-full transition-colors ${
                            lvl <= strength.score ? STRENGTH_STEP_CLASSES[lvl - 1] : "bg-slate-100 dark:bg-white/10"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex justify-between text-[11px] text-[#71717A]">
                      <span>{t("密码强度", "Strength")}</span>
                      <span className={`font-medium ${STRENGTH_TEXT_CLASSES[Math.max(0, strength.score - 1)]}`}>
                        {t(strength.labelZh, strength.labelEn)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="sp-cfm-pwd"
                  className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
                {confirmPassword && confirmPassword !== newPassword && (
                  <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                    {t("两次输入的密码不一致", "Passwords do not match")}
                  </p>
                )}
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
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
                  className="h-36 animate-pulse rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D25]"
                />
              ))}
            </div>
          ) : (
            <>
              {/* Security Shield Fresh Emerald (ON) vs Warm Amber (OFF) Banner */}
              <div
                className={`overflow-hidden rounded-2xl border p-5 transition-all ${
                  systemForm.requireApiKeyAuth
                    ? "border-emerald-200/80 bg-emerald-50/80 text-emerald-950 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-100"
                    : "border-amber-200/80 bg-amber-50/85 text-amber-950 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-100"
                }`}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-xs ${
                        systemForm.requireApiKeyAuth ? "bg-emerald-500 text-white" : "bg-amber-500 text-white"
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
                        <h2 className="text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          {t("强制 API Key 网关鉴权", "Enforce API Key Authentication")}
                        </h2>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                            systemForm.requireApiKeyAuth
                              ? "border-emerald-200 bg-white/85 text-emerald-700 dark:border-emerald-500/30 dark:bg-[#14171F]/80 dark:text-emerald-300"
                              : "border-amber-200 bg-white/85 text-amber-700 dark:border-amber-500/30 dark:bg-[#14171F]/80 dark:text-amber-300"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              systemForm.requireApiKeyAuth ? "bg-emerald-500" : "bg-amber-500"
                            }`}
                          />
                          {systemForm.requireApiKeyAuth
                            ? t("网关防护已开启", "Gateway Shield Active")
                            : t("开放无鉴权模式", "Open Unauthenticated Mode")}
                        </span>
                      </div>
                      <p
                        className={`mt-1.5 max-w-2xl text-xs leading-relaxed ${
                          systemForm.requireApiKeyAuth
                            ? "text-emerald-900/80 dark:text-emerald-200/85"
                            : "text-amber-900/80 dark:text-amber-200/85"
                        }`}
                      >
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
                        <span
                          className={`text-[11px] font-medium ${
                            systemForm.requireApiKeyAuth
                              ? "text-emerald-800/80 dark:text-emerald-300/80"
                              : "text-amber-800/80 dark:text-amber-300/80"
                          }`}
                        >
                          {t("受保护路由：", "Protected routes:")}
                        </span>
                        {PROTECTED_ENDPOINTS.map((ep) => (
                          <code
                            key={ep}
                            className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] ${
                              systemForm.requireApiKeyAuth
                                ? "border-emerald-200/90 bg-white/80 text-emerald-800 dark:border-emerald-500/25 dark:bg-[#14171F]/70 dark:text-emerald-300"
                                : "border-amber-200/90 bg-white/80 text-amber-800 dark:border-amber-500/25 dark:bg-[#14171F]/70 dark:text-amber-300"
                            }`}
                          >
                            {ep}
                          </code>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Large Fresh Emerald Tactile Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={systemForm.requireApiKeyAuth}
                    onClick={() =>
                      setSystemForm((prev) => (prev ? { ...prev, requireApiKeyAuth: !prev.requireApiKeyAuth } : prev))
                    }
                    className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 ${
                      systemForm.requireApiKeyAuth
                        ? "bg-emerald-500 focus:ring-emerald-500/30"
                        : "bg-slate-200 focus:ring-amber-500/30 dark:bg-slate-700"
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
                <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-2 border-b border-slate-200/80 pb-3 dark:border-white/[0.08]">
                    <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      {t("注册策略与默认配额", "Registration & Default Quotas")}
                    </h3>
                  </div>

                  {/* Allow Registration Toggle */}
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-[#F8F9FB] p-3.5 dark:border-white/[0.08] dark:bg-[#14171F]">
                    <div>
                      <div className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {t("开放新用户自助注册", "Allow Self-Service Registration")}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#71717A]">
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
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/25 ${
                        systemForm.allowRegistration ? "bg-emerald-500" : "bg-slate-200 dark:bg-slate-700"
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
                      className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                              ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                              : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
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
                      className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                    />
                  </div>

                  {/* Default RPM & Max Keys */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="sys-default-rpm"
                        className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                      >
                        {t("默认单密钥限流 (RPM)", "Default Key Rate Limit (RPM)")}
                      </label>
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {[
                          { label: "300", value: 300 },
                          { label: "600", value: 600 },
                          { label: "1,200", value: 1200 },
                          { label: t("不限 (0)", "Unlimited (0)"), value: 0 },
                        ].map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() =>
                              setSystemForm((prev) => (prev ? { ...prev, defaultKeyRpm: preset.value } : prev))
                            }
                            className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-medium transition ${
                              systemForm.defaultKeyRpm === preset.value
                                ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                                : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <input
                        id="sys-default-rpm"
                        type="number"
                        min={0}
                        value={systemForm.defaultKeyRpm}
                        onChange={(e) =>
                          setSystemForm((prev) => (prev ? { ...prev, defaultKeyRpm: Number(e.target.value) } : prev))
                        }
                        className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                      />
                      <p className="mt-1.5 text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                        {t(
                          "填 0 表示不限速；异步轮询结果接口不计入 RPM 限流。",
                          "0 means unlimited; task result polling endpoints do not consume RPM.",
                        )}
                      </p>
                    </div>
                    <div>
                      <label
                        htmlFor="sys-max-keys"
                        className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                        className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                      />
                    </div>
                  </div>
                </div>

                {/* Branding & Announcement Card */}
                <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#1A1D25]">
                  <div className="flex items-center gap-2 border-b border-slate-200/80 pb-3 dark:border-white/[0.08]">
                    <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                    <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      {t("品牌名称与站点公告", "Branding & Announcement")}
                    </h3>
                  </div>

                  <div>
                    <label
                      htmlFor="sys-site-name"
                      className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                    >
                      {t("控制台站点名称", "Console Site Name")}
                    </label>
                    <input
                      id="sys-site-name"
                      type="text"
                      value={systemForm.siteName}
                      onChange={(e) => setSystemForm((prev) => (prev ? { ...prev, siteName: e.target.value } : prev))}
                      placeholder="Trawl API Gateway"
                      className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sys-announcement"
                      className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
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
                      className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-sm text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                    />
                  </div>

                  {/* Live Announcement Preview */}
                  {systemForm.announcement.trim() && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#71717A]">
                        {t("公告条实时预览", "Live Banner Preview")}
                      </div>
                      <div className="flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-200">
                        <Megaphone className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="line-clamp-2">{systemForm.announcement}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Sticky Floating Save Changes Bar */}
              {isSystemDirty && (
                <div className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/95 px-5 py-3.5 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.14)] backdrop-blur-md dark:border-white/12 dark:bg-[#1A1D25]/95">
                  <div className="flex items-center gap-2.5 text-xs font-medium text-[#18181B] dark:text-[#F4F4F5]">
                    <span className="flex h-2 w-2 animate-pulse rounded-full bg-amber-500" />
                    {t("检测到未保存的网关配置更改", "You have unsaved gateway configuration changes")}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => initialSystem && setSystemForm(initialSystem)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3.5 py-1.5 text-xs font-medium text-[#52525B] transition hover:bg-[#F8F9FB] hover:text-[#18181B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t("还原", "Reset")}
                    </button>
                    <button
                      type="button"
                      disabled={savingSystem}
                      onClick={() => void handleSaveSystem()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-1.5 text-xs font-semibold text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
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
