// Run inside the API container's network namespace so the owned SOCKS fixture
// stays on loopback. The default exercises the public domain; --in-process uses
// an isolated real browser and the current solver source instead.
import assert from "node:assert/strict"
import net, { type Socket } from "node:net"
import { PublicEgressProxy } from "../apps/api/src/public-egress"
import { solverErrorDiagnostics } from "../apps/api/src/solverDiagnostics"
import { LocalSolverError, parseLocalSolverInput, solveLocalTurnstile } from "../apps/api/src/turnstileSolver"
import { BrowserPool } from "../packages/browser/src"

const inProcess = process.argv.includes("--in-process")
const base = "https://cloud.lvyrix.com/capsolver"
const pool = inProcess
  ? new BrowserPool({ poolSize: 1, blockAds: false, geoipIp: "1.1.1.1", label: "verify-proxy" })
  : undefined
const egress = new PublicEgressProxy()

async function fixture(delayMs: number, rejectAuth: boolean) {
  const sockets = new Set<Socket>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const errors: unknown[] = []
  let authenticated = 0
  let connected = 0
  const server = net.createServer((client) => {
    const track = (socket: Socket) => {
      sockets.add(socket)
      socket.on("error", () => socket.destroy())
      socket.once("close", () => sockets.delete(socket))
    }
    track(client)
    let buffer = Buffer.alloc(0)
    let phase = 0
    const read = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (phase === 0) {
        if (buffer.length < 2) return
        if (buffer.length < 2 + buffer[1]) return
        assert.equal(buffer[0], 5)
        assert(buffer.subarray(2, 2 + buffer[1]).includes(2), "SOCKS username/password method missing")
        buffer = buffer.subarray(2 + buffer[1])
        phase = 1
        client.write(Buffer.from([5, 2]))
      }
      if (phase === 1) {
        if (buffer.length < 2) return
        if (buffer.length < 3 + buffer[1]) return
        const userLength = buffer[1]
        const passwordLength = buffer[2 + userLength]
        if (buffer.length < 3 + userLength + passwordLength) return
        assert.equal(buffer.subarray(2, 2 + userLength).toString(), "owned-user")
        assert.equal(buffer.subarray(3 + userLength, 3 + userLength + passwordLength).toString(), "owned:p@ss")
        authenticated++
        buffer = buffer.subarray(3 + userLength + passwordLength)
        if (rejectAuth) {
          client.end(Buffer.from([1, 1]))
          client.off("data", receive)
          return
        }
        phase = 2
        client.write(Buffer.from([1, 0]))
      }
      if (phase !== 2 || buffer.length < 4) return
      const size = buffer[3] === 1 ? 4 : buffer[3] === 4 ? 16 : 0
      assert(size, "upstream must receive an IP literal")
      if (buffer.length < size + 6) return
      const address =
        size === 4
          ? [...buffer.subarray(4, 8)].join(".")
          : Array.from({ length: 8 }, (_, i) => buffer.readUInt16BE(4 + i * 2).toString(16)).join(":")
      const port = buffer.readUInt16BE(4 + size)
      const head = buffer.subarray(size + 6)
      client.off("data", receive)
      client.pause()
      phase = 3
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (client.destroyed) return
        const peer = net.connect(port, address)
        track(peer)
        client.once("close", () => peer.destroy())
        peer.once("close", () => client.destroy())
        peer.once("connect", () => {
          connected++
          client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]))
          if (head.length) peer.write(head)
          client.pipe(peer).pipe(client)
        })
      }, delayMs)
      timers.add(timer)
      client.once("close", () => {
        clearTimeout(timer)
        timers.delete(timer)
      })
    }
    const receive = (chunk: Buffer) => {
      try {
        read(chunk)
      } catch (error) {
        errors.push(error)
        client.destroy()
      }
    }
    client.on("data", receive)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert(address && typeof address !== "string")
  return {
    proxy: `socks5://owned-user:owned%3Ap%40ss@127.0.0.1:${address.port}`,
    stats: () => ({ authenticated, connected }),
    verify: () => {
      if (errors.length) throw errors[0]
    },
    close: async () => {
      for (const timer of timers) clearTimeout(timer)
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

async function solve(proxy: string) {
  const input = parseLocalSolverInput({
    url: "https://example.com/",
    sitekey: "1x00000000000000000000AA",
    proxy,
    timeout: 60,
  })
  if (pool) {
    try {
      return {
        status: 200,
        body: await solveLocalTurnstile(input, {
          validateUrl: async () => {},
          networkProxy: (upstream, observer) => egress.proxyFor(upstream, observer),
          browser: () => ({
            acquireBrowser: (domain, budgetMs, options) => pool.acquire(domain, budgetMs, options?.signal),
            releaseBrowser: (handle) => pool.release(handle.id, handle.lease),
            loadSession: async () => undefined,
            saveSession: async () => {},
            invalidateSession: async () => {},
          }),
        }),
      }
    } catch (error) {
      return {
        status: error instanceof LocalSolverError ? error.statusCode : 500,
        body: { diagnostics: solverErrorDiagnostics(error) },
      }
    }
  }
  const process = Bun.spawn(
    [
      "curl",
      "-4",
      "--silent",
      "--show-error",
      "--max-time",
      "80",
      "--header",
      "Content-Type: application/json",
      "--user-agent",
      "trawl-solver-proxy-verification/1.0",
      "--data-binary",
      "@-",
      "--write-out",
      "\n%{http_code}",
      `${base}/solve`,
    ],
    { stdin: new TextEncoder().encode(JSON.stringify(input)), stdout: "pipe", stderr: "pipe" },
  )
  const [output, errors, code] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ])
  assert.equal(code, 0, errors)
  const split = output.lastIndexOf("\n")
  const status = Number(output.slice(split + 1))
  try {
    return { status, body: JSON.parse(output.slice(0, split)) }
  } catch {
    throw new Error(`Public solver returned HTTP ${status} without diagnostic JSON`)
  }
}

try {
  await pool?.init()
  for (const [name, delayMs, rejectAuth] of [
    ["authenticated SOCKS", 0, false],
    ["SDK delayed beyond 10 seconds", 12_000, false],
    ["rejected SOCKS credentials", 0, true],
  ] as const) {
    if (process.argv.includes("--auth-only") && !rejectAuth) continue
    const owned = await fixture(delayMs, rejectAuth)
    try {
      const started = Date.now()
      const result = await solve(owned.proxy)
      const diagnostics = result.body.diagnostics
      owned.verify()
      console.log(
        JSON.stringify({
          name,
          status: result.status,
          durationMs: Date.now() - started,
          ...owned.stats(),
          reason: diagnostics?.reason,
          sdk: diagnostics?.sdk,
          network: diagnostics?.network,
          proxyConnections: diagnostics?.proxyConnections,
          stages: diagnostics?.stages,
        }),
      )
      if (rejectAuth) {
        assert.equal(result.status, 422)
        assert.equal(owned.stats().connected, 0)
        assert.equal(diagnostics?.reason, "proxy-authentication-failed")
      } else {
        assert.equal(result.status, 200, `${name}: ${diagnostics?.reason}`)
        assert.equal(result.body.token, "XXXX.DUMMY.TOKEN.XXXX")
        assert.equal(diagnostics?.sdk?.loaded, true)
        assert(owned.stats().authenticated > 0 && owned.stats().connected > 0)
      }
    } finally {
      await owned.close()
    }
  }
} finally {
  await egress.close()
  await pool?.shutdown(0)
}
