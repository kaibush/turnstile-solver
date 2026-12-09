import { readFileSync } from "node:fs"
import { Elysia } from "elysia"

const page = readFileSync(new URL("./solverDocs.html", import.meta.url), "utf8")

export function solverDocsRoute() {
  const render = () =>
    new Response(page, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    })
  return new Elysia().get("/solver-docs", render).get("/docs", render)
}
