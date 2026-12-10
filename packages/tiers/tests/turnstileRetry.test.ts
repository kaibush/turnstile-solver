import { expect, test } from "bun:test"
import type { Page } from "patchright"
import { solveTurnstile } from "../src/solvers/turnstile"

function fixture(requiredClicks: number) {
  const clicks: number[] = []
  const frame = {
    url: () => "https://challenges.cloudflare.com/turnstile/widget",
    evaluateHandle: async () => {
      throw new Error("Shadow root unavailable")
    },
    locator: () => ({
      first: () => ({
        isVisible: async () => true,
        click: async () => {
          clicks.push(Date.now())
        },
      }),
    }),
  }
  const page = {
    evaluate: async () => clicks.length >= requiredClicks,
    evaluateHandle: async () => ({
      evaluate: async (read: any) => read({ verified: () => clicks.length >= requiredClicks, disconnect() {} }),
      dispose: async () => {},
    }),
    frames: () => [frame],
  }
  return { page: page as unknown as Page, clicks }
}

test("embedded Turnstile can retry before the remaining budget is too short to click", async () => {
  const { page, clicks } = fixture(2)
  const events: string[] = []
  expect(await solveTurnstile(page, 4500, undefined, (event) => events.push(event))).toBe(true)
  expect(clicks).toHaveLength(2)
  expect((clicks[1] ?? 0) - (clicks[0] ?? 0)).toBeGreaterThanOrEqual(1500)
  expect(events).toEqual(["rendered", "clicked", "clicked", "verified"])
})

test("a verified embedded Turnstile token prevents further clicks", async () => {
  const { page, clicks } = fixture(1)
  expect(await solveTurnstile(page, 4500)).toBe(true)
  expect(clicks).toHaveLength(1)
})

test("transient Cloudflare error callback triggers widget reset and recovers cleanly", async () => {
  let resetCalls = 0
  let verified = false
  let errorCodes = ["300010"]
  const events: string[] = []
  const frame = {
    url: () => "https://challenges.cloudflare.com/turnstile/widget",
    evaluateHandle: async () => {
      throw new Error("Shadow root unavailable")
    },
    locator: () => ({
      first: () => ({
        isVisible: async () => false,
        click: async () => {},
      }),
    }),
  }
  const page = {
    evaluateHandle: async () => ({
      evaluate: async (read: any) =>
        read({
          verified: () => verified,
          rendered: () => true,
          signals: () => ({ errorCodes, expiredCount: 0, timeoutCount: 0 }),
          reset: () => {
            resetCalls++
            verified = true
            errorCodes = []
            return true
          },
          disconnect() {},
        }),
      dispose: async () => {},
    }),
    frames: () => [frame],
  }
  expect(await solveTurnstile(page as unknown as Page, 15_000, undefined, (event) => events.push(event))).toBe(true)
  expect(resetCalls).toBe(1)
  expect(events).toEqual(["rendered", "reset", "verified"])
})

test("fatal Cloudflare config errors do not trigger pointless widget resets", async () => {
  let resetCalls = 0
  const events: string[] = []
  const frame = {
    url: () => "https://challenges.cloudflare.com/turnstile/widget",
    evaluateHandle: async () => {
      throw new Error("Shadow root unavailable")
    },
    locator: () => ({
      first: () => ({
        isVisible: async () => false,
        click: async () => {},
      }),
    }),
  }
  const page = {
    evaluateHandle: async () => ({
      evaluate: async (read: any) =>
        read({
          verified: () => false,
          rendered: () => true,
          signals: () => ({ errorCodes: ["110200"], expiredCount: 0, timeoutCount: 0 }),
          reset: () => {
            resetCalls++
            return true
          },
          disconnect() {},
        }),
      dispose: async () => {},
    }),
    frames: () => [frame],
  }
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 350)
  await expect(
    solveTurnstile(page as unknown as Page, 15_000, controller.signal, (e) => events.push(e)),
  ).rejects.toThrow()
  expect(resetCalls).toBe(0)
  expect(events).toEqual(["rendered"])
})
