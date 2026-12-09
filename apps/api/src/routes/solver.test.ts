import { afterEach, expect, test } from "bun:test"
import { Elysia } from "elysia"
import { MetricsStore } from "../metrics"
import { attachSolverDiagnostics, SolverTrace } from "../solverDiagnostics"
import { LocalSolverError, type LocalSolverInput, parseLocalSolverInput } from "../turnstileSolver"
import { LocalSolverTasks, solverRoute } from "./solver"

const input = { url: "https://example.com/form", sitekey: "1x00000000000000000000AA", timeout: 30 }
const solution = { token: "owned-fixture-token", elapsed: 1.25, attempts: 1, user_agent: "fixture-agent" }
const cleanup: LocalSolverTasks[] = []
const stores: MetricsStore[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((tasks) => tasks.close()))
  for (const store of stores.splice(0)) store.close()
})

function fixture(run = async (_input: LocalSolverInput, _signal?: AbortSignal) => solution) {
  const store = new MetricsStore(true, ":memory:", true)
  stores.push(store)
  const tasks = new LocalSolverTasks(run, 8, 200, 600_000, store)
  cleanup.push(tasks)
  const app = new Elysia().use(
    solverRoute(
      run,
      tasks,
      async () => ({
        cf_clearance: {
          name: "cf_clearance",
          value: "fixture-clearance",
          domain: "example.com",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
        },
        user_agent: "fixture-agent",
      }),
      store,
    ),
  )
  const post = (path: string, body: unknown) =>
    app.handle(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    )
  return { tasks, app, post, store }
}

