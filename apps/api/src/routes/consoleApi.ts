import type { PoolStats } from "@trawl/types"
import { Elysia } from "elysia"
import pkg from "../../package.json"
import { type AuthStore, authenticateSession, authStore, type UsageOutcome } from "../auth"
import { startTime } from "../config"
import { getPool } from "../deps"
import { metrics } from "../metrics"

const VALID_OUTCOMES: readonly UsageOutcome[] = [
  "success",
  "error",
  "auth_denied",
  "rate_limited",
  "quota_exceeded",
] as const

const RANGE_MINUTES: Record<string, number> = {
  "15m": 15,
  "1h": 60,
  "6h": 360,
  "24h": 1440,
  "7d": 10_080,
  "30d": 43_200,
}

function resolveMinutes(minutesParam: unknown, rangeParam: unknown, fallback?: number): number | undefined {
  if (minutesParam !== undefined && minutesParam !== "") {
    const parsed = Number(minutesParam)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  if (typeof rangeParam === "string" && rangeParam in RANGE_MINUTES) {
    return RANGE_MINUTES[rangeParam]
  }
  return fallback
}

export interface ConsoleSystemInfo {
  version: string
  uptimeSeconds: number
  requireApiKeyAuth: boolean
  siteName: string
  announcement: string
  pool: PoolStats | null
  browserPoolReady: boolean
  browserPoolSize: number
  browserPoolAvailable: number
  browserPoolBusy: number
  activeSolverTasks: number
}

function defaultSystemInfo(store: AuthStore): ConsoleSystemInfo {
  const settings = store.getSettings()
  const pool = getPool()?.getStats() ?? null
  const activeSolverTasks = metrics.history(1).active.filter((request) => request.source === "solver").length
  return {
    version: pkg.version,
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    requireApiKeyAuth: settings.requireApiKeyAuth,
    siteName: settings.siteName,
    announcement: settings.announcement,
    pool,
    browserPoolReady: Boolean(pool && (pool.live > 0 || (pool.sleeping ?? 0) > 0)),
    browserPoolSize: pool?.total ?? 0,
    browserPoolAvailable: pool?.available ?? 0,
    browserPoolBusy: pool?.busy ?? 0,
    activeSolverTasks,
  }
}

export function consoleApiRoute(
  store: AuthStore = authStore,
  systemInfo: () => Partial<ConsoleSystemInfo> = () => defaultSystemInfo(store),
) {
  return new Elysia()
    .get("/api/console/overview", ({ request, query, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const isAdmin = user.role === "admin"
      const requestedScope =
        query.scope === "all"
          ? "all"
          : query.scope === "mine" || query.scope === "personal"
            ? "mine"
            : isAdmin
              ? "all"
              : "mine"
      const scope: "mine" | "all" = isAdmin ? requestedScope : "mine"
      const minutes = resolveMinutes(query.minutes, query.range, 1440) ?? 1440

      const overview = store.getOverview({
        userId: user.id,
        isAdmin,
        scope,
        minutes,
      })

      const merged = {
        ...defaultSystemInfo(store),
        ...systemInfo(),
      }
      const pool = merged.pool
      const system: ConsoleSystemInfo = {
        ...merged,
        browserPoolReady: merged.browserPoolReady || Boolean(pool && (pool.live > 0 || (pool.sleeping ?? 0) > 0)),
        browserPoolSize: merged.browserPoolSize || pool?.total || 0,
        browserPoolAvailable: merged.browserPoolAvailable || pool?.available || 0,
        browserPoolBusy: merged.browserPoolBusy || pool?.busy || 0,
      }

      return {
        ok: true,
        data: {
          ...overview,
          user,
          system,
        },
      }
    })
    .get("/api/console/logs", ({ request, query, set }) => {
      set.headers["Cache-Control"] = "no-store"
      const user = authenticateSession(request, store)
      if (!user) {
        set.status = 401
        return { ok: false, error: "Unauthorized", errorCode: "UNAUTHORIZED" }
      }

      const isAdmin = user.role === "admin"
      const page = query.page !== undefined ? Number(query.page) : 1
      const pageSize = query.pageSize !== undefined ? Number(query.pageSize) : 20
      const minutes = resolveMinutes(query.minutes, query.range)
      const outcome =
        typeof query.outcome === "string" && (VALID_OUTCOMES as readonly string[]).includes(query.outcome)
          ? (query.outcome as UsageOutcome)
          : undefined
      const endpoint = typeof query.endpoint === "string" && query.endpoint.trim() ? query.endpoint.trim() : undefined
      const apiKeyId = typeof query.apiKeyId === "string" && query.apiKeyId.trim() ? query.apiKeyId.trim() : undefined
      let filterUserId =
        isAdmin && typeof query.userId === "string" && query.userId.trim() ? query.userId.trim() : undefined
      if (isAdmin && !filterUserId && (query.scope === "mine" || query.scope === "personal")) {
        filterUserId = user.id
      }
      const search = typeof query.search === "string" && query.search.trim() ? query.search.trim() : undefined

      const result = store.queryLogs({
        userId: user.id,
        isAdmin,
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 20,
        outcome,
        endpoint,
        apiKeyId,
        filterUserId,
        search,
        minutes,
      })

      return { ok: true, data: result }
    })
}
