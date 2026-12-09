import { expect, test } from "bun:test"
import { type OrchestratorDeps, RequestValidationError } from "@trawl/tiers"
import type { BrowserHandle, Cookie } from "@trawl/types"
import { SolverTrace, solverErrorDiagnostics } from "./solverDiagnostics"
import { type LocalSolverDeps, parseLocalSolverInput, solveLocalTurnstile } from "./turnstileSolver"

function fixture(hang = false) {
  const calls: string[] = []
  let document = ""
  const frame = {}
  const listeners = new Map<string, (...args: any[]) => void>()
  const bindings = new Map<string, (...args: any[]) => void>()
  const state = {
    loaded: true,
    rendered: true,
    tokenLength: 26,
    errorCodes: [] as string[],
    expiredCount: 0,
    timeoutCount: 0,
  }
  let token = "owned-native-fixture-token"
  let actualUserAgent = "native-fixture-agent"
  let contextOptions: { userAgent?: string } | undefined
  let applyUserAgent = true
  let cookies: Cookie[] = []
  const page = {
    exposeFunction: async (name: string, callback: (...args: any[]) => void) => {
      bindings.set(name, callback)
    },
    on: (event: string, listener: (...args: any[]) => void) => listeners.set(event, listener),
    off: (event: string) => listeners.delete(event),
    frames: () => [],
    route: async (_match: unknown, handler: (route: unknown) => Promise<void>) => {
      await handler({
        request: () => ({ isNavigationRequest: () => true, frame: () => frame }),
        fulfill: async (response: { body: string }) => {
          document = response.body
        },
        continue: async () => {
          throw new Error("unexpected real target request")
        },
      })
    },
    mainFrame: () => frame,
    goto: async (url: string) => {
      calls.push(`origin:${url}`)
    },
    waitForFunction: async () => ({
      jsonValue: async () => (state.loaded ? "loaded" : "failed"),
      dispose: async () => {},
    }),
    evaluateHandle: async () => {
      if (hang) return new Promise(() => {})
      return { evaluate: async () => true, dispose: async () => {} }
    },
    evaluate: async (read: () => unknown) => {
      if (read.toString().includes("__trawlTurnstileDiagnostics")) return state
      if (read.toString().includes("navigator.platform"))
        return { userAgent: actualUserAgent, platform: "Linux x86_64", locale: "en-US", timezone: "UTC" }
      return { token, user_agent: actualUserAgent }
    },
  }
  const context = {
    cookies: async (_url: string) => cookies,
    newPage: async () => page,
    addInitScript: async () => {},
    close: async () => {
      calls.push("context:close")
    },
  }
  const handle = {
    id: 1,
    lease: 1,
    headful: false,
    context: {},
    fingerprint: { userAgent: "native-fixture-agent", platform: "Win32", locale: "en-US", timezone: "UTC" },
    browser: {
      newContext: async (options: { proxy: { server: string }; userAgent?: string }) => {
        calls.push(`proxy:${options.proxy.server}`)
        contextOptions = options
        if (applyUserAgent && options.userAgent) actualUserAgent = options.userAgent
        return context
      },
    },
    noteTemporaryContext: () => {
      calls.push("context:created")
    },
  } as BrowserHandle
  const owner = {
    acquireBrowser: async () => {
      calls.push("browser:acquire")
      return handle
    },
    releaseBrowser: () => {
      calls.push("browser:release")
    },
    loadSession: async () => undefined,
    saveSession: async () => {},
    invalidateSession: async () => {},
  } satisfies OrchestratorDeps
  const deps: LocalSolverDeps = {
    browser: () => owner,
    validateUrl: async (url) => {
      calls.push(`validate:${url}`)
    },
    networkProxy: async (upstream) => {
      calls.push(`upstream:${upstream}`)
      return "http://127.0.0.1:3210"
    },
  }
  return {
    deps,
    calls,
    document: () => document,
    page,
    listeners,
    state,
    emptyToken: () => {
      token = ""
      state.tokenLength = 0
    },
    bindings,
    contextOptions: () => contextOptions,
    ignoreRequestedUserAgent: () => {
      applyUserAgent = false
    },
    changeUserAgent: (value: string) => {
      actualUserAgent = value
    },
    setCookies: (value: Cookie[]) => {
      cookies = value
    },
  }
}

