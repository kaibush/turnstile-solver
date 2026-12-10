import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Moon,
  Sparkles,
  Sun,
  User,
} from "lucide-react"
import type { FormEvent } from "react"
import { useEffect, useMemo, useState } from "react"
import { BrandMark, EditorialLangSwitch } from "../components/layout/AppShell"
import { useToast } from "../components/ui/Toast"
import { GatewayCanvas } from "../components/whiteboard/GatewayCanvas"
import { ApiError } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import { useTheme } from "../lib/theme"

export interface AuthPageProps {
  initialMode?: "login" | "register"
  onAuthSuccess?: () => void
}

function evaluatePasswordStrength(password: string): {
  score: number
  labelZh: string
  labelEn: string
  labelClass: string
  barColors: [string, string, string, string]
} {
  if (!password) {
    return {
      score: 0,
      labelZh: "未输入",
      labelEn: "Empty",
      labelClass: "text-[#71717A] dark:text-[#A1A1AA]",
      barColors: [
        "bg-slate-200 dark:bg-white/[0.1]",
        "bg-slate-200 dark:bg-white/[0.1]",
        "bg-slate-200 dark:bg-white/[0.1]",
        "bg-slate-200 dark:bg-white/[0.1]",
      ],
    }
  }
  let score = 0
  if (password.length >= 6) score += 1
  if (password.length >= 10) score += 1
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1
  const clamped = Math.max(1, Math.min(4, score))

  const semanticScale: [string, string, string, string] = [
    "bg-rose-500",
    "bg-amber-500",
    "bg-blue-500",
    "bg-emerald-500",
  ]

  if (clamped === 1) {
    return {
      score: 1,
      labelZh: "较弱",
      labelEn: "Weak",
      labelClass: "text-rose-600 dark:text-rose-400",
      barColors: semanticScale,
    }
  }
  if (clamped === 2) {
    return {
      score: 2,
      labelZh: "一般",
      labelEn: "Fair",
      labelClass: "text-amber-600 dark:text-amber-400",
      barColors: semanticScale,
    }
  }
  if (clamped === 3) {
    return {
      score: 3,
      labelZh: "良好",
      labelEn: "Good",
      labelClass: "text-blue-600 dark:text-blue-400",
      barColors: semanticScale,
    }
  }
  return {
    score: 4,
    labelZh: "强密码",
    labelEn: "Strong",
    labelClass: "text-emerald-600 dark:text-emerald-400",
    barColors: semanticScale,
  }
}

