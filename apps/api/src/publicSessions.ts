import { RequestValidationError } from "@trawl/tiers"

const PUBLIC_SESSION_ID = /^public-[0-9a-f]{32}$/
const OPERATIONS = new Set(["scrape", "eval", "click", "type", "solveCaptchas"])

/** The domain proxy marks these calls; random IDs are scoped to public-only sessions. */
export function restrictPublicSessionRequest(
  request: Request,
  body: unknown,
  lookup: (id: string) => { publicOnly?: boolean } | undefined,
): void {
  if (request.headers.get("x-trawl-public-session") !== "1") return
  const path = new URL(request.url).pathname
  function deny(message: string, status = 404): never {
    throw new RequestValidationError(message, status)
  }
  if (path === "/sessions" && request.method === "POST") {
    if (!body || typeof body !== "object" || Array.isArray(body)) deny("Request body must be a JSON object", 400)
    const input = body as Record<string, unknown>
    input.id ??= `public-${crypto.randomUUID().replaceAll("-", "")}`
    if (typeof input.id !== "string" || !PUBLIC_SESSION_ID.test(input.id))
      deny("Public session IDs must be public- followed by 32 lowercase hexadecimal characters", 400)
    input.publicOnly = true
    return
  }
  const match = /^\/sessions\/(public-[0-9a-f]{32})(?:\/([^/]+))?$/.exec(path)
  if (
    !match ||
    (!(request.method === "DELETE" && !match[2]) && !(request.method === "POST" && OPERATIONS.has(match[2] ?? "")))
  )
    deny("Public session operation is not available")
  let options: { publicOnly?: boolean } | undefined
  try {
    options = lookup(match[1])
  } catch {
    deny("Public session is missing or expired")
  }
  if (!options) deny("Public session is unavailable")
  if (!options.publicOnly) deny("This session is not available through the public API", 403)
}