test("local solving retains the requested origin, loads the Cloudflare SDK, and closes its isolated context", async () => {
  const { deps, calls, document } = fixture()
  const input = parseLocalSolverInput({
    url: "https://example.com/login#ignored",
    sitekey: "1x00000000000000000000AA",
    action: "login",
    cdata: "test_value",
    proxy: "http://egress.example:8080",
  })
  const result = await solveLocalTurnstile(input, deps)
  expect(result).toMatchObject({ token: "owned-native-fixture-token", user_agent: "native-fixture-agent", attempts: 1 })
  expect(document()).toContain('src="https://challenges.cloudflare.com/turnstile/v0/api.js"')
  expect(document()).toContain('data-sitekey="1x00000000000000000000AA"')
  expect(document()).toContain('data-action="login"')
  expect(document()).toContain('data-cdata="test_value"')
  expect(calls).toEqual([
    "validate:https://example.com/login",
    "upstream:http://egress.example:8080",
    "browser:acquire",
    "proxy:http://127.0.0.1:3210",
    "context:created",
    "origin:https://example.com/login",
    "context:close",
    "browser:release",
  ])
  expect(result.diagnostics).toMatchObject({
    stage: "complete",
    input: { proxy: { endpoint: "http://egress.example:8080", configured: true } },
    sdk: { loaded: true, errorCodes: [] },
    widget: { tokenLength: 26 },
  })
})

test("Turnstile returns a clearance cookie only when this context actually obtained one", async () => {
  const f = fixture()
  const cookie: Cookie = {
    name: "cf_clearance",
    value: "owned-private-clearance-cookie",
    domain: "example.com",
    path: "/",
    expires: -1,
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
  }
  f.setCookies([cookie])
  const result = await solveLocalTurnstile(
    parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }),
    f.deps,
  )
  expect(result.cf_clearance).toEqual(cookie)
  expect(result.diagnostics?.clearance?.cookieIssued).toBe(true)
  expect(JSON.stringify(result.diagnostics)).not.toContain(cookie.value)
  const noCookie = await solveLocalTurnstile(
    parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }),
    fixture().deps,
  )
  expect(noCookie).not.toHaveProperty("cf_clearance")
  expect(noCookie.diagnostics?.clearance?.cookieIssued).toBe(false)
})

test.each(["userAgent", "user_agent"])(
  "%s is applied to the context and measured separately from the browser profile",
  async (field) => {
    const f = fixture()
    const requested = "Mozilla/5.0 fixture-request-agent"
    const result = await solveLocalTurnstile(
      parseLocalSolverInput({
        url: "https://example.com/",
        sitekey: "test-key",
        [field]: requested,
      }),
      f.deps,
    )
    expect(f.contextOptions()?.userAgent).toBe(requested)
    expect(result.user_agent).toBe(requested)
    expect(result.diagnostics).toMatchObject({
      input: { userAgent: requested, proxy: { configured: false } },
      browser: { userAgent: requested, platform: "Linux x86_64", profileUserAgent: "native-fixture-agent" },
    })
    expect(f.calls).toContain("upstream:undefined")
  },
)

test.each([null, 12, "", " ", "a\r\nb", "a\u0000b", "a\u007fb", "测试", "a".repeat(1025)])(
  "invalid explicit UA is rejected: %j",
  (userAgent) => {
    for (const field of ["userAgent", "user_agent"])
      expect(() =>
        parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key", [field]: userAgent }),
      ).toThrow(RequestValidationError)
  },
)

test("conflicting UA aliases are rejected while matching aliases are preserved", () => {
  const input = { url: "https://example.com/", sitekey: "test-key", userAgent: "agent-one" }
  expect(() => parseLocalSolverInput({ ...input, user_agent: "agent-two" })).toThrow("must match")
  expect(parseLocalSolverInput({ ...input, user_agent: "agent-one" }).userAgent).toBe("agent-one")
})

