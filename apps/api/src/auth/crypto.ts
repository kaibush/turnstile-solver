import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { GeneratedApiKey, JwtPayload, UserRole } from "./types"

const JWT_HEADER = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")
const API_KEY_PREFIX = "sk-trawl-"
const ENCRYPTED_PREFIX = "v1:"

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id" })
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash) return false
  try {
    return await Bun.password.verify(password, hash)
  } catch {
    return false
  }
}

export function signJwt(
  payload: { sub: string; role: UserRole; username: string },
  secret: string,
  ttlSeconds = 7 * 86400,
): string {
  const now = Math.floor(Date.now() / 1000)
  const fullPayload: JwtPayload = {
    sub: payload.sub,
    role: payload.role,
    username: payload.username,
    iat: now,
    exp: now + ttlSeconds,
  }
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload)).toString("base64url")
  const signingInput = `${JWT_HEADER}.${encodedPayload}`
  const signature = createHmac("sha256", secret).update(signingInput).digest("base64url")
  return `${signingInput}.${signature}`
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  if (!token || !secret) return null
  const parts = token.split(".")
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts
  if (!headerB64 || !payloadB64 || !sigB64) return null

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as { alg?: unknown; typ?: unknown }
    if (header.alg !== "HS256") return null
  } catch {
    return null
  }

  const signingInput = `${headerB64}.${payloadB64}`
  const expectedSig = createHmac("sha256", secret).update(signingInput).digest()
  let providedSig: Buffer
  try {
    providedSig = Buffer.from(sigB64, "base64url")
  } catch {
    return null
  }
  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Partial<JwtPayload>
    if (
      typeof parsed.sub !== "string" ||
      !parsed.sub ||
      typeof parsed.username !== "string" ||
      (parsed.role !== "admin" && parsed.role !== "user") ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return null
    }
    const now = Math.floor(Date.now() / 1000)
    if (parsed.exp <= now) return null
    return {
      sub: parsed.sub,
      role: parsed.role,
      username: parsed.username,
      iat: parsed.iat,
      exp: parsed.exp,
    }
  } catch {
    return null
  }
}

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex")
}

export function maskApiKey(keyPrefix: string, keySuffix: string): string {
  return `${keyPrefix}****${keySuffix}`
}

export function generateApiKey(): GeneratedApiKey {
  const randomPart = randomBytes(24).toString("base64url")
  const rawKey = `${API_KEY_PREFIX}${randomPart}`
  const keyPrefix = rawKey.slice(0, 14)
  const keySuffix = rawKey.slice(-4)
  const keyHash = hashApiKey(rawKey)
  return { rawKey, keyPrefix, keySuffix, keyHash }
}

function deriveAesKey(secretHex: string): Buffer {
  return createHash("sha256").update(secretHex).digest()
}

export function encryptSecret(plaintext: string, secretHex: string): string {
  const key = deriveAesKey(secretHex)
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${ENCRYPTED_PREFIX}${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`
}

export function decryptSecret(ciphertext: string, secretHex: string): string {
  if (!ciphertext.startsWith(ENCRYPTED_PREFIX)) {
    throw new Error("Unsupported encrypted secret format")
  }
  const body = ciphertext.slice(ENCRYPTED_PREFIX.length)
  const parts = body.split(".")
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted secret")
  }
  const [ivB64, tagB64, dataB64] = parts
  const key = deriveAesKey(secretHex)
  const iv = Buffer.from(ivB64, "base64url")
  const authTag = Buffer.from(tagB64, "base64url")
  const data = Buffer.from(dataB64, "base64url")
  const decipher = createDecipheriv("aes-256-gcm", key, iv)
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
  return decrypted.toString("utf8")
}
