import {
  AlertCircle,
  ArrowRight,
  BadgeCheck,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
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
  barColors: [string, string, string, string]
} {
  if (!password) {
    return {
      score: 0,
      labelZh: "未输入",
      labelEn: "Empty",
      barColors: [
        "bg-[#E3E2DD] dark:bg-white/[0.1]",
        "bg-[#E3E2DD] dark:bg-white/[0.1]",
        "bg-[#E3E2DD] dark:bg-white/[0.1]",
        "bg-[#E3E2DD] dark:bg-white/[0.1]",
      ],
    }
  }
  let score = 0
  if (password.length >= 6) score += 1
  if (password.length >= 10) score += 1
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1
  const clamped = Math.max(1, Math.min(4, score))

  const monochromeScale: [string, string, string, string] = [
    "bg-[#CFCEC8] dark:bg-[#52535A]",
    "bg-[#A3A29C] dark:bg-[#7A7974]",
    "bg-[#767570] dark:bg-[#A8A7A1]",
    "bg-[#4D4D4A] dark:bg-[#D9D8D3]",
  ]

  if (clamped === 1) return { score: 1, labelZh: "较弱", labelEn: "Weak", barColors: monochromeScale }
  if (clamped === 2) return { score: 2, labelZh: "一般", labelEn: "Fair", barColors: monochromeScale }
  if (clamped === 3) return { score: 3, labelZh: "良好", labelEn: "Good", barColors: monochromeScale }
  return { score: 4, labelZh: "强密码", labelEn: "Strong", barColors: monochromeScale }
}