test("an unapplied UA fails explicitly before loading the SDK and releases the context and lease", async () => {
  const f = fixture()
  f.ignoreRequestedUserAgent()
  try {
    await solveLocalTurnstile(
      parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key", userAgent: "requested-agent" }),
      f.deps,
    )
    throw new Error("Expected UA mismatch")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_USER_AGENT_MISMATCH", statusCode: 422 })
    expect(solverErrorDiagnostics(error)).toMatchObject({
      stage: "browser-identity",
      reason: "user-agent-mismatch",
      input: { userAgent: "requested-agent" },
      browser: { userAgent: "native-fixture-agent" },
    })
  }
  expect(f.calls.some((call) => call.startsWith("origin:"))).toBe(false)
  expect(f.calls.slice(-2)).toEqual(["context:close", "browser:release"])
})

test("SDK HTTP UA is recorded and a mismatch prevents returning a token", async () => {
  const f = fixture()
  f.page.goto = async () => {
    f.listeners.get("response")?.({
      url: () => "https://challenges.cloudflare.com/turnstile/v0/api.js",
      status: () => 200,
      headers: () => ({}),
      request: () => ({ headers: () => ({ "user-agent": "different-http-agent" }) }),
    })
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), f.deps)
    throw new Error("Expected HTTP UA mismatch")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_USER_AGENT_MISMATCH" })
    expect(solverErrorDiagnostics(error)).toMatchObject({
      reason: "user-agent-mismatch",
      network: [{ userAgent: "different-http-agent" }],
    })
  }
  expect(f.calls.slice(-2)).toEqual(["context:close", "browser:release"])
})

test("a changed page UA is never returned as a successful solve", async () => {
  const f = fixture()
  f.page.goto = async () => {
    f.changeUserAgent("modified-page-agent")
  }
  await expect(
    solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), f.deps),
  ).rejects.toMatchObject({ code: "ERROR_USER_AGENT_MISMATCH" })
  expect(f.calls.slice(-2)).toEqual(["context:close", "browser:release"])
})

test("cancellation closes the browser context and returns the lease even if evaluation hangs", async () => {
  const { deps, calls } = fixture(true)
  const controller = new AbortController()
  const solving = solveLocalTurnstile(
    parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }),
    deps,
    controller.signal,
  )
  await Bun.sleep(10)
  controller.abort()
  await expect(solving).rejects.toMatchObject({ code: "ERROR_TIMEOUT", statusCode: 504 })
  expect(calls.filter((call) => call === "context:close")).toHaveLength(1)
  expect(calls.filter((call) => call === "browser:release")).toHaveLength(1)
})

test("outbound validation rejects a private target before any browser is acquired", async () => {
  const { deps, calls } = fixture()
  deps.validateUrl = async () => {
    throw new RequestValidationError("Private URL", 400)
  }
  await expect(
    solveLocalTurnstile(parseLocalSolverInput({ url: "http://127.0.0.1/", sitekey: "test-key" }), deps),
  ).rejects.toBeInstanceOf(RequestValidationError)
  expect(calls).toEqual([])
})

test("Cloudflare callback codes survive token failure and diagnostic listeners are released", async () => {
  const { deps, state, emptyToken, listeners } = fixture()
  state.errorCodes = ["110200"]
  emptyToken()
  try {
    await solveLocalTurnstile(
      parseLocalSolverInput({
        url: "https://example.com/?secret=query-secret",
        sitekey: "test-key",
        action: "managed",
        cdata: "cdata-secret",
        proxy: "http://proxy-user:proxy-password@proxy.example:8080",
      }),
      deps,
    )
    throw new Error("Expected a token failure")
  } catch (error) {
    const details = solverErrorDiagnostics(error)
    expect(details).toMatchObject({
      stage: "token-read",
      reason: "cloudflare-error",
      input: {
        action: "managed",
        cdataLength: 12,
        proxy: { endpoint: "http://proxy.example:8080", hasCredentials: true },
      },
      sdk: { errorCodes: ["110200"] },
    })
    const saved = JSON.stringify(details)
    for (const secret of ["query-secret", "cdata-secret", "proxy-user", "proxy-password", "owned-native-fixture-token"])
      expect(saved).not.toContain(secret)
  }
  expect(listeners.size).toBe(0)
})

