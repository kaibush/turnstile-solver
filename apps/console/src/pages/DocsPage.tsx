import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Key,
  Layers,
  Lock,
  Play,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { CopyButton } from "../components/ui/CopyButton"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { api, getPublicGatewayUrl } from "../lib/api"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem } from "../types/api"

type CodeLang = "curl" | "python" | "node"
type AuthStyle = "bearer" | "x-api-key" | "clientKey" | "query"

interface ParamDoc {
  name: string
  type: string
  required?: boolean
  defaultVal?: string
  descZh: string
  descEn: string
}

interface EndpointDoc {
  id: string
  method: "POST" | "GET / POST"
  path: string
  secondaryPath?: string
  scope: "solver" | "scrape"
  titleZh: string
  titleEn: string
  summaryZh: string
  summaryEn: string
  params: ParamDoc[]
  responseJson: string
  buildCode: (lang: CodeLang, baseUrl: string, apiKey: string, authStyle: AuthStyle) => string
}

function maskKeyForDisplay(raw: string): string {
  if (!raw || raw.length <= 16) return raw || "sk-trawl-YOUR_API_KEY"
  return `${raw.slice(0, 12)}••••••••${raw.slice(-4)}`
}

function authHeaderCurl(apiKey: string, style: AuthStyle): string {
  if (style === "x-api-key") return `  -H "X-API-Key: ${apiKey}" \\`
  return `  -H "Authorization: Bearer ${apiKey}" \\`
}

function authHeaderPython(apiKey: string, style: AuthStyle): string {
  if (style === "x-api-key") return `"X-API-Key": "${apiKey}"`
  return `"Authorization": "Bearer ${apiKey}"`
}

function authHeaderNode(apiKey: string, style: AuthStyle): string {
  if (style === "x-api-key") return `"X-API-Key": "${apiKey}"`
  return `"Authorization": "Bearer ${apiKey}"`
}