export function AuthPage({ initialMode = "login", onAuthSuccess }: AuthPageProps) {
  const { bootstrap, login, register } = useAuth()
  const { lang, setLang, t } = useI18n()
  const { theme, toggleTheme } = useTheme()
  const { toast } = useToast()

  const isFirstSetup = Boolean(bootstrap && !bootstrap.hasUsers)
  const canRegister = isFirstSetup || bootstrap?.allowRegistration !== false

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
    <div className="flex min-h-screen w-full flex-col bg-[#F5F5F3] lg:flex-row dark:bg-[#26272A]">
      {/* Left Gallery Whiteboard Showcase */}
      <section className="bg-whiteboard-grid relative hidden flex-col justify-between overflow-hidden border-r border-[#4D4D4A]/[0.11] p-10 lg:flex lg:w-[54%] xl:p-14 dark:border-white/[0.1]">
        {/* Top Wordmark & Edition Stamp */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandMark className="h-10 w-10" />
            <div>
              <div className="text-base font-bold tracking-[-0.02em] text-[#333330] dark:text-[#ECEBE7]">
                {siteName}
              </div>
              <div className="text-xs font-medium text-[#62625D] dark:text-[#B4B3AD]">
                {t("企业级解码与反检测网关", "Enterprise Decoding & Anti-Detect Gateway")}
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#4D4D4A]/[0.12] bg-white/90 px-3 py-1 font-mono text-[11px] font-medium tracking-[0.04em] text-[#333330] shadow-[0_1px_3px_rgba(77,77,74,0.05)] dark:border-white/[0.1] dark:bg-[#303135]/90 dark:text-[#ECEBE7]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4D4D4A] dark:bg-[#D9D8D3]" />
            <span>CONSOLE V2.0</span>
          </span>
        </div>

        {/* Center Editorial Headline & Interactive Hero Whiteboard */}
        <div className="relative z-10 my-8 space-y-6">
          <div className="max-w-xl">
            <div className="mb-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8A84] dark:text-[#8B8A84]">
              {t("架构白板 · 实时遥测", "ARCHITECTURE SPECIMEN · LIVE TELEMETRY")}
            </div>
            <h1 className="text-3xl font-bold tracking-[-0.035em] text-[#333330] xl:text-[40px] xl:leading-[1.12] dark:text-[#ECEBE7]">
              {t("安全可控的解码网关", "Secure, Controllable")}{" "}
              <span className="font-normal italic text-[#62625D] dark:text-[#B4B3AD]">
                {t("控制台", "Gateway Studio")}
              </span>
            </h1>
            <p className="mt-3.5 text-sm leading-relaxed text-[#62625D] xl:text-[15px] dark:text-[#B4B3AD]">
              {t(
                "统一纳管多用户 API 密钥、配额限流与 Camoufox 浏览器热池，提供实时拓扑遥测与 Capsolver 协议兼容。",
                "Unify multi-tenant API keys, quota & RPM guards, and stealth Camoufox browser pools with live topology telemetry.",
              )}
            </p>
          </div>

          <div className="rounded-2xl shadow-[0_0_0_1px_rgba(77,77,74,0.08),0_16px_40px_-16px_rgba(77,77,74,0.12)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_20px_48px_-16px_rgba(24,25,28,0.48)]">
            <GatewayCanvas mode="hero" requireApiKeyAuth={bootstrap?.requireApiKeyAuth ?? true} />
          </div>
        </div>

        {/* Bottom 3 Minimal Hairline Feature Pills */}
        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#4D4D4A]/[0.11] bg-white/90 px-3.5 py-2 text-xs font-medium text-[#333330] backdrop-blur-md dark:border-white/[0.1] dark:bg-[#303135]/90 dark:text-[#ECEBE7]">
            <KeyRound className="h-3.5 w-3.5 text-[#62625D] dark:text-[#B4B3AD]" />
            <span>{t("多用户密钥隔离", "Multi-User Key Isolation")}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#4D4D4A]/[0.11] bg-white/90 px-3.5 py-2 text-xs font-medium text-[#333330] backdrop-blur-md dark:border-white/[0.1] dark:bg-[#303135]/90 dark:text-[#ECEBE7]">
            <Gauge className="h-3.5 w-3.5 text-[#62625D] dark:text-[#B4B3AD]" />
            <span>{t("配额与 RPM 限流", "Quota & RPM Guard")}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#4D4D4A]/[0.11] bg-white/90 px-3.5 py-2 text-xs font-medium text-[#333330] backdrop-blur-md dark:border-white/[0.1] dark:bg-[#303135]/90 dark:text-[#ECEBE7]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#62625D] dark:text-[#B4B3AD]" />
            <span>{t("Capsolver / Turnstile 兼容", "Capsolver / Turnstile Ready")}</span>
          </div>
        </div>
      </section>

      {/* Right Sculptural Auth Panel */}
      <section className="relative flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-8">
        {/* Top-Right Sliding Lang Knob & Theme Toggle */}
        <div className="absolute top-5 right-5 flex items-center gap-2">
          <EditorialLangSwitch lang={lang} onChange={setLang} />
          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#4D4D4A]/[0.11] bg-white text-[#62625D] transition-colors hover:border-[#4D4D4A]/25 hover:text-[#333330] dark:border-white/[0.1] dark:bg-[#303135] dark:text-[#B4B3AD] dark:hover:border-white/25 dark:hover:text-[#ECEBE7]"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4 text-[#ECEBE7]" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile Brand Header */}
        <div className="mb-7 flex items-center gap-2.5 lg:hidden">
          <BrandMark className="h-9 w-9" />
          <div>
            <div className="text-base font-bold tracking-[-0.02em] text-[#333330] dark:text-[#ECEBE7]">{siteName}</div>
            <div className="text-xs text-[#62625D] dark:text-[#B4B3AD]">
              {t("安全可控的解码网关控制台", "Decoding Gateway Console")}
            </div>
          </div>
        </div>

        {/* Sculptural White Card */}
        <div className="w-full max-w-[436px] rounded-2xl bg-white p-6 shadow-[0_0_0_1px_rgba(77,77,74,0.09),0_12px_36px_rgba(77,77,74,0.07)] sm:p-8 dark:bg-[#303135] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_20px_48px_-12px_rgba(24,25,28,0.48)]">
          {/* First-Time Root Admin Setup Banner */}
          {isFirstSetup && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-[#4D4D4A]/[0.11] bg-[#ECECE9] p-3.5 text-xs text-[#62625D] dark:border-white/[0.1] dark:bg-[#393A3F] dark:text-[#B4B3AD]">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#4D4D4A] text-white dark:bg-[#D9D8D3] dark:text-[#2D2D2A]">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
              <div className="leading-relaxed">
                <div className="font-semibold text-[#333330] dark:text-[#ECEBE7]">
                  {t("首次启动初始化", "Initial System Bootstrap")}
                </div>
                <p className="mt-0.5">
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
            <h2 className="text-xl font-bold tracking-[-0.025em] text-[#333330] dark:text-[#ECEBE7]">
              {mode === "register"
                ? isFirstSetup
                  ? t("初始化管理员账号", "Create Root Admin")
                  : t("创建控制台账号", "Create your account")
                : t("登录控制台", "Sign in to Console")}
            </h2>
            <p className="mt-1 text-xs text-[#62625D] dark:text-[#B4B3AD]">
              {mode === "register"
                ? t("配置您的凭证以签发和管理网关 API 密钥", "Set up credentials to issue and monitor API keys")
                : t("输入账号密码以访问实时拓扑与密钥管理", "Enter your credentials to manage keys and live telemetry")}
            </p>
          </div>

          {/* Recessed Silver Sliding Segmented Control */}
          {canRegister && (
            <div className="relative mb-6 grid grid-cols-2 rounded-xl bg-[#4D4D4A]/[0.065] p-1 dark:bg-white/[0.08]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-[9px] bg-white shadow-[0_0_0_1px_rgba(77,77,74,0.07),0_1px_4px_rgba(77,77,74,0.08)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-[#393A3F] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.1),0_2px_6px_rgba(24,25,28,0.3)]"
                style={{ transform: mode === "register" ? "translateX(100%)" : "translateX(0%)" }}
              />
              <button
                type="button"
                onClick={() => {
                  setMode("login")
                  setError(null)
                }}
                className={`relative z-[1] py-2 text-xs font-semibold transition-colors ${
                  mode === "login"
                    ? "text-[#333330] dark:text-[#ECEBE7]"
                    : "text-[#8B8A84] hover:text-[#333330] dark:text-[#8B8A84] dark:hover:text-[#ECEBE7]"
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
                className={`relative z-[1] py-2 text-xs font-semibold transition-colors ${
                  mode === "register"
                    ? "text-[#333330] dark:text-[#ECEBE7]"
                    : "text-[#8B8A84] hover:text-[#333330] dark:text-[#8B8A84] dark:hover:text-[#ECEBE7]"
                }`}
              >
                {isFirstSetup ? t("初始化注册", "Setup Admin") : t("注册", "Register")}
              </button>
            </div>
          )}

          {/* Inline Error Banner (Soft Dusty Rose) */}
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#E8CACA] bg-[#F9EFEF] px-3.5 py-2.5 text-xs text-[#A65050] dark:border-[#5E4347] dark:bg-[#3D2E30] dark:text-[#E5A0A0]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-username"
                className="mb-1.5 block text-xs font-medium text-[#62625D] dark:text-[#B4B3AD]"
              >
                {t("用户名", "Username")}
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#8B8A84]" />
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={isFirstSetup ? "admin" : t("请输入用户名", "Enter username")}
                  className="h-11 w-full rounded-xl border border-[#4D4D4A]/[0.15] bg-white pr-3.5 pl-10 text-sm text-[#333330] outline-none transition-all placeholder:text-[#8B8A84] focus:border-[#4D4D4A]/45 focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.12] dark:bg-[#26272A] dark:text-[#ECEBE7] dark:placeholder:text-[#706F6A] dark:focus:border-white/35 dark:focus:ring-white/12"
                />
              </div>
            </div>

            {mode === "register" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="mb-1.5 block text-xs font-medium text-[#62625D] dark:text-[#B4B3AD]"
                  >
                    {t("昵称（可选）", "Display Name")}
                  </label>
                  <div className="relative">
                    <BadgeCheck className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8B8A84]" />
                    <input
                      id="auth-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t("例如：运维负责人", "Optional")}
                      className="h-10 w-full rounded-xl border border-[#4D4D4A]/[0.15] bg-white pr-3 pl-9 text-sm text-[#333330] outline-none transition-all placeholder:text-[#8B8A84] focus:border-[#4D4D4A]/45 focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.12] dark:bg-[#26272A] dark:text-[#ECEBE7] dark:placeholder:text-[#706F6A] dark:focus:border-white/35 dark:focus:ring-white/12"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1.5 block text-xs font-medium text-[#62625D] dark:text-[#B4B3AD]"
                  >
                    {t("邮箱（可选）", "Email")}
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8B8A84]" />
                    <input
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ops@example.com"
                      className="h-10 w-full rounded-xl border border-[#4D4D4A]/[0.15] bg-white pr-3 pl-9 text-sm text-[#333330] outline-none transition-all placeholder:text-[#8B8A84] focus:border-[#4D4D4A]/45 focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.12] dark:bg-[#26272A] dark:text-[#ECEBE7] dark:placeholder:text-[#706F6A] dark:focus:border-white/35 dark:focus:ring-white/12"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-medium text-[#62625D] dark:text-[#B4B3AD]"
              >
                {t("密码", "Password")}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#8B8A84]" />
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("至少 6 位字符", "At least 6 characters")}
                  className="h-11 w-full rounded-xl border border-[#4D4D4A]/[0.15] bg-white pr-10 pl-10 text-sm text-[#333330] outline-none transition-all placeholder:text-[#8B8A84] focus:border-[#4D4D4A]/45 focus:ring-2 focus:ring-[#4D4D4A]/12 dark:border-white/[0.12] dark:bg-[#26272A] dark:text-[#ECEBE7] dark:placeholder:text-[#706F6A] dark:focus:border-white/35 dark:focus:ring-white/12"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#8B8A84] transition-colors hover:bg-[#4D4D4A]/[0.065] hover:text-[#333330] dark:hover:bg-white/[0.08] dark:hover:text-[#ECEBE7]"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {/* Silver-Mist Password Strength Meter on Register */}
              {mode === "register" && password.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((level, index) => (
                      <div
                        key={level}
                        className={`h-1.5 rounded-full transition-all duration-200 ${
                          level <= strength.score ? strength.barColors[index] : "bg-[#E6E5E0] dark:bg-white/[0.1]"
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#62625D] dark:text-[#B4B3AD]">
                    <span>{t("密码强度", "Password strength")}</span>
                    <span className="font-semibold text-[#333330] dark:text-[#ECEBE7]">
                      {lang === "zh" ? strength.labelZh : strength.labelEn}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4D4D4A] text-sm font-semibold text-white transition-all hover:bg-[#3F3F3C] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#D9D8D3] dark:text-[#2D2D2A] dark:hover:bg-[#E7E6E2]"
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
            <div className="mt-5 rounded-xl border border-[#4D4D4A]/[0.11] bg-[#ECECE9] px-3.5 py-2.5 text-center text-xs text-[#62625D] dark:border-white/[0.1] dark:bg-[#26272A] dark:text-[#B4B3AD]">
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