test("SDK HTTP and network failures retain their observed status and failing stage", async () => {
  const { deps, page, listeners, state } = fixture()
  state.loaded = false
  page.goto = async () => {
    listeners.get("response")?.({
      url: () => "https://challenges.cloudflare.com/turnstile/v0/api.js?secret=hidden",
      status: () => 403,
      headers: () => ({ "cf-ray": "1234567890abcdef-AMS" }),
    })
    listeners.get("requestfailed")?.({
      url: () => "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g?token=hidden",
      failure: () => ({ errorText: "NS_ERROR_PROXY_CONNECTION_REFUSED" }),
    })
    throw new Error("Navigation failed")
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected a navigation failure")
  } catch (error) {
    expect(solverErrorDiagnostics(error)).toMatchObject({
      stage: "page-load",
      reason: "sdk-load-failed",
      sdk: { loaded: false, httpStatus: 403 },
      network: [
        { resource: "sdk", statusCode: 403, cfRay: "1234567890abcdef-AMS" },
        { resource: "challenge", error: "NS_ERROR_PROXY_CONNECTION_REFUSED" },
      ],
      stages: expect.arrayContaining([{ stage: "page-load", status: "error", durationMs: expect.any(Number) }]),
    })
    expect(JSON.stringify(solverErrorDiagnostics(error))).not.toContain("hidden")
  }
})

test("SDK loading uses the remaining request budget before starting widget solving", async () => {
  const { deps, page } = fixture()
  let sdkTimeout = 0
  page.waitForFunction = async (_read?: unknown, _arg?: unknown, options?: { timeout: number }) => {
    sdkTimeout = options?.timeout ?? 0
    await Bun.sleep(20)
    return { jsonValue: async () => "loaded", dispose: async () => {} }
  }
  const result = await solveLocalTurnstile(
    parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key", timeout: 60 }),
    deps,
  )
  expect(sdkTimeout).toBeGreaterThan(59_000)
  expect(result.diagnostics?.stages.map(({ stage }) => stage)).toEqual([
    "validate-url",
    "proxy-setup",
    "browser-acquire",
    "context-create",
    "browser-identity",
    "page-load",
    "sdk-load",
    "widget-solve",
    "token-read",
    "clearance-read",
  ])
})

test("a failed SDK load exits at the SDK stage and releases browser resources", async () => {
  const { deps, state, calls, listeners } = fixture()
  state.loaded = false
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected SDK failure")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_SDK_LOAD_FAILED", statusCode: 422 })
    expect(solverErrorDiagnostics(error)).toMatchObject({ stage: "sdk-load", reason: "sdk-load-failed" })
  }
  expect(calls.slice(-2)).toEqual(["context:close", "browser:release"])
  expect(listeners.size).toBe(0)
})

test("upstream authentication refusal is returned as a proxy error with its observed evidence", async () => {
  const { deps, page, listeners, state } = fixture()
  state.loaded = false
  page.goto = async () => {
    listeners.get("response")?.({
      url: () => "https://challenges.cloudflare.com/turnstile/v0/api.js",
      status: () => 502,
      headers: () => ({
        "proxy-status": 'trawl-public; error=http_request_error; details="upstream-proxy-authentication-failed"',
      }),
    })
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected proxy failure")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_PROXY_AUTHENTICATION", statusCode: 422 })
    expect(solverErrorDiagnostics(error)).toMatchObject({
      stage: "sdk-load",
      reason: "proxy-authentication-failed",
      network: [{ statusCode: 502, proxyError: "proxy-authentication-failed" }],
    })
  }
})

test("an initial 407 followed by a loaded SDK does not mask a later token failure", async () => {
  const { deps, page, listeners, emptyToken } = fixture()
  emptyToken()
  page.goto = async () => {
    for (const status of [407, 200])
      listeners.get("response")?.({
        url: () => "https://challenges.cloudflare.com/turnstile/v0/api.js",
        status: () => status,
        headers: () => ({}),
      })
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected token failure")
  } catch (error) {
    expect(solverErrorDiagnostics(error)).toMatchObject({
      reason: "token-missing",
      sdk: { loaded: true, httpStatus: 200 },
    })
  }
})