const ENDPOINTS: EndpointDoc[] = [
  {
    id: "solve",
    method: "POST",
    path: "/solve",
    scope: "solver",
    titleZh: "Turnstile 同步解码",
    titleEn: "Turnstile Synchronous Solve",
    summaryZh: "单次 HTTP 请求直接等待并返回 Cloudflare Turnstile Token 与匹配的 User-Agent，最适合快速接入。",
    summaryEn:
      "Single blocking HTTP request that returns the solved Cloudflare Turnstile token and matching User-Agent.",
    params: [
      {
        name: "url",
        type: "string",
        required: true,
        descZh: "部署了 Turnstile 验证组件的目标页面 URL",
        descEn: "Target page URL hosting the Turnstile challenge widget",
      },
      {
        name: "sitekey",
        type: "string",
        required: true,
        descZh: "Cloudflare Turnstile 站点密钥 (data-sitekey)",
        descEn: "Cloudflare Turnstile sitekey (data-sitekey)",
      },
      {
        name: "action",
        type: "string",
        descZh: "可选的自定义验证动作名 (cAction)",
        descEn: "Optional custom widget action name",
      },
      {
        name: "cdata",
        type: "string",
        descZh: "可选的自定义 cData 载荷",
        descEn: "Optional custom cData payload",
      },
      {
        name: "proxy",
        type: "string",
        descZh: "可选上游代理 URL（http/https/socks5）",
        descEn: "Optional upstream proxy URL (http/https/socks5)",
      },
      {
        name: "userAgent",
        type: "string",
        descZh: "指定浏览器求解时使用的 User-Agent",
        descEn: "Custom User-Agent used during browser solve",
      },
      {
        name: "timeout",
        type: "number",
        defaultVal: "60",
        descZh: "超时时间（秒），范围 5 - 180",
        descEn: "Solve timeout in seconds (5 - 180)",
      },
    ],
    responseJson: `{
  "token": "0.aBcDeFgHiJkLmNoPqRsTuVwXyZ_1234567890...",
  "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ...",
  "elapsed": 3.42
}`,
    buildCode: (lang, baseUrl, apiKey, authStyle) => {
      if (lang === "curl") {
        const useClientKey = authStyle === "clientKey"
        const headerLine = useClientKey ? "" : `\n${authHeaderCurl(apiKey, authStyle)}`
        const bodyKeyLine = useClientKey ? `\n    "clientKey": "${apiKey}",` : ""
        return `curl -X POST "${baseUrl}/solve" \\${headerLine}
  -H "Content-Type: application/json" \\
  -d '{${bodyKeyLine}
    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "timeout": 60
  }'`
      }
      if (lang === "python") {
        const useClientKey = authStyle === "clientKey"
        const headersBlock = useClientKey
          ? `headers = {"Content-Type": "application/json"}`
          : `headers = {\n    ${authHeaderPython(apiKey, authStyle)},\n    "Content-Type": "application/json",\n}`
        const clientKeyLine = useClientKey ? `    "clientKey": "${apiKey}",\n` : ""
        return `import requests

url = "${baseUrl}/solve"
${headersBlock}
payload = {
${clientKeyLine}    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "timeout": 60,
}

resp = requests.post(url, json=payload, headers=headers, timeout=90)
resp.raise_for_status()
data = resp.json()
print("Token:", data["token"])
print("User-Agent:", data["user_agent"])`
      }
      const useClientKey = authStyle === "clientKey"
      const headerLine = useClientKey
        ? `    "Content-Type": "application/json",`
        : `    ${authHeaderNode(apiKey, authStyle)},\n    "Content-Type": "application/json",`
      const clientKeyLine = useClientKey ? `    clientKey: "${apiKey}",\n` : ""
      return `const response = await fetch("${baseUrl}/solve", {
  method: "POST",
  headers: {
${headerLine}
  },
  body: JSON.stringify({
${clientKeyLine}    url: "https://example.com/",
    sitekey: "1x00000000000000000000AA",
    timeout: 60,
  }),
})

if (!response.ok) {
  throw new Error(\`Solve failed: \${response.status} \${await response.text()}\`)
}

const data = await response.json()
console.log("Turnstile Token:", data.token)`
    },
  },
  {
    id: "capsolver",
    method: "POST",
    path: "/createTask",
    secondaryPath: "POST /getTaskResult",
    scope: "solver",
    titleZh: "Capsolver 兼容异步接口",
    titleEn: "Capsolver-Compatible Async API",
    summaryZh:
      "与 Capsolver / 2Captcha 生态无缝兼容：先调用 /createTask 获取 taskId，再轮询 /getTaskResult 获取最终 Token。",
    summaryEn:
      "Drop-in compatible with Capsolver clients: submit via /createTask and poll /getTaskResult until status is ready.",
    params: [
      {
        name: "clientKey",
        type: "string",
        descZh: "API 密钥（也可通过 Authorization Bearer 或 X-API-Key 传递）",
        descEn: "API key (alternatively pass via Authorization Bearer or X-API-Key header)",
      },
      {
        name: "task.type",
        type: '"TurnstileTaskProxyless" | "TurnstileTask"',
        required: true,
        descZh: "任务类型；使用代理时设为 TurnstileTask 并提供 task.proxy",
        descEn: "Task type; use TurnstileTask when providing task.proxy",
      },
      {
        name: "task.websiteURL",
        type: "string",
        required: true,
        descZh: "目标页面完整 URL",
        descEn: "Full target page URL",
      },
      {
        name: "task.websiteKey",
        type: "string",
        required: true,
        descZh: "Turnstile sitekey",
        descEn: "Turnstile sitekey",
      },
      {
        name: "task.action / task.data",
        type: "string",
        descZh: "可选 action 与 cdata 参数",
        descEn: "Optional action and cdata fields",
      },
    ],
    responseJson: `// 1. POST /createTask
{
  "errorId": 0,
  "taskId": "8f2b1c9d-4a3e-4b7f-9e1a-2c5d6f7a8b9c"
}

// 2. POST /getTaskResult (ready)
{
  "errorId": 0,
  "status": "ready",
  "solution": {
    "token": "0.aBcDeFgHiJkLmNoPqRsTuVwXyZ...",
    "userAgent": "Mozilla/5.0 ...",
    "user_agent": "Mozilla/5.0 ..."
  },
  "elapsed_time": 3.18
}`,
    buildCode: (lang, baseUrl, apiKey, authStyle) => {
      if (lang === "curl") {
        const hdr = authStyle === "clientKey" ? "" : `\n${authHeaderCurl(apiKey, authStyle)}`
        return `# Step 1: Create Task
curl -X POST "${baseUrl}/createTask" \\${hdr}
  -H "Content-Type: application/json" \\
  -d '{
    "clientKey": "${apiKey}",
    "task": {
      "type": "TurnstileTaskProxyless",
      "websiteURL": "https://example.com/",
      "websiteKey": "1x00000000000000000000AA"
    }
  }'

# Step 2: Poll Result
curl -X POST "${baseUrl}/getTaskResult" \\${hdr}
  -H "Content-Type: application/json" \\
  -d '{
    "clientKey": "${apiKey}",
    "taskId": "<TASK_ID_FROM_STEP_1>"
  }'`
      }
      if (lang === "python") {
        return `import time
import requests

BASE_URL = "${baseUrl}"
API_KEY = "${apiKey}"

# 1. 创建异步解码任务
create_resp = requests.post(
    f"{BASE_URL}/createTask",
    headers={${authHeaderPython(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)}},
    json={
        "clientKey": API_KEY,
        "task": {
            "type": "TurnstileTaskProxyless",
            "websiteURL": "https://example.com/",
            "websiteKey": "1x00000000000000000000AA",
        },
    },
    timeout=30,
).json()

if create_resp.get("errorId") != 0:
    raise RuntimeError(create_resp)

task_id = create_resp["taskId"]

# 2. 轮询解码结果
for _ in range(40):
    time.sleep(1.5)
    result = requests.post(
        f"{BASE_URL}/getTaskResult",
        json={"clientKey": API_KEY, "taskId": task_id},
        timeout=30,
    ).json()
    if result.get("errorId") != 0:
        raise RuntimeError(result)
    if result.get("status") == "ready":
        print("Solved Token:", result["solution"]["token"])
        break`
      }
      return `const BASE_URL = "${baseUrl}"
const API_KEY = "${apiKey}"

// 1. Create async task
const created = await fetch(\`\${BASE_URL}/createTask\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ${authHeaderNode(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)},
  },
  body: JSON.stringify({
    clientKey: API_KEY,
    task: {
      type: "TurnstileTaskProxyless",
      websiteURL: "https://example.com/",
      websiteKey: "1x00000000000000000000AA",
    },
  }),
}).then((r) => r.json())

if (created.errorId !== 0) throw new Error(created.errorDescription)

// 2. Poll task result
while (true) {
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const res = await fetch(\`\${BASE_URL}/getTaskResult\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientKey: API_KEY, taskId: created.taskId }),
  }).then((r) => r.json())

  if (res.errorId !== 0) throw new Error(res.errorDescription)
  if (res.status === "ready") {
    console.log("Solved Token:", res.solution.token)
    break
  }
}`
    },
  },
  {
    id: "turnstile",
    method: "GET / POST",
    path: "/turnstile",
    secondaryPath: "GET /result?id=<taskId>",
    scope: "solver",
    titleZh: "轻量异步任务接口",
    titleEn: "Lightweight Async Task API",
    summaryZh: "兼容传统 Turnstile-Solver URL 查询参数风格，支持 GET/POST 提交任务与 GET /result 轮询。",
    summaryEn: "Lightweight query/body compatible task submission with simple GET /result?id= polling.",
    params: [
      {
        name: "url",
        type: "string",
        required: true,
        descZh: "目标页面 URL",
        descEn: "Target page URL",
      },
      {
        name: "sitekey",
        type: "string",
        required: true,
        descZh: "Turnstile sitekey",
        descEn: "Turnstile sitekey",
      },
      {
        name: "key",
        type: "string",
        descZh: "使用 GET 调用时可通过 Query 参数 ?key=sk-... 传递密钥",
        descEn: "Optional API key query parameter ?key=sk-... for GET calls",
      },
      {
        name: "timeout",
        type: "number",
        defaultVal: "60",
        descZh: "超时秒数",
        descEn: "Timeout in seconds",
      },
    ],
    responseJson: `// GET /turnstile?url=...&sitekey=...
{ "errorId": 0, "taskId": "c3d4e5f6-..." }

// GET /result?id=c3d4e5f6-...
{
  "errorId": 0,
  "status": "ready",
  "solution": {
    "token": "0.aBcDeFgHiJ...",
    "userAgent": "Mozilla/5.0 ..."
  },
  "elapsed_time": 2.95
}`,
    buildCode: (lang, baseUrl, apiKey, authStyle) => {
      const useQuery = authStyle === "query"
      if (lang === "curl") {
        if (useQuery) {
          return `# Submit via GET + query key
curl "${baseUrl}/turnstile?url=https://example.com/&sitekey=1x00000000000000000000AA&key=${apiKey}"

# Poll result
curl "${baseUrl}/result?id=<TASK_ID>&key=${apiKey}"`
        }
        return `# Submit via POST
curl -X POST "${baseUrl}/turnstile" \\
${authHeaderCurl(apiKey, authStyle)}
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com/", "sitekey": "1x00000000000000000000AA"}'

# Poll result
curl "${baseUrl}/result?id=<TASK_ID>" \\
${authHeaderCurl(apiKey, authStyle).replace(" \\", "")}`
      }
      if (lang === "python") {
        return `import time
import requests

headers = {${authHeaderPython(apiKey, authStyle === "query" || authStyle === "clientKey" ? "bearer" : authStyle)}}
r = requests.get(
    "${baseUrl}/turnstile",
    params={"url": "https://example.com/", "sitekey": "1x00000000000000000000AA"},
    headers=headers,
).json()
task_id = r["taskId"]

while True:
    time.sleep(1.5)
    res = requests.get("${baseUrl}/result", params={"id": task_id}, headers=headers).json()
    if res.get("status") == "ready":
        print(res["solution"]["token"])
        break`
      }
      return `const headers = { ${authHeaderNode(apiKey, authStyle === "query" || authStyle === "clientKey" ? "bearer" : authStyle)} }
const params = new URLSearchParams({
  url: "https://example.com/",
  sitekey: "1x00000000000000000000AA",
})

const { taskId } = await fetch(\`${baseUrl}/turnstile?\${params}\`, { headers }).then((r) => r.json())
const result = await fetch(\`${baseUrl}/result?id=\${taskId}\`, { headers }).then((r) => r.json())
console.log(result)`
    },
  },
  {
    id: "cf_clearance",
    method: "POST",
    path: "/cf_clearance",
    secondaryPath: "GET /cf_clearance",
    scope: "solver",
    titleZh: "Cloudflare Clearance Cookie 获取",
    titleEn: "Cloudflare Clearance Cookie Solver",
    summaryZh: "自动通过 Cloudflare 5 秒盾 / Managed Challenge 并返回可用的 cf_clearance Cookie 及匹配的 User-Agent。",
    summaryEn:
      "Solves Cloudflare Managed Challenge / JS challenge and returns a reusable cf_clearance cookie with matching User-Agent.",
    params: [
      {
        name: "url",
        type: "string",
        required: true,
        descZh: "受 Cloudflare 保护的目标页面 URL",
        descEn: "Cloudflare-protected target URL",
      },
      {
        name: "proxy",
        type: "string",
        descZh: "可选代理 URL（建议与后续复用 Cookie 的出口 IP 保持一致）",
        descEn: "Optional proxy URL (recommended to match your downstream egress IP)",
      },
      {
        name: "userAgent",
        type: "string",
        descZh: "可选自定义 User-Agent",
        descEn: "Optional custom User-Agent",
      },
      {
        name: "timeout",
        type: "number",
        defaultVal: "60",
        descZh: "求解超时时间（秒）",
        descEn: "Timeout in seconds",
      },
    ],
    responseJson: `{
  "errorId": 0,
  "status": "ready",
  "solution": {
    "token": "...",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ...",
    "cf_clearance": {
      "name": "cf_clearance",
      "value": "xyz123...",
      "domain": ".example.com",
      "path": "/"
    },
    "elapsed": 4.82
  }
}`,
    buildCode: (lang, baseUrl, apiKey, authStyle) => {
      if (lang === "curl") {
        return `curl -X POST "${baseUrl}/cf_clearance" \\
${authHeaderCurl(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)}
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/",
    "timeout": 60
  }'`
      }
      if (lang === "python") {
        return `import requests

resp = requests.post(
    "${baseUrl}/cf_clearance",
    headers={
        ${authHeaderPython(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)},
        "Content-Type": "application/json",
    },
    json={"url": "https://example.com/", "timeout": 60},
    timeout=90,
)
solution = resp.json()["solution"]
print("cf_clearance:", solution.get("cf_clearance"))
print("User-Agent:", solution.get("user_agent"))`
      }
      return `const res = await fetch("${baseUrl}/cf_clearance", {
  method: "POST",
  headers: {
    ${authHeaderNode(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)},
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ url: "https://example.com/", timeout: 60 }),
}).then((r) => r.json())

console.log("Clearance cookie:", res.solution?.cf_clearance)`
    },
  },
  {
    id: "scrape",
    method: "POST",
    path: "/scrape",
    secondaryPath: "/read · /extract · /v1",
    scope: "scrape",
    titleZh: "智能分层抓取与 FlareSolverr 兼容",
    titleEn: "Tiered Web Scrape & FlareSolverr /v1",
    summaryZh:
      "支持 TLS 指纹直连到真实浏览器自动降级升级抓取，提供 /scrape（原始 HTML）、/read（Markdown 正文）、/extract（结构化提取）与 /v1（FlareSolverr 协议）。",
    summaryEn:
      "Multi-tier anti-bot scraping with automatic escalation: /scrape (HTML), /read (Markdown), /extract (structured data), and /v1 (FlareSolverr protocol).",
    params: [
      {
        name: "url",
        type: "string",
        required: true,
        descZh: "目标网页 URL",
        descEn: "Target webpage URL",
      },
      {
        name: "maxTier",
        type: "1 | 2 | 3",
        defaultVal: "3",
        descZh: "最高允许升级的抓取层级（1=HTTP, 2=TLS Impersonation, 3=Browser）",
        descEn: "Maximum escalation tier (1=HTTP, 2=TLS impersonation, 3=Browser)",
      },
      {
        name: "proxy",
        type: "string",
        descZh: "可选代理 URL",
        descEn: "Optional proxy URL",
      },
      {
        name: "headers",
        type: "Record<string, string>",
        descZh: "附加自定义请求头",
        descEn: "Additional custom HTTP headers",
      },
    ],
    responseJson: `{
  "status": 200,
  "url": "https://example.com/",
  "html": "<!doctype html><html>...</html>",
  "tier": 2,
  "cookies": [],
  "requestId": "req_01J..."
}`,
    buildCode: (lang, baseUrl, apiKey, authStyle) => {
      if (lang === "curl") {
        return `# Native /scrape (requires 'scrape' scope)
curl -X POST "${baseUrl}/scrape" \\
${authHeaderCurl(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)}
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/",
    "maxTier": 3
  }'

# FlareSolverr compatible /v1
curl -X POST "${baseUrl}/v1" \\
${authHeaderCurl(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)}
  -H "Content-Type: application/json" \\
  -d '{"cmd": "request.get", "url": "https://example.com/", "maxTimeout": 60000}'`
      }
      if (lang === "python") {
        return `import requests

resp = requests.post(
    "${baseUrl}/read",
    headers={
        ${authHeaderPython(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)},
        "Content-Type": "application/json",
    },
    json={"url": "https://example.com/"},
    timeout=60,
)
print(resp.json())`
      }
      return `const res = await fetch("${baseUrl}/scrape", {
  method: "POST",
  headers: {
    ${authHeaderNode(apiKey, authStyle === "clientKey" ? "bearer" : authStyle)},
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ url: "https://example.com/", maxTier: 3 }),
}).then((r) => r.json())

console.log("Tier:", res.tier, "HTML length:", res.html?.length)`
    },
  },
]

