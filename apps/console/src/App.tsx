import { useCallback, useEffect, useState } from "react"
import { AppShell, BrandMark } from "./components/layout/AppShell"
import { ToastProvider } from "./components/ui/Toast"
import { AuthProvider, useAuth } from "./lib/auth"
import { I18nProvider, useI18n } from "./lib/i18n"
import { ThemeProvider } from "./lib/theme"
import { ApiKeysPage } from "./pages/ApiKeysPage"
import { AuthPage } from "./pages/AuthPage"
import { DashboardPage } from "./pages/DashboardPage"
import { DocsPage } from "./pages/DocsPage"
import { LogsPage } from "./pages/LogsPage"
import { PlaygroundPage } from "./pages/PlaygroundPage"
import { SettingsPage } from "./pages/SettingsPage"
import { UsersPage } from "./pages/UsersPage"

const VALID_ROUTES = new Set([
  "dashboard",
  "keys",
  "playground",
  "logs",
  "docs",
  "users",
  "settings",
  "login",
  "register",
])

const ADMIN_ROUTES = new Set(["users"])

function parseHashRoute(): string {
  if (typeof window === "undefined") return "dashboard"
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0].trim().toLowerCase()
  if (VALID_ROUTES.has(raw)) return raw
  return "dashboard"
}

function setHashRoute(route: string) {
  if (typeof window === "undefined") return
  const target = `#/${route}`
  if (window.location.hash !== target) {
    window.location.hash = target
  }
}

function ConsoleRouter() {
  const { user, loading, bootstrap } = useAuth()
  const { t } = useI18n()
  const [route, setRoute] = useState<string>(() => parseHashRoute())

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute())
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  const navigate = useCallback((next: string) => {
    const normalized = VALID_ROUTES.has(next) ? next : "dashboard"
    setRoute(normalized)
    setHashRoute(normalized)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [])

  const isAdmin = user?.role === "admin"

  useEffect(() => {
    if (loading) return
    if (!user) {
      if (route !== "login" && route !== "register") {
        const defaultAuthRoute = bootstrap && !bootstrap.hasUsers ? "register" : "login"
        setRoute(defaultAuthRoute)
        setHashRoute(defaultAuthRoute)
      }
      return
    }
    if (route === "login" || route === "register") {
      setRoute("dashboard")
      setHashRoute("dashboard")
      return
    }
    if (ADMIN_ROUTES.has(route) && !isAdmin) {
      setRoute("dashboard")
      setHashRoute("dashboard")
    }
  }, [bootstrap, isAdmin, loading, route, user])

  if (loading) {
    return (
      <div className="bg-whiteboard-grid flex min-h-screen flex-col items-center justify-center px-4">
        <div className="relative flex items-center justify-center">
          <span className="animate-pulse-ring absolute h-16 w-16 rounded-2xl bg-[#17181A]/15 dark:bg-white/15" />
          <BrandMark className="relative h-12 w-12 shadow-[0_6px_20px_rgba(23,24,26,0.16)]" />
        </div>
        <div className="mt-5 text-sm font-semibold tracking-[-0.015em] text-[#17181A] dark:text-[#F3F2EE]">
          {bootstrap?.siteName || "Trawl Gateway"}
        </div>
        <p className="mt-1 text-xs text-[#73726D] dark:text-[#8E8D87]">
          {t("正在加载控制台环境...", "Initializing console workspace...")}
        </p>
      </div>
    )
  }

  if (!user) {
    return (
      <AuthPage initialMode={route === "register" ? "register" : "login"} onAuthSuccess={() => navigate("dashboard")} />
    )
  }

  const activeRoute =
    route === "login" || route === "register" || (ADMIN_ROUTES.has(route) && !isAdmin) ? "dashboard" : route

  const renderPage = () => {
    switch (activeRoute) {
      case "keys":
        return <ApiKeysPage />
      case "playground":
        return <PlaygroundPage />
      case "logs":
        return <LogsPage />
      case "docs":
        return <DocsPage />
      case "users":
        return <UsersPage />
      case "settings":
        return <SettingsPage />
      default:
        return <DashboardPage onNavigate={navigate} />
    }
  }

  return (
    <AppShell route={activeRoute} onNavigate={navigate}>
      {renderPage()}
    </AppShell>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider>
          <AuthProvider>
            <ConsoleRouter />
          </AuthProvider>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  )
}

export default App
