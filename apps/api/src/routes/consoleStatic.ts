import { existsSync, statSync } from "node:fs"
import { dirname, extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { Elysia } from "elysia"

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
}

const DEFAULT_DIST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../console/dist")

function contentTypeFor(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

function isInsideRoot(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + sep)
}

function missingConsoleResponse(request: Request): Response {
  const accept = request.headers.get("accept") ?? ""
  if (accept.includes("text/html")) {
    return new Response(
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Trawl Console Not Built</title></head>
<body style="font-family:system-ui,sans-serif;max-width:560px;margin:64px auto;padding:0 16px;color:#111">
  <h1>Trawl Console Not Built</h1>
  <p>The console frontend bundle (<code>apps/console/dist/index.html</code>) has not been built yet.</p>
  <p>Run the console build to enable the web management interface.</p>
</body>
</html>`,
      {
        status: 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    )
  }
  return Response.json(
    {
      ok: false,
      error: "Console frontend is not built yet (missing apps/console/dist/index.html)",
      errorCode: "CONSOLE_NOT_BUILT",
    },
    {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    },
  )
}

function serveConsoleAsset(distRoot: string, rawWildcard: string, request: Request): Response {
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(rawWildcard)
  } catch {
    return Response.json({ ok: false, error: "Malformed request path", errorCode: "BAD_REQUEST" }, { status: 400 })
  }

  if (decodedPath.includes("\0")) {
    return Response.json({ ok: false, error: "Forbidden path", errorCode: "FORBIDDEN" }, { status: 403 })
  }

  const normalizedRel = decodedPath.replace(/^\/+/, "")
  if (normalizedRel.split(/[\\/]/).includes("..")) {
    return Response.json({ ok: false, error: "Forbidden path", errorCode: "FORBIDDEN" }, { status: 403 })
  }

  const root = resolve(distRoot)
  if (normalizedRel) {
    const candidate = resolve(root, normalizedRel)
    if (!isInsideRoot(root, candidate)) {
      return Response.json({ ok: false, error: "Forbidden path", errorCode: "FORBIDDEN" }, { status: 403 })
    }
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isFile()) {
          const isImmutableAsset = normalizedRel.startsWith("assets/")
          return new Response(Bun.file(candidate), {
            headers: {
              "Content-Type": contentTypeFor(candidate),
              "Cache-Control": isImmutableAsset ? "public, max-age=31536000, immutable" : "public, max-age=300",
            },
          })
        }
      } catch {
        /* Fall through to SPA fallback. */
      }
    }
    if (normalizedRel.startsWith("assets/")) {
      return Response.json({ ok: false, error: "Asset not found", errorCode: "NOT_FOUND" }, { status: 404 })
    }
  }

  const indexFile = join(root, "index.html")
  if (!existsSync(indexFile)) {
    return missingConsoleResponse(request)
  }

  return new Response(Bun.file(indexFile), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}

export function consoleStaticRoute(distDir = DEFAULT_DIST_DIR) {
  return new Elysia()
    .get("/console", ({ request }) => {
      const pathname = new URL(request.url).pathname
      if (!pathname.endsWith("/")) {
        return new Response(null, { status: 302, headers: { Location: "console/" } })
      }
      return serveConsoleAsset(distDir, "", request)
    })
    .get("/console/*", ({ params, request }) => {
      const wildcard = (params as Record<string, string | undefined>)["*"] ?? ""
      return serveConsoleAsset(distDir, wildcard, request)
    })
    .get("/assets/*", ({ params, request }) => {
      const wildcard = (params as Record<string, string | undefined>)["*"] ?? ""
      return serveConsoleAsset(distDir, `assets/${wildcard}`, request)
    })
}
