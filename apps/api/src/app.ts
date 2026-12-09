import { Elysia } from "elysia"
import { type AuthStore, authStore } from "./auth"
import { API_KEY_AUTH_ENABLED, HOST, MCP_ENABLED } from "./config"
import { allowLocalRequest } from "./localAccess"
import { adminRoute } from "./routes/admin"
import { authRoute } from "./routes/auth"
import { consoleApiRoute } from "./routes/consoleApi"
import { consoleStaticRoute } from "./routes/consoleStatic"
import { dashboardRoute } from "./routes/dashboard"
import { healthRoute } from "./routes/health"
import { indexRoute } from "./routes/index"
import { keysRoute } from "./routes/keys"
import { mcpRoute } from "./routes/mcp"
import { metricsRoute } from "./routes/metrics"
import { observabilityRoute } from "./routes/observability"
import { proxyCaRoute } from "./routes/proxy-ca"
import { scrapeRoute } from "./routes/scrape"
import { sessionsRoute } from "./routes/sessions"
import { solverRoute } from "./routes/solver"
import { solverDocsRoute } from "./routes/solverDocs"
import { statsRoute } from "./routes/stats"
import { v1Route } from "./routes/v1"

export function createApiApp({
  mcpEnabled = MCP_ENABLED,
  localManaged = process.env.TRAWL_MANAGED_INSTANCE === "1",
  auth = authStore,
  apiKeyAuth = API_KEY_AUTH_ENABLED,
}: {
  mcpEnabled?: boolean
  localManaged?: boolean
  auth?: AuthStore
  apiKeyAuth?: boolean
} = {}) {
  const gateStore = apiKeyAuth ? auth : null
  const app = new Elysia()
    .onRequest(({ request, set }) => {
      if (localManaged && !allowLocalRequest(request, HOST)) {
        set.status = 403
        return { error: "Cross-origin access to a managed instance is not allowed" }
      }
    })
    .use(indexRoute())
    .use(healthRoute())
    .use(statsRoute())
    .use(metricsRoute())
    .use(dashboardRoute())
    .use(observabilityRoute())
    .use(authRoute(auth))
    .use(keysRoute(auth))
    .use(consoleApiRoute(auth))
    .use(adminRoute(auth))
    .use(consoleStaticRoute())
    .use(v1Route({ authStore: gateStore }))
    .use(scrapeRoute(undefined, undefined, undefined, undefined, gateStore))
    .use(sessionsRoute(undefined, undefined, gateStore))
    .use(solverRoute(undefined, undefined, undefined, undefined, gateStore))
    .use(solverDocsRoute())
    .use(proxyCaRoute())

  if (mcpEnabled) app.use(mcpRoute())
  return app
}