const ERROR_CODES = [
  {
    status: 401,
    code: "ERROR_KEY_DOES_NOT_EXIST",
    tone: "rose" as const,
    zh: "未提供 API Key，或提供的密钥无效 / 已被删除",
    en: "Missing API key, or key does not exist / was revoked",
    fixZh: "请检查请求头 Authorization: Bearer / X-API-Key 或 body.clientKey 是否正确",
    fixEn: "Verify Authorization: Bearer, X-API-Key header, or body.clientKey",
  },
  {
    status: 403,
    code: "ERROR_KEY_DISABLED",
    tone: "rose" as const,
    zh: "API 密钥或其所属账号已被管理员禁用",
    en: "API key or its owning user account is disabled",
    fixZh: "前往「API 密钥」页面重新启用密钥或联系管理员",
    fixEn: "Re-enable the key in API Keys or contact an administrator",
  },
  {
    status: 403,
    code: "ERROR_KEY_EXPIRED",
    tone: "amber" as const,
    zh: "该 API 密钥已超过设定的有效期",
    en: "API key has passed its expiration timestamp",
    fixZh: "编辑密钥延长有效期，或创建新的 API 密钥",
    fixEn: "Extend the key expiration date or create a new API key",
  },
  {
    status: 403,
    code: "ERROR_SCOPE_DENIED",
    tone: "amber" as const,
    zh: "当前密钥未授权访问此接口作用域（如未勾选 scrape 或 sessions）",
    en: "Key lacks the required scope for this endpoint (solver / scrape / sessions)",
    fixZh: "在「API 密钥」中编辑该密钥并勾选对应权限范围",
    fixEn: "Edit the key to enable the required scope",
  },
  {
    status: 403,
    code: "ERROR_IP_NOT_ALLOWED",
    tone: "amber" as const,
    zh: "客户端出口 IP 不在该密钥配置的 IP 白名单内",
    en: "Client IP is not present in the key's IP allowlist",
    fixZh: "将服务器公网 IP 加入该密钥的白名单或清空 IP 白名单",
    fixEn: "Add the caller's public IP to the key allowlist or clear it",
  },
  {
    status: 429,
    code: "ERROR_RATE_LIMIT_EXCEEDED",
    tone: "amber" as const,
    zh: "触发单密钥每分钟请求数（RPM）限流保护",
    en: "Exceeded per-key requests per minute (RPM) limit",
    fixZh: "降低并发速率、加入退避重试，或调高密钥 RPM 配额",
    fixEn: "Throttle requests with backoff or increase the key's RPM limit",
  },
  {
    status: 402,
    code: "ERROR_ZERO_BALANCE",
    tone: "amber" as const,
    zh: "密钥额度或账户总额度已耗尽",
    en: "Key quota or account total quota has been exhausted",
    fixZh: "重置密钥额度或联系管理员为账号充值额度",
    fixEn: "Reset key quota or ask an administrator to increase account quota",
  },
  {
    status: 422,
    code: "ERROR_CAPTCHA_UNSOLVABLE",
    tone: "rose" as const,
    zh: "本地浏览器未能在超时内完成验证或目标站点拒绝验证",
    en: "Browser solver could not solve the challenge or target rejected it",
    fixZh: "检查 sitekey 与 url 是否匹配，适当增大 timeout 或配置高质量代理",
    fixEn: "Verify url/sitekey match, increase timeout, or use a clean proxy",
  },
  {
    status: 429,
    code: "ERROR_NO_SLOT_AVAILABLE",
    tone: "amber" as const,
    zh: "后端浏览器池并发槽位已满或异步队列达到上限",
    en: "Browser pool slots are saturated or pending task queue is full",
    fixZh: "稍等 1-3 秒后重试请求（建议指数退避）",
    fixEn: "Retry after 1–3 seconds using exponential backoff",
  },
]

