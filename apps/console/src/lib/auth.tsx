import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react"
import type { BootstrapStatus, PublicUser } from "../types/api"
import { api, getStoredToken, type LoginPayload, type RegisterPayload, setStoredToken, UNAUTHORIZED_EVENT } from "./api"

interface AuthContextValue {
  user: PublicUser | null
  token: string | null
  loading: boolean
  bootstrap: BootstrapStatus | null
  login: (payload: LoginPayload) => Promise<PublicUser>
  register: (payload: RegisterPayload) => Promise<PublicUser>
  logout: () => void
  refreshUser: () => Promise<PublicUser | null>
  refreshBootstrap: () => Promise<BootstrapStatus | null>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getStoredToken())
  const [user, setUser] = useState<PublicUser | null>(null)
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null)
  const [loading, setLoading] = useState(true)

  const refreshBootstrap = useCallback(async (): Promise<BootstrapStatus | null> => {
    try {
      const status = await api.bootstrapStatus()
      setBootstrap(status)
      if (status.siteName && typeof document !== "undefined") {
        document.title = `${status.siteName} · Console`
      }
      return status
    } catch {
      return null
    }
  }, [])

  const refreshUser = useCallback(async (): Promise<PublicUser | null> => {
    const currentToken = getStoredToken()
    if (!currentToken) {
      setUser(null)
      setToken(null)
      return null
    }
    try {
      const me = await api.me()
      setUser(me)
      setToken(currentToken)
      return me
    } catch {
      setStoredToken(null)
      setToken(null)
      setUser(null)
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        await Promise.all([refreshBootstrap(), refreshUser()])
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshBootstrap, refreshUser])

  useEffect(() => {
    const handleUnauthorized = () => {
      setStoredToken(null)
      setToken(null)
      setUser(null)
    }
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
  }, [])

  const login = useCallback(
    async (payload: LoginPayload): Promise<PublicUser> => {
      const res = await api.login(payload)
      setStoredToken(res.token)
      setToken(res.token)
      setUser(res.user)
      void refreshBootstrap()
      return res.user
    },
    [refreshBootstrap],
  )

  const register = useCallback(
    async (payload: RegisterPayload): Promise<PublicUser> => {
      const res = await api.register(payload)
      setStoredToken(res.token)
      setToken(res.token)
      setUser(res.user)
      void refreshBootstrap()
      return res.user
    },
    [refreshBootstrap],
  )

  const logout = useCallback(() => {
    setStoredToken(null)
    setToken(null)
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      bootstrap,
      login,
      register,
      logout,
      refreshUser,
      refreshBootstrap,
    }),
    [user, token, loading, bootstrap, login, register, logout, refreshUser, refreshBootstrap],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return ctx
}
