import { expect, test } from "bun:test"
import { Elysia } from "elysia"
import { createApiApp } from "./app"
import type { getDeps } from "./deps"
import { restrictPublicSessionRequest } from "./publicSessions"
import { scrapeRoute } from "./routes/scrape"
import { sessionsRoute } from "./routes/sessions"

const id = `public-${"a".repeat(32)}`
const request = (path: string, method = "POST", marked = true) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: marked ? { "x-trawl-public-session": "1" } : {},
  })

function denialStatus(run: () => void): number | undefined {
  try {
    run()
  } catch (error) {
    return (error as { statusCode: number }).statusCode
  }
}

test("domain session creation generates scoped IDs and always enables the public network policy", () => {
  const body: Record<string, unknown> = { keepPage: true, publicOnly: false }
  expect(restrictPublicSessionRequest(request("/sessions"), body, () => undefined)).toBeUndefined()
  expect(body.id).toMatch(/^public-[0-9a-f]{32}$/)
  expect(body.publicOnly).toBe(true)
  expect(body.keepPage).toBe(true)
  expect(
    denialStatus(() => restrictPublicSessionRequest(request("/sessions"), { id: "private" }, () => undefined)),
  ).toBe(400)
})

test("public actions cannot access private sessions, cookie exports or the session list", () => {
  expect(
    denialStatus(() =>
      restrictPublicSessionRequest(request(`/sessions/${id}/eval`), {}, () => ({ publicOnly: false })),
    ),
  ).toBe(403)
  for (const path of ["/sessions", `/sessions/${id}/cookies`, "/sessions/private/eval", "/scrape"]) {
    expect(
      denialStatus(() => restrictPublicSessionRequest(request(path, "GET"), {}, () => ({ publicOnly: true }))),
    ).toBe(404)
  }
  expect(denialStatus(() => restrictPublicSessionRequest(request(`/sessions/${id}/eval`), {}, () => undefined))).toBe(
    404,
  )
})

test("public operations use only the scoped public session and local calls retain their behavior", () => {
  for (const operation of ["scrape", "eval", "type", "click", "solveCaptchas"]) {
    const seen: string[] = []
    expect(
      restrictPublicSessionRequest(request(`/sessions/${id}/${operation}`), {}, (value) => {
        seen.push(value)
        return { publicOnly: true }
      }),
    ).toBeUndefined()
    expect(seen).toEqual([id])
  }
  expect(
    restrictPublicSessionRequest(request(`/sessions/${id}`, "DELETE"), undefined, () => ({ publicOnly: true })),
  ).toBeUndefined()
  const privateBody = { id: "private", publicOnly: false }
  expect(
    restrictPublicSessionRequest(request("/sessions", "POST", false), privateBody, () => undefined),
  ).toBeUndefined()
  expect(privateBody).toEqual({ id: "private", publicOnly: false })
})

test("public eval and scrape requests cannot use a private browser session", async () => {
  let ran = false
  const deps = () =>
    ({
      sessions: {
        options: () => ({ publicOnly: false }),
        evaluate: () => {
          ran = true
          return "private"
        },
      },
    }) as unknown as ReturnType<typeof getDeps>
  const app = new Elysia().use(sessionsRoute(deps, () => true)).use(scrapeRoute(deps, () => true))
  for (const [operation, body] of [
    ["eval", { expression: "document.title" }],
    ["scrape", { url: "https://example.com/" }],
  ] as const) {
    const response = await app.handle(
      new Request(`http://localhost/sessions/${id}/${operation}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-trawl-public-session": "1" },
        body: JSON.stringify(body),
      }),
    )
    expect(response.status).toBe(403)
  }
  expect(ran).toBe(false)
})

test("the real API rejects an unscoped public session before allocating a browser", async () => {
  const response = await createApiApp({ mcpEnabled: false, apiKeyAuth: false }).handle(
    new Request("http://localhost/sessions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-trawl-public-session": "1" },
      body: JSON.stringify({ id: "private" }),
    }),
  )
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ error: expect.stringContaining("Public session IDs") })
})