test("POST /solve accepts URL, sitekey and parameters and returns the direct token", async () => {
  const seen: LocalSolverInput[] = []
  const { post } = fixture(async (request) => {
    seen.push(request)
    return solution
  })
  const response = await post("/solve", {
    ...input,
    action: "login",
    cdata: "example_1",
    proxy: "http://proxy.example:8080",
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(solution)
  expect(seen).toEqual([{ ...input, action: "login", cdata: "example_1", proxy: "http://proxy.example:8080" }])
})

test.each([
  ["ERROR_PROXY_AUTHENTICATION", "proxy-authentication-failed"],
  ["ERROR_PROXY_CONNECTION_FAILED", "proxy-connection-failed"],
  ["ERROR_SDK_LOAD_FAILED", "sdk-load-failed"],
  ["ERROR_USER_AGENT_MISMATCH", "user-agent-mismatch"],
])("%s preserves diagnostic JSON as an unprocessable solve without classifying it as blocked", async (code, reason) => {
  const { post, store } = fixture(async (request) => {
    const trace = new SolverTrace(request)
    trace.details.stage = "sdk-load"
    trace.details.reason = reason
    const error = new LocalSolverError(code, "The selected proxy or SDK could not complete this solve")
    trace.fail(error)
    throw error
  })
  const response = await post("/solve", input)
  expect(response.status).toBe(422)
  expect(response.headers.get("content-type")).toContain("application/json")
  expect(await response.json()).toMatchObject({
    errorId: 1,
    errorCode: code,
    requestId: response.headers.get("X-Trawl-Request-ID"),
    diagnostics: { stage: "sdk-load", reason },
  })
  expect(store.snapshot().recentEvents[0]).toMatchObject({ tierStatus: "error", diagnostics: { solver: { reason } } })
})

test("GET task creation exposes processing before a genuine completion and never creates on polling", async () => {
  const done = Promise.withResolvers<typeof solution>()
  let calls = 0
  const { app, tasks } = fixture(async () => {
    calls++
    return done.promise
  })
  const created = await app.handle(
    new Request(`http://localhost/turnstile?url=${encodeURIComponent(input.url)}&sitekey=${input.sitekey}&timeout=30`),
  )
  const { taskId } = (await created.json()) as { taskId: string }
  expect(created.status).toBe(200)
  expect(tasks.result(taskId)).toEqual({ errorId: 0, status: "processing" })
  done.resolve(solution)
  await Bun.sleep(0)
  const result = await app.handle(new Request(`http://localhost/result?id=${taskId}`))
  expect(await result.json()).toMatchObject({
    errorId: 0,
    status: "ready",
    solution: { token: solution.token, userAgent: solution.user_agent, user_agent: solution.user_agent },
  })
  expect(calls).toBe(1)
})

test("createTask/getTaskResult accept TurnstileTaskProxyless and a string task ID", async () => {
  const { post } = fixture()
  const created = await post("/createTask", {
    clientKey: "unused-local-client-key",
    task: {
      type: "TurnstileTaskProxyless",
      websiteURL: input.url,
      websiteKey: input.sitekey,
      action: "login",
      data: "test",
      timeout: 30,
    },
  })
  const { taskId } = (await created.json()) as { taskId: string }
  await Bun.sleep(0)
  const result = await post("/getTaskResult", { taskId })
  expect(await result.json()).toMatchObject({ status: "ready", solution: { token: solution.token } })
})

test.each(["userAgent", "user_agent"])(
  "all token creation routes preserve explicit %s without requiring a proxy",
  async (field) => {
    const seen: LocalSolverInput[] = []
    const requested = "Mozilla/5.0 requested-fixture-agent"
    const { app, post } = fixture(async (request) => {
      seen.push(request)
      return { ...solution, user_agent: request.userAgent ?? "missing" }
    })
    for (const path of ["/solve", "/turnstile"])
      expect((await post(path, { ...input, [field]: requested })).status).toBe(200)
    const params = new URLSearchParams({ url: input.url, sitekey: input.sitekey, [field]: requested })
    expect((await app.handle(new Request(`http://localhost/turnstile?${params}`))).status).toBe(200)
    const created = await post("/createTask", {
      task: { type: "TurnstileTaskProxyless", websiteURL: input.url, websiteKey: input.sitekey, [field]: requested },
    })
    const { taskId } = (await created.json()) as { taskId: string }
    await Bun.sleep(0)
    expect(seen).toHaveLength(4)
    expect(seen.every((request) => request.userAgent === requested && request.proxy === undefined)).toBe(true)
    expect(await (await post("/getTaskResult", { taskId })).json()).toMatchObject({
      status: "ready",
      solution: { userAgent: requested, user_agent: requested },
    })
  },
)

test("createTask rejects conflicting aliases and the API transport UA is not used as the browser UA", async () => {
  const seen: LocalSolverInput[] = []
  const { app, post } = fixture(async (request) => {
    seen.push(request)
    return solution
  })
  expect(
    (
      await post("/createTask", {
        task: {
          type: "TurnstileTaskProxyless",
          websiteURL: input.url,
          websiteKey: input.sitekey,
          userAgent: "one",
          user_agent: "two",
        },
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await app.handle(
        new Request("http://localhost/solve", {
          method: "POST",
          headers: { "content-type": "application/json", "user-agent": "python-requests/2.32" },
          body: JSON.stringify(input),
        }),
      )
    ).status,
  ).toBe(200)
  expect(seen).toHaveLength(1)
  expect(seen[0]?.userAgent).toBeUndefined()
})

test("clearance GET and POST preserve the explicit browser UA", async () => {
  const seen: LocalSolverInput[] = []
  const store = new MetricsStore(true, ":memory:", true)
  stores.push(store)
  const tasks = new LocalSolverTasks(async () => solution, 8, 200, 600_000, store)
  cleanup.push(tasks)
  const app = new Elysia().use(
    solverRoute(
      async () => solution,
      tasks,
      async (request) => {
        seen.push(request)
        return {
          user_agent: request.userAgent ?? "",
          cf_clearance: {
            name: "cf_clearance",
            value: "fixture",
            domain: "example.com",
            path: "/",
            expires: -1,
            secure: true,
            httpOnly: true,
            sameSite: "Lax",
          },
        }
      },
      store,
    ),
  )
  const requested = "requested-clearance-agent"
  const response = await app.handle(
    new Request("http://localhost/cf_clearance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: input.url, user_agent: requested }),
    }),
  )
  expect(await response.json()).toMatchObject({ solution: { user_agent: requested } })
  const params = new URLSearchParams({ url: input.url, userAgent: requested })
  expect((await app.handle(new Request(`http://localhost/cf_clearance?${params}`))).status).toBe(200)
  expect(seen.every((request) => request.userAgent === requested && !request.proxy)).toBe(true)
})

test("asynchronous results include a cookie only if the solver actually returned one", async () => {
  const cookie = {
    name: "cf_clearance",
    value: "private-result-cookie",
    domain: "example.com",
    path: "/",
    expires: -1,
    secure: true,
    httpOnly: true,
    sameSite: "Lax" as const,
  }
  const { post, store } = fixture(async () => ({ ...solution, cf_clearance: cookie }))
  const { taskId } = (await (await post("/turnstile", input)).json()) as { taskId: string }
  await Bun.sleep(0)
  expect(await (await post("/getTaskResult", { taskId })).json()).toMatchObject({
    solution: { token: solution.token, cf_clearance: cookie },
  })
  expect(JSON.stringify(store.history())).not.toContain(cookie.value)
})

test.each([
  null,
  [],
  { ...input, sitekey: undefined },
  { ...input, sitekey: '"><script>alert(1)</script>' },
  { ...input, action: "a".repeat(33) },
  { ...input, cdata: "a".repeat(256) },
  { ...input, url: "file:///etc/passwd" },
  { ...input, url: "https://user:password@example.com" },
  { ...input, timeout: 0 },
  { ...input, timeout: 181 },
  { ...input, timeout: "30" },
  { ...input, proxy: "" },
])("invalid solve input is rejected before starting a browser: %j", async (body) => {
  let calls = 0
  const { post } = fixture(async () => {
    calls++
    return solution
  })
  const response = await post("/solve", body)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ errorId: 1, errorCode: "ERROR_WRONG_PARAMETERS" })
  expect(calls).toBe(0)
})

test("unknown, expired and evicted results are explicitly missing", async () => {
  const tasks = new LocalSolverTasks(async () => solution, 1, 1, 10)
  cleanup.push(tasks)
  const first = tasks.create(parseLocalSolverInput(input))
  await Bun.sleep(0)
  const second = tasks.create(parseLocalSolverInput(input))
  expect(() => tasks.result(first)).toThrow("Task is missing")
  await Bun.sleep(20)
  expect(() => tasks.result(second)).toThrow("Task is missing")
  const { post } = fixture()
  expect((await post("/getTaskResult", { taskId: "missing" })).status).toBe(404)
})

test("the pending-task bound rejects extra work and shutdown cancels the running task", async () => {
  let cancelled = false
  const tasks = new LocalSolverTasks(
    (_request, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => {
            cancelled = true
            reject(new LocalSolverError("ERROR_TIMEOUT", "Cancelled", 504))
          },
          { once: true },
        )
      }),
    1,
  )
  cleanup.push(tasks)
  tasks.create(parseLocalSolverInput(input))
  expect(() => tasks.create(parseLocalSolverInput(input))).toThrow("Too many local solver tasks")
  await Bun.sleep(0)
  await tasks.close()
  expect(cancelled).toBe(true)
  expect(() => tasks.create(parseLocalSolverInput(input))).toThrow("Local solver is stopping")
})