export function AuthPage({ initialMode = "login", onAuthSuccess }: AuthPageProps) {
  const { bootstrap, login, register } = useAuth()
  const { lang, setLang, t } = useI18n()
  const { theme, toggleTheme } = useTheme()
  const { toast } = useToast()

  const isFirstSetup = Boolean(bootstrap && !bootstrap.hasUsers)
  const canRegister = isFirstSetup || bootstrap?.allowRegistration !== false
  const shieldOn = bootstrap?.requireApiKeyAuth !== false

  const [mode, setMode] = useState<"login" | "register">(() => {
    if (isFirstSetup) return "register"
    if (initialMode === "register" && canRegister) return "register"
    return "login"
  })

  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [email, setEmail] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isFirstSetup) {
      setMode("register")
    } else if (!canRegister && mode === "register") {
      setMode("login")
    }
  }, [canRegister, isFirstSetup, mode])

  const strength = useMemo(() => evaluatePasswordStrength(password), [password])
  const siteName = bootstrap?.siteName || "Trawl Gateway"

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)

    const trimmedUser = username.trim()
    if (!trimmedUser) {
      setError(t("请输入用户名", "Please enter your username"))
      return
    }
    if (password.length < 6) {
      setError(t("密码长度不能少于 6 位", "Password must be at least 6 characters"))
      return
    }

    setSubmitting(true)
    try {
      if (mode === "register") {
        const created = await register({
          username: trimmedUser,
          password,
          displayName: displayName.trim() || undefined,
          email: email.trim() || undefined,
        })
        toast.success(
          isFirstSetup ? t("超级管理员初始化成功", "Root administrator created") : t("注册成功", "Account created"),
          t(
            `欢迎进入 ${siteName}，${created.displayName || created.username}`,
            `Welcome to ${siteName}, ${created.displayName || created.username}`,
          ),
        )
      } else {
        const loggedIn = await login({
          username: trimmedUser,
          password,
        })
        toast.success(
          t("登录成功", "Welcome back"),
          t(
            `你好，${loggedIn.displayName || loggedIn.username}`,
            `Signed in as ${loggedIn.displayName || loggedIn.username}`,
          ),
        )
      }
      onAuthSuccess?.()
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else if (err instanceof Error) {
        setError(err.message)
      } else {
        setError(t("请求失败，请稍后重试", "Authentication failed, please try again"))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-white lg:flex-row dark:bg-[#111318]">
      {/* Left Balanced Multi-Color Ambient Whiteboard Showcase */}
      <section className="bg-auth-showcase relative hidden flex-col justify-between overflow-hidden border-r border-slate-200/80 p-10 lg:flex lg:w-[55%] xl:px-14 xl:py-11 dark:border-white/[0.08]">
        {/* Top Wordmark & Emerald Shield Status Pill */}
        <div className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9" />
            <div>
              <div className="text-base font-bold tracking-[-0.02em] text-[#18181B] dark:text-[#F4F4F5]">
                {siteName}
              </div>
              <div className="text-xs font-medium text-[#71717A] dark:text-[#A1A1AA]">
                {t("多用户解码与密钥管理网关", "Multi-Tenant Decoding & API Key Gateway")}
              </div>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
              shieldOn
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300"
            }`}
          >
            <span className="relative flex h-2 w-2">
              {shieldOn && (
                <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-500/50" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${shieldOn ? "bg-emerald-500" : "bg-amber-500"}`}
              />
            </span>
            <span>{shieldOn ? t("API Key 防护已开启", "Auth Guard ON") : t("开放模式", "Auth Guard OFF")}</span>
          </span>
        </div>

        {/* Center Headline & Interactive Hero Whiteboard */}
        <div className="relative z-10 my-8 space-y-6">
          <div className="max-w-xl">
            <div className="mb-3 text-[11.5px] font-semibold uppercase tracking-[0.07em] text-blue-600 dark:text-blue-400">
              {t("ARCHITECTURE WHITEBOARD · LIVE TELEMETRY", "ARCHITECTURE WHITEBOARD · LIVE TELEMETRY")}
            </div>
            <h1 className="text-3xl font-bold tracking-[-0.035em] text-[#18181B] xl:text-[40px] xl:leading-[1.16] dark:text-[#F4F4F5]">
              {t("安全可控的解码网关", "Secure, Controllable")}{" "}
              <span className="relative inline-block font-serif italic text-blue-600 dark:text-blue-400">
                {t("控制台", "Studio")}
                <svg
                  viewBox="0 0 110 10"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-1.5 left-0 h-2.5 w-full"
                >
                  <path d="M2 7 Q55 1 108 6" fill="none" stroke="#10B981" strokeWidth="2.6" strokeLinecap="round" />
                </svg>
              </span>
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-[#52525B] xl:text-[14.5px] dark:text-[#A1A1AA]">
              {t(
                "统一纳管多用户 API 密钥、配额与 RPM 限流及 Camoufox 浏览器热池，原生兼容 REST 与 Capsolver 协议。",
                "Unify multi-tenant API keys, quota & RPM guards, and stealth Camoufox browser pools with native REST and Capsolver compatibility.",
              )}
            </p>
          </div>

          <div className="rounded-[22px] border border-slate-200/80 bg-white p-3.5 shadow-[0_12px_32px_-14px_rgba(15,23,42,0.10)] dark:border-white/[0.08] dark:bg-[#1A1D25] dark:shadow-[0_20px_48px_-16px_rgba(0,0,0,0.55)]">
            <GatewayCanvas mode="hero" requireApiKeyAuth={shieldOn} />
          </div>
        </div>

        {/* Bottom 3 Multi-Dot Feature Chips */}
        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white px-3.5 py-2 text-xs font-semibold text-[#3F3F46] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#1A1D25] dark:text-[#E4E4E7]">
            <span className="h-[7px] w-[7px] rounded-full bg-[#2563EB]" />
            <span>{t("多用户密钥隔离", "Multi-User Key Isolation")}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white px-3.5 py-2 text-xs font-semibold text-[#3F3F46] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#1A1D25] dark:text-[#E4E4E7]">
            <span className="h-[7px] w-[7px] rounded-full bg-[#10B981]" />
            <span>{t("配额与 RPM 限流", "Quota & RPM Guard")}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/80 bg-white px-3.5 py-2 text-xs font-semibold text-[#3F3F46] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#1A1D25] dark:text-[#E4E4E7]">
            <span className="h-[7px] w-[7px] rounded-full bg-[#7C3AED]" />
            <span>{t("Capsolver 协议兼容", "Capsolver Protocol Ready")}</span>
          </div>
        </div>
      </section>

      {/* Right Pure White Auth Panel */}
      <section className="relative flex flex-1 flex-col items-center justify-center bg-white px-4 py-10 sm:px-8 dark:bg-[#111318]">
        {/* Top-Right Sliding Lang Knob & Theme Toggle */}
        <div className="absolute top-6 right-6 flex items-center gap-2">
          <EditorialLangSwitch lang={lang} onChange={setLang} />
          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-[#52525B] transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-[#18181B] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:border-white/20 dark:hover:text-[#F4F4F5]"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile Brand Header */}
        <div className="mb-7 flex items-center gap-2.5 lg:hidden">
          <BrandMark className="h-9 w-9" />
          <div>
            <div className="text-base font-bold tracking-[-0.02em] text-[#18181B] dark:text-[#F4F4F5]">{siteName}</div>
            <div className="text-xs text-[#71717A] dark:text-[#A1A1AA]">
              {t("安全可控的解码网关控制台", "Decoding Gateway Console")}
            </div>
          </div>
        </div>

        {/* Crisp Pure White Card */}
        <div className="w-full max-w-[424px] rounded-3xl border border-slate-200/90 bg-white p-6 shadow-[0_20px_50px_-20px_rgba(15,23,42,0.12)] sm:p-8 dark:border-white/[0.09] dark:bg-[#1A1D25] dark:shadow-[0_20px_50px_-16px_rgba(0,0,0,0.6)]">
          {/* First-Time Root Admin Setup Banner */}
          {isFirstSetup && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-violet-200/80 bg-violet-50/75 p-3.5 text-xs text-violet-900 dark:border-violet-400/25 dark:bg-violet-500/15 dark:text-violet-200">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white dark:bg-violet-500">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
              <div className="leading-relaxed">
                <div className="font-semibold text-violet-950 dark:text-violet-100">
                  {t("首次启动初始化", "Initial System Bootstrap")}
                </div>
                <p className="mt-0.5 text-violet-800/90 dark:text-violet-200/90">
                  {t(
                    "注册首个账号将自动成为超级管理员（无限额度），并立即解锁控制台全部能力。",
                    "Register the first account to become Root Administrator with unlimited quota.",
                  )}
                </p>
              </div>
            </div>
          )}

          {/* Header */}
          <div className="mb-5">
            <h2 className="text-[22px] font-bold tracking-[-0.025em] text-[#18181B] dark:text-[#F4F4F5]">
              {mode === "register"
                ? isFirstSetup
                  ? t("初始化管理员账号", "Create Root Admin")
                  : t("创建控制台账号", "Create your account")
                : t("登录控制台", "Sign in to Console")}
            </h2>
            <p className="mt-1 text-[13px] text-[#71717A] dark:text-[#A1A1AA]">
              {mode === "register"
                ? t("配置您的凭证以签发和管理网关 API 密钥", "Set up credentials to issue and monitor API keys")
                : t(
                    "输入账号与密码管理你的 API 密钥与解码日志",
                    "Enter your credentials to manage keys and live telemetry",
                  )}
            </p>
          </div>

          {/* Recessed Segmented Control */}
          {canRegister && (
            <div className="relative mb-6 grid grid-cols-2 rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#222631]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-[9px] bg-white shadow-[0_1px_4px_rgba(15,23,42,0.08)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-[#2C3140] dark:shadow-[0_2px_6px_rgba(0,0,0,0.35)]"
                style={{ transform: mode === "register" ? "translateX(100%)" : "translateX(0%)" }}
              />
              <button
                type="button"
                onClick={() => {
                  setMode("login")
                  setError(null)
                }}
                className={`relative z-[1] py-2 text-[13px] font-semibold transition-colors ${
                  mode === "login"
                    ? "text-[#18181B] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t("登录", "Sign In")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register")
                  setError(null)
                }}
                className={`relative z-[1] py-2 text-[13px] font-semibold transition-colors ${
                  mode === "register"
                    ? "text-[#18181B] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {isFirstSetup ? t("初始化注册", "Setup Admin") : t("注册", "Register")}
              </button>
            </div>
          )}

          {/* Inline Error Banner */}
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-username"
                className="mb-1.5 block text-[12.5px] font-semibold text-[#3F3F46] dark:text-[#D4D4D8]"
              >
                {t("用户名", "Username")}
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#8A8F9B]" />
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={isFirstSetup ? "admin" : t("请输入用户名或邮箱", "Enter username")}
                  className="h-11 w-full rounded-xl border border-slate-200/90 bg-[#F8FAFC] pr-3.5 pl-10 text-sm text-[#18181B] outline-none transition-all placeholder:text-slate-400 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.1] dark:bg-[#111318] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#161920] dark:focus:ring-blue-500/20"
                />
              </div>
            </div>

            {mode === "register" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="mb-1.5 block text-[12.5px] font-semibold text-[#3F3F46] dark:text-[#D4D4D8]"
                  >
                    {t("昵称（可选）", "Display Name")}
                  </label>
                  <div className="relative">
                    <BadgeCheck className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A8F9B]" />
                    <input
                      id="auth-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t("例如：运维负责人", "Optional")}
                      className="h-10 w-full rounded-xl border border-slate-200/90 bg-[#F8FAFC] pr-3 pl-9 text-sm text-[#18181B] outline-none transition-all placeholder:text-slate-400 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.1] dark:bg-[#111318] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#161920] dark:focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1.5 block text-[12.5px] font-semibold text-[#3F3F46] dark:text-[#D4D4D8]"
                  >
                    {t("邮箱（可选）", "Email")}
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A8F9B]" />
                    <input
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ops@example.com"
                      className="h-10 w-full rounded-xl border border-slate-200/90 bg-[#F8FAFC] pr-3 pl-9 text-sm text-[#18181B] outline-none transition-all placeholder:text-slate-400 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.1] dark:bg-[#111318] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#161920] dark:focus:ring-blue-500/20"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-[12.5px] font-semibold text-[#3F3F46] dark:text-[#D4D4D8]"
              >
                {t("密码", "Password")}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#8A8F9B]" />
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("至少 6 位字符", "At least 6 characters")}
                  className="h-11 w-full rounded-xl border border-slate-200/90 bg-[#F8FAFC] pr-10 pl-10 text-sm text-[#18181B] outline-none transition-all placeholder:text-slate-400 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.1] dark:bg-[#111318] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#161920] dark:focus:ring-blue-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#71717A] transition-colors hover:bg-slate-200/60 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {/* Natural Semantic Password Strength Meter on Register */}
              {mode === "register" && password.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((level, index) => (
                      <div
                        key={level}
                        className={`h-1.5 rounded-full transition-all duration-200 ${
                          level <= strength.score ? strength.barColors[index] : "bg-slate-200 dark:bg-white/[0.1]"
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                    <span>{t("密码强度", "Password strength")}</span>
                    <span className={`font-semibold ${strength.labelClass}`}>
                      {lang === "zh" ? strength.labelZh : strength.labelEn}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex h-[46px] w-full items-center justify-center gap-2 rounded-[13px] bg-[#22252D] text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(15,23,42,0.28)] transition-all hover:bg-[#161920] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:shadow-[0_8px_20px_-6px_rgba(0,0,0,0.5)] dark:hover:bg-white"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t("正在提交...", "Please wait...")}</span>
                </>
              ) : (
                <>
                  <span>
                    {mode === "register"
                      ? isFirstSetup
                        ? t("完成初始化并进入控制台", "Initialize Root Admin")
                        : t("立即注册", "Create Account")
                      : t("登录控制台", "Sign In")}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {/* Closed Registration Hint */}
          {bootstrap?.hasUsers && !bootstrap?.allowRegistration && (
            <div className="mt-5 rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2.5 text-center text-xs text-[#52525B] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA]">
              {t(
                "管理员已关闭公开注册，如需账号请联系系统管理员。",
                "Public registration is disabled. Contact your administrator for an account.",
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