test("cancellation during a pending SDK load closes the context and returns the lease", async () => {
  const { deps, page, calls } = fixture()
  page.waitForFunction = async () => new Promise(() => {})
  const controller = new AbortController()
  const solving = solveLocalTurnstile(
    parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }),
    deps,
    controller.signal,
  )
  await Bun.sleep(10)
  controller.abort()
  try {
    await solving
    throw new Error("Expected cancellation")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_TIMEOUT", statusCode: 504 })
    expect(solverErrorDiagnostics(error)).toMatchObject({ stage: "sdk-load", reason: "request-cancelled" })
  }
  expect(calls.filter((call) => call === "context:close")).toHaveLength(1)
  expect(calls.filter((call) => call === "browser:release")).toHaveLength(1)
})

test("SDK loading timeout is returned as a timeout rather than an unsolvable widget", async () => {
  const { deps, page, state } = fixture()
  state.loaded = false
  page.waitForFunction = async () => {
    const error = new Error("waitForFunction timed out")
    error.name = "TimeoutError"
    throw error
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected SDK timeout")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_TIMEOUT", statusCode: 504 })
    expect(solverErrorDiagnostics(error)).toMatchObject({ stage: "sdk-load", reason: "sdk-load-timeout" })
  }
})

test("server-side connection failures survive browsers that hide CONNECT response headers", async () => {
  const { deps, state } = fixture()
  state.loaded = false
  let observationSignal: AbortSignal | undefined
  deps.networkProxy = async (_upstream, observer) => {
    observationSignal = observer?.signal
    observer?.onConnection({
      hostname: "challenges.cloudflare.com",
      address: "1.1.1.1",
      port: 443,
      durationMs: 123,
      status: "error",
      reason: "proxy-authentication-failed",
      message: "SOCKS authentication refused",
    })
    return "http://127.0.0.1:3210"
  }
  try {
    await solveLocalTurnstile(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }), deps)
    throw new Error("Expected proxy error")
  } catch (error) {
    expect(error).toMatchObject({ code: "ERROR_PROXY_AUTHENTICATION", statusCode: 422 })
    expect(solverErrorDiagnostics(error)).toMatchObject({
      reason: "proxy-authentication-failed",
      proxyConnections: [
        { hostname: "challenges.cloudflare.com", durationMs: 123, reason: "proxy-authentication-failed" },
      ],
    })
  }
  expect(observationSignal?.aborted).toBe(true)
})

test("auxiliary connection failures do not replace the observed widget failure", () => {
  const trace = new SolverTrace(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }))
  trace.details.stage = "widget-solve"
  trace.details.reason = "widget-timeout"
  trace.observeProxy({
    hostname: "brunhild.challenges.cloudflare.com",
    port: 443,
    durationMs: 12,
    status: "error",
    reason: "proxy-connection-failed",
  })
  trace.fail(new Error("The widget did not complete"))
  expect(trace.details.reason).toBe("widget-timeout")
  expect(trace.details.proxyConnections).toHaveLength(1)
})

test("a recovered connection does not mask a later token failure", () => {
  const trace = new SolverTrace(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }))
  trace.details.reason = "token-missing"
  trace.observeProxy({
    hostname: "challenges.cloudflare.com",
    port: 443,
    durationMs: 12,
    status: "error",
    reason: "proxy-connection-failed",
  })
  trace.observeProxy({ hostname: "challenges.cloudflare.com", port: 443, durationMs: 5, status: "success" })
  trace.fail(new Error("No token"))
  expect(trace.details.reason).toBe("token-missing")
})

test("explicit Cloudflare codes and cancellation take precedence over transport evidence", () => {
  const trace = new SolverTrace(parseLocalSolverInput({ url: "https://example.com/", sitekey: "test-key" }))
  trace.observeProxy({
    hostname: "challenges.cloudflare.com",
    port: 443,
    durationMs: 12,
    status: "error",
    reason: "proxy-connection-failed",
  })
  trace.callback("error", "110200")
  trace.fail(new Error("Widget rejected"))
  expect(trace.details.reason).toBe("cloudflare-error")
  trace.fail(new Error("Cancelled"), "request-cancelled")
  expect(trace.details.reason).toBe("request-cancelled")
})