test("failures retain explicit solver codes and suppress arbitrary upstream text", async () => {
  const { post, tasks } = fixture(async () => {
    throw new Error("private-proxy-password")
  })
  const response = await post("/solve", input)
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain("private-proxy-password")
  const id = tasks.create(parseLocalSolverInput(input))
  await Bun.sleep(0)
  expect(tasks.result(id)).toMatchObject({ errorId: 1, errorCode: "ERROR_CAPTCHA_UNSOLVABLE" })
  const timeout = fixture(async () => {
    throw new LocalSolverError("ERROR_TIMEOUT", "Deadline exceeded", 504)
  })
  expect((await timeout.post("/solve", input)).status).toBe(504)
})

test("clearance endpoints return the cookie plus bound UA without requiring a sitekey", async () => {
  const { app, post, store } = fixture()
  for (const response of [
    await post("/cf_clearance", { url: input.url }),
    await app.handle(new Request(`http://localhost/cf_clearance?url=${encodeURIComponent(input.url)}&timeout=30`)),
  ]) {
    expect(response.status).toBe(200)
    expect(store.snapshot().recentEvents.map((event) => event.id)).toContain(
      response.headers.get("X-Trawl-Request-ID") ?? "",
    )
    expect(await response.json()).toMatchObject({
      errorId: 0,
      status: "ready",
      solution: { cf_clearance: { name: "cf_clearance", value: "fixture-clearance" }, user_agent: "fixture-agent" },
    })
  }
})