export function DocsPage() {
  const { t } = useI18n()
  const baseUrl = useMemo(() => getPublicGatewayUrl(), [])

  const [keys, setKeys] = useState<ApiKeyItem[]>([])
  const [selectedKeyId, setSelectedKeyId] = useState<string>("")
  const [rawKey, setRawKey] = useState<string>("")
  const [customKey, setCustomKey] = useState<string>("")
  const [useCustomKey, setUseCustomKey] = useState(false)
  const [showRawInCode, setShowRawInCode] = useState(false)
  const [revealing, setRevealing] = useState(false)

  const [authStyle, setAuthStyle] = useState<AuthStyle>("bearer")
  const [codeLang, setCodeLang] = useState<CodeLang>("curl")
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    solve: true,
    capsolver: true,
    turnstile: false,
    cf_clearance: false,
    scrape: false,
  })
  const [activeSection, setActiveSection] = useState<string>("auth")

  useEffect(() => {
    let active = true
    api
      .listKeys({ scope: "personal" })
      .then((items) => {
        if (!active) return
        const activeKeys = items.filter((k) => k.status === "active")
        setKeys(items)
        if (activeKeys.length > 0) {
          setSelectedKeyId(activeKeys[0].id)
        } else if (items.length > 0) {
          setSelectedKeyId(items[0].id)
        }
      })
      .catch(() => {
        // Ignore if not loaded
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!selectedKeyId || useCustomKey) return
    let active = true
    setRevealing(true)
    api
      .revealKey(selectedKeyId)
      .then((res) => {
        if (active) setRawKey(res.rawKey)
      })
      .catch(() => {
        if (active) setRawKey("")
      })
      .finally(() => {
        if (active) setRevealing(false)
      })
    return () => {
      active = false
    }
  }, [selectedKeyId, useCustomKey])

  const effectiveRealKey = useMemo(() => {
    if (useCustomKey) return customKey.trim() || "sk-trawl-YOUR_API_KEY"
    return rawKey || "sk-trawl-YOUR_API_KEY"
  }, [useCustomKey, customKey, rawKey])

  const displayKeyForCode = useMemo(() => {
    if (showRawInCode) return effectiveRealKey
    return maskKeyForDisplay(effectiveRealKey)
  }, [showRawInCode, effectiveRealKey])

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }, [])

  const scrollToSection = useCallback((id: string) => {
    setActiveSection(id)
    if (ENDPOINTS.some((ep) => ep.id === id)) {
      setExpandedIds((prev) => ({ ...prev, [id]: true }))
    }
    const el = document.getElementById(`doc-sec-${id}`)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }, [])

  const authCards: Array<{
    id: AuthStyle
    title: string
    badgeZh: string
    badgeEn: string
    snippet: string
    supportZh: string
    supportEn: string
  }> = [
    {
      id: "bearer",
      title: "Authorization: Bearer",
      badgeZh: "推荐 · 全接口",
      badgeEn: "Recommended · All",
      snippet: `Authorization: Bearer ${displayKeyForCode}`,
      supportZh: "支持全部 /solve、/createTask、/cf_clearance、/scrape、/v1、/sessions",
      supportEn: "Supported across all solver, scrape, and session endpoints",
    },
    {
      id: "x-api-key",
      title: "X-API-Key Header",
      badgeZh: "简洁 · 全接口",
      badgeEn: "Simple · All",
      snippet: `X-API-Key: ${displayKeyForCode}`,
      supportZh: "适合反向代理或避免与上游 Authorization 头冲突的场景",
      supportEn: "Ideal when avoiding conflicts with upstream Authorization headers",
    },
    {
      id: "clientKey",
      title: "JSON Body clientKey",
      badgeZh: "Capsolver 兼容",
      badgeEn: "Capsolver Compat",
      snippet: `{ "clientKey": "${displayKeyForCode}", ... }`,
      supportZh: "专为 /createTask、/getTaskResult 与 /solve 提供的零改动兼容字段",
      supportEn: "Drop-in field for /createTask, /getTaskResult, and /solve",
    },
    {
      id: "query",
      title: "Query ?key=...",
      badgeZh: "GET 快捷",
      badgeEn: "GET Quick",
      snippet: `?key=${displayKeyForCode}`,
      supportZh: "适用于 GET /turnstile、/result、/cf_clearance 等便捷查询调用",
      supportEn: "Handy for GET /turnstile, /result, and /cf_clearance calls",
    },
  ]

  const navItems = [
    { id: "auth", labelZh: "鉴权方式", labelEn: "Authentication" },
    ...ENDPOINTS.map((ep) => ({
      id: ep.id,
      labelZh: ep.path,
      labelEn: ep.path,
    })),
    { id: "errors", labelZh: "错误码速查", labelEn: "Error Codes" },
  ]

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200/80 bg-blue-50 px-3 py-1 text-[11px] font-medium tracking-wide text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300">
            <BookOpen className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            {t("开发者接入中心", "Developer Reference")}
          </div>
          <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
            {t("交互式 API 接入文档", "Interactive API Documentation")}
          </h1>
          <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">
            {t(
              "选择您的 API 密钥，下方所有 cURL / Python / Node.js 示例将实时注入您的网关地址与真实凭据。",
              "Select an API key below to dynamically populate all cURL, Python, and Node.js snippets with your live endpoint.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="#/keys"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-xs font-medium text-[#18181B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#F4F4F5] dark:hover:bg-[#2A2F3D]"
          >
            <Key className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            {t("管理 API 密钥", "Manage Keys")}
          </a>
          <a
            href="#/playground"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-3.5 py-2 text-xs font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
          >
            <Play className="h-3.5 w-3.5" />
            {t("前往在线实验室", "Open Playground")}
            <ArrowRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Live Configurator Bar */}
      <SpotlightCard className="p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Base URL */}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
              <Globe className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              {t("网关 Base URL", "Gateway Base URL")}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {t("在线", "Live")}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <code className="truncate rounded-lg border border-slate-200/80 bg-[#F8F9FB] px-3 py-1.5 font-mono text-xs text-[#18181B] dark:border-white/[0.08] dark:bg-[#14171F] dark:text-[#F4F4F5]">
                {baseUrl}
              </code>
              <CopyButton text={baseUrl} label={t("复制地址", "Copy URL")} size="sm" />
            </div>
          </div>

          <div className="hidden h-10 w-px bg-slate-200/80 dark:bg-white/[0.08] lg:block" />

          {/* Live Key Injector */}
          <div className="min-w-0 flex-[1.3] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                {t("示例代码注入密钥", "Inject API Key Into Snippets")}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setUseCustomKey((v) => !v)}
                  className="text-[11px] font-medium text-blue-600 underline underline-offset-4 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                >
                  {useCustomKey ? t("从我的密钥选择", "Pick my key") : t("手动粘贴密钥", "Paste custom")}
                </button>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => setShowRawInCode((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52525B] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                >
                  {showRawInCode ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  {showRawInCode ? t("隐藏明文", "Mask") : t("显示明文", "Reveal")}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {useCustomKey ? (
                <input
                  type={showRawInCode ? "text" : "password"}
                  value={customKey}
                  onChange={(e) => setCustomKey(e.target.value)}
                  placeholder="sk-trawl-..."
                  className="w-full rounded-lg border border-slate-200/90 bg-white px-3 py-1.5 font-mono text-xs text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
              ) : keys.length > 0 ? (
                <select
                  value={selectedKeyId}
                  onChange={(e) => setSelectedKeyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                >
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name} ({k.maskedKey}) {k.status !== "active" ? `[${t("已禁用", "disabled")}]` : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex w-full items-center justify-between rounded-lg border border-dashed border-slate-300 bg-[#F8F9FB] px-3 py-1.5 text-xs text-[#52525B] dark:border-white/15 dark:bg-[#14171F] dark:text-[#A1A1AA]">
                  <span>{t("尚未创建 API 密钥，当前使用占位符", "No API keys yet — using placeholder")}</span>
                  <a
                    href="#/keys"
                    className="font-medium text-blue-600 underline underline-offset-4 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                  >
                    {t("去创建", "Create")}
                  </a>
                </div>
              )}

              {revealing && <span className="shrink-0 text-[11px] text-[#71717A]">{t("读取中...", "Loading...")}</span>}
            </div>
          </div>

          <div className="hidden h-10 w-px bg-slate-200/80 dark:bg-white/[0.08] lg:block" />

          {/* Global Code Language Switcher */}
          <div className="shrink-0 space-y-1.5">
            <div className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
              {t("示例语言", "SDK / Language")}
            </div>
            <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
              {(
                [
                  { id: "curl", label: "cURL" },
                  { id: "python", label: "Python" },
                  { id: "node", label: "Node.js" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCodeLang(item.id)}
                  className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                    codeLang === item.id
                      ? "bg-white text-blue-600 shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-blue-400"
                      : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* Main Layout: Sticky Left Outline + Right Docs Stream */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[220px_minmax(0,1fr)]">
        {/* Sticky Jump Nav */}
        <aside className="hidden xl:block">
          <div className="sticky top-6 space-y-1 rounded-2xl border border-slate-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#1A1D25]">
            <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
              {t("文档目录", "On This Page")}
            </div>
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-medium transition ${
                  activeSection === item.id
                    ? "bg-blue-50 font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
                    : "text-[#52525B] hover:bg-[#F8F9FB] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.04] dark:hover:text-[#F4F4F5]"
                }`}
              >
                <span className={item.labelZh.startsWith("/") ? "font-mono" : ""}>{t(item.labelZh, item.labelEn)}</span>
                {activeSection === item.id && <ChevronRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />}
              </button>
            ))}

            <div className="mt-3 border-t border-slate-200/80 pt-3 dark:border-white/[0.08]">
              <div className="rounded-xl border border-blue-200/70 bg-blue-50/60 p-2.5 text-[11px] leading-relaxed text-blue-900/85 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-200/90">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-blue-800 dark:text-blue-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  {t("提示", "Tip")}
                </div>
                {t(
                  "复制按钮始终复制完整真实密钥，即使页面预览处于脱敏状态。",
                  "Copy buttons always copy the full live API key even when masked on screen.",
                )}
              </div>
            </div>
          </div>
        </aside>

        {/* Docs Content Stream */}
        <div className="min-w-0 space-y-8">
          {/* Section 1: Authentication Methods */}
          <section id="doc-sec-auth" className="scroll-mt-6 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-400">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    {t("1. 鉴权方式（支持 4 种传递模式）", "1. Authentication (4 Supported Methods)")}
                  </h2>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    {t(
                      "点击任意鉴权卡片，下方所有接口示例代码将自动切换为该鉴权风格。",
                      "Click any auth card to preview all endpoint code snippets using that style.",
                    )}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {authCards.map((card) => {
                const selected = authStyle === card.id
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setAuthStyle(card.id)}
                    className={`group rounded-2xl border p-4 text-left transition-all ${
                      selected
                        ? "border-blue-500/60 bg-blue-50/45 shadow-[0_2px_10px_-4px_rgba(37,99,235,0.18)] dark:border-blue-400/50 dark:bg-blue-500/10"
                        : "border-slate-200/80 bg-white hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#1A1D25] dark:hover:border-white/20"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {selected && <CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />}
                        {card.title}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          selected
                            ? "border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/15 dark:text-blue-300"
                            : "border-slate-200/80 bg-[#F8F9FB] text-[#52525B] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA]"
                        }`}
                      >
                        {t(card.badgeZh, card.badgeEn)}
                      </span>
                    </div>
                    <div className="mt-2.5 overflow-x-auto rounded-lg border border-slate-800/80 bg-[#161922] px-3 py-2 font-mono text-[11px] text-emerald-300">
                      {card.snippet}
                    </div>
                    <p className="mt-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      {t(card.supportZh, card.supportEn)}
                    </p>
                  </button>
                )
              })}
            </div>
          </section>

          {/* Section 2: Endpoint Reference Cards */}
          <section className="space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-violet-200/80 bg-violet-50 text-violet-600 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-400">
                <Terminal className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {t("2. 核心接口参考", "2. Core Endpoint Reference")}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t(
                    "涵盖同步 Turnstile 解码、Capsolver 异步协议、Cloudflare Clearance 与智能网页抓取。",
                    "Covers synchronous Turnstile solving, Capsolver async tasks, Cloudflare clearance, and multi-tier scraping.",
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {ENDPOINTS.map((ep) => {
                const expanded = !!expandedIds[ep.id]
                const displayCode = ep.buildCode(codeLang, baseUrl, displayKeyForCode, authStyle)
                const copyCode = ep.buildCode(codeLang, baseUrl, effectiveRealKey, authStyle)

                return (
                  <div
                    key={ep.id}
                    id={`doc-sec-${ep.id}`}
                    className="scroll-mt-6 overflow-hidden rounded-2xl border border-slate-200/80 bg-white transition dark:border-white/[0.08] dark:bg-[#1A1D25]"
                  >
                    {/* Collapsible Header */}
                    <button
                      type="button"
                      onClick={() => toggleExpand(ep.id)}
                      className="flex w-full flex-col gap-2 px-5 py-4 text-left transition hover:bg-[#F8F9FB] sm:flex-row sm:items-center sm:justify-between dark:hover:bg-white/[0.025]"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        {ep.method === "GET / POST" ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="inline-flex items-center rounded-lg bg-emerald-600 px-2 py-1 font-mono text-[11px] font-semibold text-white dark:bg-emerald-500">
                              GET
                            </span>
                            <span className="inline-flex items-center rounded-lg bg-blue-600 px-2 py-1 font-mono text-[11px] font-semibold text-white dark:bg-blue-500">
                              POST
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-lg bg-blue-600 px-2.5 py-1 font-mono text-[11px] font-semibold text-white dark:bg-blue-500">
                            {ep.method}
                          </span>
                        )}
                        <code className="font-mono text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          {ep.path}
                        </code>
                        {ep.secondaryPath && (
                          <code className="rounded-md border border-slate-200/80 bg-[#F8F9FB] px-2 py-0.5 font-mono text-[11px] text-[#52525B] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA]">
                            {ep.secondaryPath}
                          </code>
                        )}
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                            ep.scope === "solver"
                              ? "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-300"
                              : "border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300"
                          }`}
                        >
                          scope: {ep.scope}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">
                          {t(ep.titleZh, ep.titleEn)}
                        </span>
                        {expanded ? (
                          <ChevronDown className="h-4 w-4 text-[#71717A]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[#71717A]" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="space-y-5 border-t border-slate-200/80 p-5 dark:border-white/[0.08]">
                        <p className="text-sm leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                          {t(ep.summaryZh, ep.summaryEn)}
                        </p>

                        {/* Two column: Params + Live Code */}
                        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                          {/* Parameters & Response Schema */}
                          <div className="space-y-4 lg:col-span-6">
                            <div>
                              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                                <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                {t("请求参数", "Request Parameters")}
                              </div>
                              <div className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-white/[0.08]">
                                <table className="w-full text-left text-xs">
                                  <thead className="border-b border-slate-200/80 bg-[#F8F9FB] text-[11px] text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]">
                                    <tr>
                                      <th className="px-3 py-2 font-medium">{t("字段", "Field")}</th>
                                      <th className="px-3 py-2 font-medium">{t("类型", "Type")}</th>
                                      <th className="px-3 py-2 font-medium">{t("说明", "Description")}</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.07]">
                                    {ep.params.map((p) => (
                                      <tr key={p.name} className="align-top">
                                        <td className="whitespace-nowrap px-3 py-2.5">
                                          <code className="font-mono font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                            {p.name}
                                          </code>
                                          {p.required && (
                                            <span className="ml-1.5 rounded border border-rose-200/80 bg-rose-50 px-1 py-0.5 text-[10px] font-medium text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300">
                                              {t("必填", "req")}
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 font-mono text-[11px] text-blue-700 dark:text-blue-300">
                                          {p.type}
                                          {p.defaultVal && (
                                            <div className="mt-0.5 text-[10px] text-[#71717A]">
                                              default: {p.defaultVal}
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 text-[#52525B] dark:text-[#A1A1AA]">
                                          {t(p.descZh, p.descEn)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            {/* Response Example */}
                            <div>
                              <div className="mb-2 flex items-center justify-between">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                                  <Cpu className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                  {t("响应示例", "Response Example")}
                                </span>
                                <CopyButton text={ep.responseJson} size="sm" />
                              </div>
                              <pre className="overflow-x-auto rounded-xl border border-slate-800/80 bg-[#161922] p-3.5 font-mono text-[11.5px] leading-relaxed text-slate-100">
                                <code>{ep.responseJson}</code>
                              </pre>
                            </div>
                          </div>

                          {/* Interactive Code Snippet */}
                          <div className="flex flex-col lg:col-span-6">
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
                                {(
                                  [
                                    { id: "curl", label: "cURL" },
                                    { id: "python", label: "Python" },
                                    { id: "node", label: "Node.js" },
                                  ] as const
                                ).map((tab) => (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setCodeLang(tab.id)}
                                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                                      codeLang === tab.id
                                        ? "bg-white text-blue-600 shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-blue-400"
                                        : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                                    }`}
                                  >
                                    {tab.label}
                                  </button>
                                ))}
                              </div>
                              <CopyButton text={copyCode} label={t("复制代码", "Copy")} size="sm" />
                            </div>
                            <div className="relative flex-1 overflow-hidden rounded-xl border border-slate-800/80 bg-[#161922] text-slate-100">
                              <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#1B1F2B] px-3.5 py-2 text-[11px] text-slate-400">
                                <span className="inline-flex items-center gap-1.5 font-mono">
                                  <Code2 className="h-3.5 w-3.5 text-sky-400" />
                                  {ep.path} · {codeLang}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                                    showRawInCode ? "text-emerald-300" : "text-amber-300"
                                  }`}
                                >
                                  <Zap className="h-3 w-3" />
                                  {showRawInCode ? t("真实密钥", "Live key") : t("预览已脱敏", "Masked view")}
                                </span>
                              </div>
                              <pre className="max-h-[420px] overflow-auto p-4 font-mono text-[12px] leading-relaxed text-slate-100">
                                <code>{displayCode}</code>
                              </pre>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          {/* Section 3: Error Codes Reference */}
          <section id="doc-sec-errors" className="scroll-mt-6 space-y-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-200/80 bg-rose-50 text-rose-600 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-400">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {t("3. 网关与解码错误码速查", "3. Gateway & Solver Error Codes")}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                  {t(
                    "所有错误响应均返回标准 JSON（包含 errorId: 1、errorCode 与 errorDescription）以及 X-Trawl-Request-ID 追踪头。",
                    "All error responses return standardized JSON (errorId: 1, errorCode, errorDescription) with X-Trawl-Request-ID header.",
                  )}
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D25]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200/80 bg-[#F8F9FB] text-[11px] uppercase tracking-wider text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">HTTP</th>
                      <th className="px-4 py-3 font-semibold">{t("错误码", "Error Code")}</th>
                      <th className="px-4 py-3 font-semibold">{t("原因说明", "Meaning")}</th>
                      <th className="px-4 py-3 font-semibold">{t("排查建议", "Resolution")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.07]">
                    {ERROR_CODES.map((row) => (
                      <tr
                        key={`${row.status}-${row.code}`}
                        className="transition hover:bg-[#F8F9FB] dark:hover:bg-white/[0.025]"
                      >
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
                              row.tone === "rose"
                                ? "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
                                : "border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <code className="rounded-md border border-slate-200/80 bg-[#F8F9FB] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#18181B] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#F4F4F5]">
                              {row.code}
                            </code>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[#18181B] dark:text-[#F4F4F5]">{t(row.zh, row.en)}</td>
                        <td className="px-4 py-3 text-[#52525B] dark:text-[#A1A1AA]">{t(row.fixZh, row.fixEn)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200/80 bg-[#F8F9FB] px-4 py-2.5 text-[11px] text-[#52525B] dark:border-white/[0.08] dark:bg-[#14171F] dark:text-[#A1A1AA]">
                <span className="inline-flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  {t(
                    "被网关拦截的鉴权/限流/额度请求也会自动记入「调用日志」便于审计。",
                    "Blocked auth, rate-limit, and quota requests are automatically recorded in Usage Logs.",
                  )}
                </span>
                <a
                  href="#/logs"
                  className="font-medium text-blue-600 underline underline-offset-4 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                >
                  {t("查看日志", "View Logs")}
                </a>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
