import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { AuthStore } from "./store"

export * from "./crypto"
export * from "./middleware"
export * from "./store"
export * from "./types"

export function resolveDefaultAuthDbPath(): string {
  const configured = process.env.AUTH_DB_PATH?.trim()
  if (configured) return configured
  const metricsPath = process.env.METRICS_DB_PATH?.trim()
  if (metricsPath && metricsPath !== ":memory:") {
    return join(dirname(metricsPath), "trawl-auth.sqlite")
  }
  if (existsSync("/data")) return "/data/auth/trawl-auth.sqlite"
  return join(process.cwd(), ".data", "trawl-auth.sqlite")
}

export const authStore = new AuthStore(resolveDefaultAuthDbPath())
