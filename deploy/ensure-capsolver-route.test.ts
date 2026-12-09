import { expect, test } from "bun:test"
import { reconcileServers } from "./ensure-capsolver-route"

test("recovers the route without changing other services or listeners", () => {
  const original = {
    https: {
      listen: [":443"],
      routes: [{ match: [{ host: ["mx.lvyrix.com"] }], handle: [{ handler: "reverse_proxy" }] }],
      automatic_https: { disable_redirects: true },
    },
    http: { listen: [":80"], routes: [{ handle: [{ handler: "file_server" }] }] },
    private: { listen: ["127.0.0.1:8088"], routes: [{ handle: [{ handler: "static_response" }] }] },
  }
  const before = structuredClone(original)
  const result = reconcileServers(original)
  expect(result.changed).toEqual(["https", "http"])
  expect(original).toEqual(before)
  expect(result.servers.https.routes?.slice(1)).toEqual(original.https.routes)
  expect(result.servers.https.automatic_https).toEqual(original.https.automatic_https)
  expect(result.servers.http.routes?.slice(1)).toEqual(original.http.routes)
  expect(result.servers.private).toEqual(original.private)
  expect(result.servers.https.routes?.[0]).toMatchObject({
    match: [{ host: ["cloud.lvyrix.com"], path: ["/capsolver", "/capsolver/*"] }],
    terminal: true,
  })
})

test("a second check does not reload Caddy or add duplicate routes", () => {
  const recovered = reconcileServers({
    https: { listen: [":443"], routes: [{ handle: [{ handler: "file_server" }] }] },
  })
  const second = reconcileServers(recovered.servers)
  expect(second.changed).toEqual([])
  expect(second.servers).toEqual(recovered.servers)
})

test("Caddy reordering object keys does not trigger another reload", () => {
  const recovered = reconcileServers({ https: { listen: [":443"], routes: [] } })
  // Model Caddy's sorted JSON serializer while retaining array order.
  function normalized(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(normalized)
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, item]) => [key, normalized(item)]),
      )
    return value
  }
  const roundTripped = normalized(recovered.servers) as typeof recovered.servers
  expect(JSON.stringify(roundTripped)).not.toBe(JSON.stringify(recovered.servers))
  expect(reconcileServers(roundTripped).changed).toEqual([])
})

test("repairs a stale managed route while retaining unrelated routes", () => {
  const unrelated = { "@id": "mail-service", handle: [{ handler: "reverse_proxy" }] }
  const repaired = reconcileServers({
    https: {
      listen: [":443"],
      routes: [
        unrelated,
        { "@id": "trawl-capsolver-https", handle: [{ handler: "static_response", status_code: 404 }] },
      ],
    },
  })
  expect(repaired.servers.https.routes).toHaveLength(2)
  expect(repaired.servers.https.routes?.[1]).toEqual(unrelated)
  expect(reconcileServers(repaired.servers).changed).toEqual([])
})

test("refuses to modify a configuration without public web listeners", () => {
  expect(() => reconcileServers({ admin: { listen: ["127.0.0.1:2019"] } })).toThrow("no HTTP/HTTPS listener")
})