test("malformed JSON and a proxy task without a proxy are rejected explicitly", async () => {
  const { app, post } = fixture()
  const malformed = await app.handle(
    new Request("http://localhost/solve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }),
  )
  expect(malformed.status).toBe(400)
  expect(await malformed.json()).toMatchObject({ errorId: 1, errorCode: "ERROR_WRONG_PARAMETERS" })
  expect(
    (await post("/createTask", { task: { type: "TurnstileTask", websiteURL: input.url, websiteKey: input.sitekey } }))
      .status,
  ).toBe(400)
})

test("synchronous solves retain outcomes without tokens, proxy credentials or URL queries", async () => {
  const { post, store } = fixture()
  expect(
    (
      await post("/solve", {
        ...input,
        url: `${input.url}?secret=private-query-value`,
        proxy: "http://private-user:private-password@proxy.example:8080",
      })
    ).status,
  ).toBe(200)
  const data = store.snapshot()
  expect(data.requests).toBe(1)
  expect(data.bySource.solver).toBe(1)
  expect(data.captchas).toMatchObject({ attempts: 1, solved: 1, failed: 0 })
  expect(data.recentEvents[0]).toMatchObject({
    source: "solver",
    domain: "example.com",
    statusCode: 200,
    diagnostics: { operation: "solve", verification: [{ check: "engine-outcome", status: "passed" }] },
  })
  const saved = JSON.stringify({ data, history: store.history() })
  for (const secret of [solution.token, solution.user_agent, "private-query-value", "private-user", "private-password"])
    expect(saved).not.toContain(secret)
})

test("task creation tracks active work by task ID and repeated polling records just one solve", async () => {
  const done = Promise.withResolvers<typeof solution>()
  const { post, app, store } = fixture(async () => done.promise)
  const { taskId } = (await (
    await post("/createTask", {
      task: {
        type: "TurnstileTaskProxyless",
        websiteURL: input.url,
        websiteKey: input.sitekey,
        timeout: input.timeout,
      },
    })
  ).json()) as { taskId: string }
  expect(store.history().active).toMatchObject([{ id: taskId, source: "solver", method: "POST" }])
  for (let i = 0; i < 3; i++) {
    expect(await (await post("/getTaskResult", { taskId })).json()).toMatchObject({ status: "processing" })
    await app.handle(new Request(`http://localhost/result?id=${taskId}`))
  }
  expect(store.snapshot().requests).toBe(0)
  done.resolve(solution)
  await Bun.sleep(0)
  for (let i = 0; i < 3; i++)
    expect(await (await post("/getTaskResult", { taskId })).json()).toMatchObject({ status: "ready" })
  expect(store.snapshot()).toMatchObject({ requests: 1, bySource: { solver: 1 }, captchas: { attempts: 1 } })
  expect(store.history().entries).toMatchObject([{ id: taskId, source: "solver", success: true }])
  expect(store.history().active).toEqual([])
})

test("solver timeouts retain the explicit failure code and clear active work", async () => {
  const { post, store } = fixture(async () => {
    throw new LocalSolverError("ERROR_TIMEOUT", "Deadline exceeded", 504)
  })
  expect((await post("/solve", input)).status).toBe(504)
  expect(store.snapshot()).toMatchObject({
    requests: 1,
    failures: 1,
    byFailure: { timeout: 1 },
    captchas: { attempts: 1, failed: 1 },
    recentFailures: [{ diagnostics: { timings: [{ reason: "ERROR_TIMEOUT" }] } }],
  })
  expect(store.history().active).toEqual([])
})

test("clearance executions are counted separately from token solves", async () => {
  const { post, store } = fixture()
  expect((await post("/cf_clearance", { url: input.url })).status).toBe(200)
  expect(store.snapshot()).toMatchObject({
    requests: 1,
    bySource: { solver: 1 },
    captchas: { kinds: [{ kind: "cf-clearance", attempts: 1, solved: 1, failed: 0 }] },
  })
  expect(JSON.stringify(store.history())).not.toContain("fixture-clearance")
})

test("synchronous and task failures expose the same diagnostic evidence retained in request history", async () => {
  const { post, store } = fixture(async (input) => {
    const trace = new SolverTrace(input)
    trace.details.stage = "widget-solve"
    trace.details.reason = "cloudflare-error"
    trace.details.sdk = { loaded: true, httpStatus: 200, errorCodes: ["110200"], expiredCount: 0, timeoutCount: 0 }
    const error = new LocalSolverError("ERROR_CAPTCHA_UNSOLVABLE", "Widget failed")
    attachSolverDiagnostics(error, trace.details)
    throw error
  })
  const response = await post("/solve", input)
  const direct = (await response.json()) as { requestId: string; diagnostics: unknown }
  expect(response.status).toBe(422)
  expect(response.headers.get("X-Trawl-Request-ID")).toBe(direct.requestId)
  expect(direct).toMatchObject({
    diagnostics: { stage: "widget-solve", reason: "cloudflare-error", sdk: { errorCodes: ["110200"] } },
  })
  const { taskId } = (await (
    await post("/createTask", {
      task: {
        type: "TurnstileTaskProxyless",
        websiteURL: input.url,
        websiteKey: input.sitekey,
        timeout: input.timeout,
      },
    })
  ).json()) as { taskId: string }
  await Bun.sleep(0)
  const polled = await (await post("/getTaskResult", { taskId })).json()
  expect(polled).toMatchObject({
    requestId: taskId,
    errorCode: "ERROR_CAPTCHA_UNSOLVABLE",
    diagnostics: direct.diagnostics,
  })
  const snapshot = store.snapshot()
  expect(snapshot.recentEvents.map((item) => item.id)).toContain(direct.requestId)
  expect(snapshot.recentFailures.map((item) => item.id)).toContain(taskId)
  expect(store.history().entries[0]).toMatchObject({
    diagnostics: { solver: { reason: "cloudflare-error", sdk: { errorCodes: ["110200"] } } },
  })
})
