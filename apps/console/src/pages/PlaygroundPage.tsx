import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Cpu,
  Key,
  Layers,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Badge } from "../components/ui/Badge"
import { CopyButton } from "../components/ui/CopyButton"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { useToast } from "../components/ui/Toast"
import { api, formatDuration, getGatewayPrefix, getPublicGatewayUrl } from "../lib/api"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem } from "../types/api"

type EndpointMode = "solve" | "createTask" | "cf_clearance"
type AuthHeaderStyle = "bearer" | "x-api-key" | "clientKey"
type CodeLang = "curl" | "python" | "js"
type RightTab = "response" | "code"
type StepState = "idle" | "active" | "done" | "error"

interface RunResult {
  status: number
  statusText: string
  elapsedMs: number
  requestId: string | null
  taskId?: string | null
  pollCount?: number
  body: unknown
  rawText: string
  token: string | null
  cfClearanceValue: string | null
  unauthenticatedTest?: boolean
}

const CF_PRESETS = [
  {
    id: "pass",
    labelZh: "测试: 始终通过",
    labelEn: "Test: Always Pass",
    sitekey: "1x00000000000000000000AA",
    tone: "sky" as const,
  },
  {
    id: "interactive",
    labelZh: "测试: 强制交互",
    labelEn: "Test: Force Interactive",
    sitekey: "3x00000000000000000000FF",
    tone: "stone" as const,
  },
  {
    id: "fail",
    labelZh: "测试: 始终拒绝",
    labelEn: "Test: Always Fail",
    sitekey: "2x00000000000000000000AB",
    tone: "rose" as const,
  },
]

function extractSolvedArtifacts(body: unknown): { token: string | null; cfClearanceValue: string | null } {
  if (!body || typeof body !== "object") return { token: null, cfClearanceValue: null }
  const rec = body as Record<string, unknown>
  const solution =
    rec.solution && typeof rec.solution === "object" ? (rec.solution as Record<string, unknown>) : undefined
  const tokenCandidate =
    (typeof rec.token === "string" && rec.token) ||
    (solution && typeof solution.token === "string" && solution.token) ||
    null

  let cfVal: string | null = null
  const cfObj = (solution?.cf_clearance ?? rec.cf_clearance) as unknown
  if (typeof cfObj === "string" && cfObj) {
    cfVal = cfObj
  } else if (cfObj && typeof cfObj === "object" && typeof (cfObj as Record<string, unknown>).value === "string") {
    cfVal = (cfObj as Record<string, unknown>).value as string
  }

  return { token: tokenCandidate, cfClearanceValue: cfVal }
}

function JsonHighlighter({ value }: { value: unknown }) {
  const formatted = useMemo(() => {
    if (typeof value === "string") return value
    try {
      return JSON.stringify(value, null, 2)
    } catch {
      return String(value)
    }
  }, [value])

  const lines = useMemo(() => formatted.split("\n"), [formatted])

  return (
    <pre className="max-h-[420px] overflow-auto p-4 font-mono text-[12px] leading-relaxed text-slate-200">
      <code>
        {lines.map((line, idx) => {
          const match = line.match(/^(\s*)"([^"]+)":\s*(.*)$/)
          if (match) {
            const [, indent, key, rest] = match
            const isString = rest.startsWith('"')
            const isNumber = /^-?\d/.test(rest)
            const isBoolOrNull = /^(true|false|null)/.test(rest)
            const valClass = isString
              ? "text-sky-300"
              : isNumber
                ? "text-stone-300"
                : isBoolOrNull
                  ? "text-rose-300"
                  : "text-slate-300"
            return (
              <div key={idx}>
                <span>{indent}</span>
                <span className="text-blue-300">"{key}"</span>
                <span className="text-slate-500">: </span>
                <span className={valClass}>{rest}</span>
              </div>
            )
          }
          return (
            <div key={idx} className="text-slate-300">
              {line}
            </div>
          )
        })}
      </code>
    </pre>
  )
}

export function PlaygroundPage() {
  const { t } = useI18n()
  const { toast } = useToast()

  const gatewayPrefix = useMemo(() => getGatewayPrefix(), [])
  const publicBaseUrl = useMemo(() => getPublicGatewayUrl(), [])

  // API keys state
  const [keys, setKeys] = useState<ApiKeyItem[]>([])
  const [selectedKeyId, setSelectedKeyId] = useState<string>("")
  const [revealedKey, setRevealedKey] = useState<string>("")
  const [manualMode, setManualMode] = useState(false)
  const [manualKey, setManualKey] = useState("")
  const [revealingKey, setRevealingKey] = useState(false)

  // Request builder state
  const [mode, setMode] = useState<EndpointMode>("solve")
  const [authStyle, setAuthStyle] = useState<AuthHeaderStyle>("bearer")
  const [targetUrl, setTargetUrl] = useState("https://example.com/")
  const [sitekey, setSitekey] = useState("1x00000000000000000000AA")
  const [timeoutSec, setTimeoutSec] = useState(60)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [actionField, setActionField] = useState("")
  const [cdataField, setCdataField] = useState("")
  const [proxyField, setProxyField] = useState("")
  const [userAgentField, setUserAgentField] = useState("")

  // Execution state
  const [running, setRunning] = useState(false)
  const [elapsedTickMs, setElapsedTickMs] = useState(0)
  const [steps, setSteps] = useState<[StepState, StepState, StepState, StepState]>(["idle", "idle", "idle", "idle"])
  const [liveTaskId, setLiveTaskId] = useState<string | null>(null)
  const [livePolls, setLivePolls] = useState(0)
  const [result, setResult] = useState<RunResult | null>(null)

  // Right column tabs
  const [rightTab, setRightTab] = useState<RightTab>("response")
  const [codeLang, setCodeLang] = useState<CodeLang>("curl")

  const abortRef = useRef<AbortController | null>(null)

  // Load user's keys & consume optional preselection from ApiKeysPage
  useEffect(() => {
    let active = true
    let preId: string | null = null
    let preRaw: string | null = null
    try {
      preId = sessionStorage.getItem("trawl_playground_key_id")
      preRaw = sessionStorage.getItem("trawl_playground_raw_key")
      if (preId) sessionStorage.removeItem("trawl_playground_key_id")
      if (preRaw) sessionStorage.removeItem("trawl_playground_raw_key")
    } catch {
      // ignore
    }

    api
      .listKeys({ scope: "personal" })
      .then((list) => {
        if (!active) return
        setKeys(list)
        if (preId && list.some((k) => k.id === preId)) {
          setSelectedKeyId(preId)
          if (preRaw) setRevealedKey(preRaw)
        } else {
          const firstActive = list.find((k) => k.status === "active") ?? list[0]
          if (firstActive) setSelectedKeyId(firstActive.id)
        }
      })
      .catch(() => {
        // ignore
      })

    return () => {
      active = false
    }
  }, [])

  // Auto-reveal selected key
  useEffect(() => {
    if (!selectedKeyId || manualMode) return
    let active = true
    setRevealingKey(true)
    api
      .revealKey(selectedKeyId)
      .then((res) => {
        if (active && res.rawKey) setRevealedKey(res.rawKey)
      })
      .catch(() => {
        if (active) setRevealedKey("")
      })
      .finally(() => {
        if (active) setRevealingKey(false)
      })
    return () => {
      active = false
    }
  }, [selectedKeyId, manualMode])

  // Real-time elapsed timer while running
  useEffect(() => {
    if (!running) return
    const started = Date.now()
    setElapsedTickMs(0)
    const timer = window.setInterval(() => {
      setElapsedTickMs(Date.now() - started)
    }, 100)
    return () => window.clearInterval(timer)
  }, [running])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const activeApiKey = useMemo(() => {
    return manualMode ? manualKey.trim() : revealedKey.trim()
  }, [manualMode, manualKey, revealedKey])

  // Build request payload & headers
  const buildRequestSpec = useCallback(
    (includeAuth: boolean) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      }
      const keyVal = includeAuth ? activeApiKey : ""
      if (includeAuth && keyVal) {
        if (authStyle === "bearer") headers.Authorization = `Bearer ${keyVal}`
        else if (authStyle === "x-api-key") headers["X-API-Key"] = keyVal
      }

      const trimmedUrl = targetUrl.trim()
      const trimmedSitekey = sitekey.trim()
      const trimmedAction = actionField.trim()
      const trimmedCdata = cdataField.trim()
      const trimmedProxy = proxyField.trim()
      const trimmedUa = userAgentField.trim()

      let path = "/solve"
      let payload: Record<string, unknown> = {}

      if (mode === "solve") {
        path = "/solve"
        payload = {
          url: trimmedUrl,
          sitekey: trimmedSitekey,
          timeout: timeoutSec,
          ...(trimmedAction ? { action: trimmedAction } : {}),
          ...(trimmedCdata ? { cdata: trimmedCdata } : {}),
          ...(trimmedProxy ? { proxy: trimmedProxy } : {}),
          ...(trimmedUa ? { userAgent: trimmedUa } : {}),
          ...(includeAuth && authStyle === "clientKey" && keyVal ? { clientKey: keyVal } : {}),
        }
      } else if (mode === "createTask") {
        path = "/createTask"
        const taskObj: Record<string, unknown> = {
          type: trimmedProxy ? "TurnstileTask" : "TurnstileTaskProxyless",
          websiteURL: trimmedUrl,
          websiteKey: trimmedSitekey,
          timeout: timeoutSec,
          ...(trimmedAction ? { action: trimmedAction } : {}),
          ...(trimmedCdata ? { data: trimmedCdata } : {}),
          ...(trimmedProxy ? { proxy: trimmedProxy } : {}),
          ...(trimmedUa ? { userAgent: trimmedUa } : {}),
        }
        payload = {
          ...(includeAuth && authStyle === "clientKey" && keyVal ? { clientKey: keyVal } : {}),
          task: taskObj,
        }
      } else {
        path = "/cf_clearance"
        payload = {
          url: trimmedUrl,
          timeout: timeoutSec,
          ...(trimmedProxy ? { proxy: trimmedProxy } : {}),
          ...(trimmedUa ? { userAgent: trimmedUa } : {}),
          ...(includeAuth && authStyle === "clientKey" && keyVal ? { clientKey: keyVal } : {}),
        }
      }

      return { path, headers, payload }
    },
    [
      mode,
      authStyle,
      activeApiKey,
      targetUrl,
      sitekey,
      timeoutSec,
      actionField,
      cdataField,
      proxyField,
      userAgentField,
    ],
  )

  const handleAbort = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setRunning(false)
    toast.info(t("已中止当前请求", "Request aborted"))
  }

  const executeRequest = async (includeAuth: boolean) => {
    if (!targetUrl.trim()) {
      toast.warning(t("请输入目标 URL", "Please enter a Target URL"))
      return
    }
    if (mode !== "cf_clearance" && !sitekey.trim()) {
      toast.warning(t("请输入 Turnstile Sitekey", "Please enter a Turnstile Sitekey"))
      return
    }
    if (includeAuth && !activeApiKey) {
      toast.warning(
        t("请选择或输入一个 API 密钥", "Please select or paste an API key"),
        t("或点击「测试无密钥拦截 (401)」验证网关保护。", "Or click 'Test 401 Block' to verify gateway protection."),
      )
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setRunning(true)
    setResult(null)
    setLiveTaskId(null)
    setLivePolls(0)
    setRightTab("response")
    setSteps(["active", "idle", "idle", "idle"])

    const started = Date.now()
    const { path, headers, payload } = buildRequestSpec(includeAuth)

    try {
      setSteps(["done", "active", "idle", "idle"])

      const res = await fetch(`${gatewayPrefix}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      const requestId = res.headers.get("x-trawl-request-id")
      const rawText = await res.text()
      let parsed: unknown = rawText
      try {
        parsed = rawText ? JSON.parse(rawText) : {}
      } catch {
        parsed = { raw: rawText }
      }

      if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
        setSteps(["done", "error", "idle", "error"])
        setResult({
          status: res.status,
          statusText: res.statusText,
          elapsedMs: Date.now() - started,
          requestId,
          body: parsed,
          rawText,
          token: null,
          cfClearanceValue: null,
          unauthenticatedTest: !includeAuth,
        })
        if (!includeAuth && res.status === 401) {
          toast.success(
            t("网关拦截验证成功 (401)", "Gateway protection verified (401)"),
            t("未携带 API 密钥的请求已被网关安全拒绝。", "Unauthenticated request was rejected by the gateway."),
          )
        } else {
          toast.warning(`${t("请求被网关拒绝", "Gateway rejected")} (${res.status})`)
        }
        return
      }

      // Async Capsolver createTask polling flow
      if (mode === "createTask" && res.ok && parsed && typeof parsed === "object" && "taskId" in parsed) {
        const taskId = String((parsed as { taskId: string }).taskId)
        setLiveTaskId(taskId)
        setSteps(["done", "done", "active", "idle"])

        let pollCount = 0
        const maxWaitMs = Math.max(timeoutSec * 1000 + 10_000, 30_000)

        while (Date.now() - started < maxWaitMs) {
          await new Promise<void>((resolve, reject) => {
            const id = window.setTimeout(resolve, 1200)
            controller.signal.addEventListener(
              "abort",
              () => {
                window.clearTimeout(id)
                reject(new DOMException("Aborted", "AbortError"))
              },
              { once: true },
            )
          })

          pollCount += 1
          setLivePolls(pollCount)

          const pollHeaders: Record<string, string> = { "Content-Type": "application/json" }
          if (includeAuth && activeApiKey) {
            if (authStyle === "bearer") pollHeaders.Authorization = `Bearer ${activeApiKey}`
            else if (authStyle === "x-api-key") pollHeaders["X-API-Key"] = activeApiKey
          }
          const pollBody: Record<string, unknown> = {
            taskId,
            ...(includeAuth && authStyle === "clientKey" && activeApiKey ? { clientKey: activeApiKey } : {}),
          }

          const pollRes = await fetch(`${gatewayPrefix}/getTaskResult`, {
            method: "POST",
            headers: pollHeaders,
            body: JSON.stringify(pollBody),
            signal: controller.signal,
          })
          const pollRaw = await pollRes.text()
          let pollParsed: unknown = pollRaw
          try {
            pollParsed = pollRaw ? JSON.parse(pollRaw) : {}
          } catch {
            pollParsed = { raw: pollRaw }
          }

          const rec = pollParsed && typeof pollParsed === "object" ? (pollParsed as Record<string, unknown>) : null
          const isProcessing = pollRes.ok && rec && rec.errorId === 0 && rec.status === "processing"
          if (!isProcessing) {
            const ok = pollRes.ok && (!rec || rec.errorId === 0)
            const artifacts = extractSolvedArtifacts(pollParsed)
            setSteps(["done", "done", ok ? "done" : "error", ok ? "done" : "error"])
            setResult({
              status: pollRes.status,
              statusText: pollRes.statusText,
              elapsedMs: Date.now() - started,
              requestId: pollRes.headers.get("x-trawl-request-id") || requestId,
              taskId,
              pollCount,
              body: pollParsed,
              rawText: pollRaw,
              token: artifacts.token,
              cfClearanceValue: artifacts.cfClearanceValue,
            })
            if (ok) toast.success(t("异步解码完成", "Async solve completed"), `taskId: ${taskId.slice(0, 8)}...`)
            else toast.error(t("解码任务失败", "Solve task failed"))
            return
          }
        }

        setSteps(["done", "done", "error", "error"])
        setResult({
          status: 408,
          statusText: "Timeout",
          elapsedMs: Date.now() - started,
          requestId,
          taskId,
          pollCount,
          body: { errorId: 1, errorCode: "CLIENT_POLL_TIMEOUT", errorDescription: "Polling exceeded timeout window" },
          rawText: "",
          token: null,
          cfClearanceValue: null,
        })
        return
      }

      // Direct sync response (/solve or /cf_clearance or error)
      const artifacts = extractSolvedArtifacts(parsed)
      setSteps(["done", "done", res.ok ? "done" : "error", res.ok ? "done" : "error"])
      setResult({
        status: res.status,
        statusText: res.statusText,
        elapsedMs: Date.now() - started,
        requestId,
        body: parsed,
        rawText,
        token: artifacts.token,
        cfClearanceValue: artifacts.cfClearanceValue,
        unauthenticatedTest: !includeAuth,
      })

      if (res.ok) {
        toast.success(t("请求执行成功", "Request succeeded"), `${formatDuration(Date.now() - started)}`)
      } else {
        toast.error(`${t("请求返回错误", "Request failed")} (HTTP ${res.status})`)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setSteps(["idle", "idle", "idle", "idle"])
        return
      }
      setSteps(["done", "error", "idle", "error"])
      const msg = err instanceof Error ? err.message : String(err)
      setResult({
        status: 0,
        statusText: "Network Error",
        elapsedMs: Date.now() - started,
        requestId: null,
        body: { error: msg },
        rawText: msg,
        token: null,
        cfClearanceValue: null,
      })
      toast.error(t("网络请求失败", "Network error"), msg)
    } finally {
      setRunning(false)
      abortRef.current = null
    }
  }

  // Real-time synced code snippet
  const liveCode = useMemo(() => {
    const keyDisplay = activeApiKey || "sk-trawl-YOUR_API_KEY"
    const spec = buildRequestSpec(true)
    const fullUrl = `${publicBaseUrl}${spec.path}`
    const payloadStr = JSON.stringify(
      {
        ...spec.payload,
        ...(authStyle === "clientKey" ? { clientKey: keyDisplay } : {}),
      },
      null,
      2,
    )

    if (codeLang === "curl") {
      const authHeader =
        authStyle === "bearer"
          ? `  -H "Authorization: Bearer ${keyDisplay}" \\\n`
          : authStyle === "x-api-key"
            ? `  -H "X-API-Key: ${keyDisplay}" \\\n`
            : ""
      return `curl -X POST "${fullUrl}" \\\n${authHeader}  -H "Content-Type: application/json" \\\n  -d '${payloadStr}'`
    }

    if (codeLang === "python") {
      const hdrs =
        authStyle === "bearer"
          ? `{"Authorization": "Bearer ${keyDisplay}", "Content-Type": "application/json"}`
          : authStyle === "x-api-key"
            ? `{"X-API-Key": "${keyDisplay}", "Content-Type": "application/json"}`
            : `{"Content-Type": "application/json"}`
      return `import requests\n\nresp = requests.post(\n    "${fullUrl}",\n    headers=${hdrs},\n    json=${payloadStr},\n    timeout=${Math.max(timeoutSec + 15, 30)},\n)\nprint(resp.status_code, resp.json())`
    }

    const hdrsJs =
      authStyle === "bearer"
        ? `    Authorization: "Bearer ${keyDisplay}",\n    "Content-Type": "application/json",`
        : authStyle === "x-api-key"
          ? `    "X-API-Key": "${keyDisplay}",\n    "Content-Type": "application/json",`
          : `    "Content-Type": "application/json",`

    return `const res = await fetch("${fullUrl}", {\n  method: "POST",\n  headers: {\n${hdrsJs}\n  },\n  body: JSON.stringify(${payloadStr}),\n})\n\nconsole.log(res.status, await res.json())`
  }, [activeApiKey, authStyle, buildRequestSpec, codeLang, publicBaseUrl, timeoutSec])

  const pipelineMeta = [
    { labelZh: "发送请求", labelEn: "Send Request" },
    { labelZh: "API Key 鉴权", labelEn: "Key Auth" },
    {
      labelZh: mode === "createTask" ? "任务创建与轮询" : "浏览器求解",
      labelEn: mode === "createTask" ? "Task Polling" : "Browser Solve",
    },
    { labelZh: "返回结果", labelEn: "Result" },
  ]

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200/80 bg-blue-50/85 px-3 py-1 text-xs font-medium text-blue-700 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-300">
            <Sparkles className="h-3.5 w-3.5" />
            {t("交互式 API 调试工作台", "Interactive API Workbench")}
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t("在线解码实验室", "Solver Playground")}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t(
              "直接使用您的 API 密钥实时调试 Turnstile 同步解码、Capsolver 异步任务与 Cloudflare Clearance 接口。",
              "Test Turnstile sync solves, Capsolver async task polling, and Cloudflare clearance directly with your API keys.",
            )}
          </p>
        </div>

        {/* One-click 401 Unauthenticated Security Verification */}
        <button
          type="button"
          disabled={running}
          onClick={() => void executeRequest(false)}
          className="inline-flex items-center gap-2 rounded-xl border border-rose-200/80 bg-rose-50/80 px-3.5 py-2 text-xs font-semibold text-rose-700 shadow-xs transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
        >
          <ShieldAlert className="h-4 w-4" />
          {t("测试无密钥拦截 (401)", "Test No-Key Block (401)")}
        </button>
      </div>

      {/* Top API Key Selector Bar */}
      <SpotlightCard className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50/85 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                <Key className="h-4 w-4" />
              </div>
              <span className="whitespace-nowrap">{t("调试凭据", "Active Key")}</span>
            </div>

            <div className="flex flex-1 items-center gap-2">
              {manualMode ? (
                <input
                  type="text"
                  value={manualKey}
                  onChange={(e) => setManualKey(e.target.value)}
                  placeholder="sk-trawl-..."
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
              ) : keys.length > 0 ? (
                <select
                  value={selectedKeyId}
                  onChange={(e) => setSelectedKeyId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs font-medium text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                >
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name} ({k.maskedKey}) · {k.status === "active" ? t("启用", "active") : t("已禁用", "disabled")}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex w-full items-center justify-between rounded-xl border border-dashed border-slate-300 bg-slate-50/80 px-3 py-2 text-xs text-slate-500 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-400">
                  <span>
                    {t("暂无可用密钥，请先创建或切换手动粘贴", "No API keys yet — create one or paste manually")}
                  </span>
                  <a href="#/keys" className="font-semibold text-blue-600 hover:underline dark:text-blue-400">
                    {t("创建密钥", "Create Key")}
                  </a>
                </div>
              )}

              {revealingKey && <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />}
            </div>

            <button
              type="button"
              onClick={() => setManualMode((v) => !v)}
              className="shrink-0 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-300 dark:hover:bg-slate-800/70"
            >
              {manualMode ? t("从密钥列表选择", "Use Saved Key") : t("手动粘贴密钥", "Paste Key")}
            </button>
          </div>

          <div className="hidden h-7 w-px bg-slate-200/80 dark:bg-slate-700/70 lg:block" />

          {/* Auth Header Style */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {t("传递方式", "Auth via")}:
            </span>
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 dark:border-slate-700/70 dark:bg-[#181C24]">
              {(
                [
                  { id: "bearer", label: "Bearer" },
                  { id: "x-api-key", label: "X-API-Key" },
                  { id: "clientKey", label: "clientKey" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAuthStyle(opt.id)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    authStyle === opt.id
                      ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* 2-Column Studio Workbench */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT: Request Builder */}
        <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white/95 p-5 shadow-xs backdrop-blur-sm lg:col-span-5 dark:border-slate-700/70 dark:bg-[#1F242E]">
          {/* Endpoint Mode Switcher */}
          <div>
            <div className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t("选择接口模式", "Endpoint Mode")}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
              {(
                [
                  {
                    id: "solve",
                    path: "POST /solve",
                    subZh: "同步 Turnstile",
                    subEn: "Sync Turnstile",
                  },
                  {
                    id: "createTask",
                    path: "/createTask",
                    subZh: "Capsolver 异步",
                    subEn: "Async Poll",
                  },
                  {
                    id: "cf_clearance",
                    path: "/cf_clearance",
                    subZh: "CF 5秒盾 Cookie",
                    subEn: "CF Clearance",
                  },
                ] as const
              ).map((ep) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => setMode(ep.id)}
                  className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition ${
                    mode === ep.id
                      ? "border-blue-500 bg-blue-50/85 ring-2 ring-blue-500/15 dark:border-blue-400/50 dark:bg-blue-500/15"
                      : "border-slate-200/80 bg-slate-50/60 hover:border-slate-300 dark:border-slate-700/70 dark:bg-[#181C24] dark:hover:border-slate-600"
                  }`}
                >
                  <span
                    className={`font-mono text-xs font-semibold ${
                      mode === ep.id ? "text-blue-700 dark:text-blue-300" : "text-slate-800 dark:text-slate-200"
                    }`}
                  >
                    {ep.path}
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{t(ep.subZh, ep.subEn)}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Cloudflare Official Test Presets */}
          {mode !== "cf_clearance" && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {t("Cloudflare 官方测试预设", "Cloudflare Test Sitekeys")}
                </span>
                <span className="text-[11px] text-slate-400">{t("点击填充", "Click to apply")}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CF_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSitekey(preset.sitekey)
                      if (!targetUrl.trim()) setTargetUrl("https://example.com/")
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      sitekey === preset.sitekey
                        ? "border-blue-500 bg-blue-50/85 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                        : "border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-300 dark:hover:bg-slate-800/70"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        preset.tone === "sky" ? "bg-sky-500" : preset.tone === "stone" ? "bg-stone-500" : "bg-rose-500"
                      }`}
                    />
                    {t(preset.labelZh, preset.labelEn)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Core Form Inputs */}
          <div className="space-y-4">
            <div>
              <label
                htmlFor="pg-target-url"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Target URL <span className="text-rose-500">*</span>
              </label>
              <input
                id="pg-target-url"
                type="url"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://example.com/"
                className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
              />
            </div>

            {mode !== "cf_clearance" && (
              <div>
                <label
                  htmlFor="pg-sitekey"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Turnstile Sitekey <span className="text-rose-500">*</span>
                </label>
                <input
                  id="pg-sitekey"
                  type="text"
                  value={sitekey}
                  onChange={(e) => setSitekey(e.target.value)}
                  placeholder="0x4AAAAAAA..."
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 outline-none ring-blue-500/20 transition focus:border-blue-500 focus:ring-4 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
              </div>
            )}

            {/* Timeout Slider */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="pg-timeout" className="font-semibold text-slate-700 dark:text-slate-300">
                  {t("超时时间 (Timeout)", "Timeout (seconds)")}
                </label>
                <span className="rounded-md bg-blue-50/85 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700 tabular-nums dark:bg-blue-500/15 dark:text-blue-300">
                  {timeoutSec}s
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  id="pg-timeout"
                  type="range"
                  min={5}
                  max={180}
                  step={5}
                  value={timeoutSec}
                  onChange={(e) => setTimeoutSec(Number(e.target.value))}
                  className="h-2 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-200 accent-blue-600 dark:bg-slate-700"
                />
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={timeoutSec}
                  onChange={(e) => setTimeoutSec(Math.min(180, Math.max(5, Number(e.target.value) || 60)))}
                  className="w-18 rounded-lg border border-slate-200/80 bg-white px-2 py-1 text-center font-mono text-xs text-slate-900 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-100"
                />
              </div>
            </div>

            {/* Collapsible Advanced Options */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 dark:border-slate-700/70 dark:bg-[#181C24]">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-slate-600 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  {t("高级参数（代理 / Action / cData / UA）", "Advanced Options (Proxy / Action / cData / UA)")}
                </span>
                {showAdvanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </button>

              {showAdvanced && (
                <div className="space-y-3 border-t border-slate-200/80 p-3.5 dark:border-slate-700/70">
                  {mode !== "cf_clearance" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="pg-action"
                          className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                        >
                          action (cAction)
                        </label>
                        <input
                          id="pg-action"
                          type="text"
                          value={actionField}
                          onChange={(e) => setActionField(e.target.value)}
                          placeholder="login"
                          className="w-full rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="pg-cdata"
                          className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                        >
                          cdata
                        </label>
                        <input
                          id="pg-cdata"
                          type="text"
                          value={cdataField}
                          onChange={(e) => setCdataField(e.target.value)}
                          placeholder="custom-cdata"
                          className="w-full rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-100"
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <label
                      htmlFor="pg-proxy"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Proxy URL (http / https / socks5)
                    </label>
                    <input
                      id="pg-proxy"
                      type="text"
                      value={proxyField}
                      onChange={(e) => setProxyField(e.target.value)}
                      placeholder="http://user:pass@127.0.0.1:7890"
                      className="w-full rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pg-ua"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      User-Agent
                    </label>
                    <input
                      id="pg-ua"
                      type="text"
                      value={userAgentField}
                      onChange={(e) => setUserAgentField(e.target.value)}
                      placeholder="Mozilla/5.0 ..."
                      className="w-full rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700/70 dark:bg-[#1F242E] dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 pt-1">
            {running ? (
              <button
                type="button"
                onClick={handleAbort}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-rose-700"
              >
                <Square className="h-4 w-4 fill-current" />
                {t("取消执行", "Cancel Request")} ({(elapsedTickMs / 1000).toFixed(1)}s)
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void executeRequest(true)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 active:scale-[0.99] dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Play className="h-4 w-4 fill-current" />
                {t("发送解码请求", "Run Solve Request")}
              </button>
            )}
          </div>
        </div>

        {/* RIGHT: Live Pipeline + Response & Synced Code */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          {/* Whiteboard-style Live Execution Pipeline */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Cpu className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                {t("实时执行管线", "Live Execution Pipeline")}
              </div>
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                {liveTaskId && (
                  <Badge variant="sky" className="font-mono text-[10px]">
                    task: {liveTaskId.slice(0, 8)} · {t(`轮询 ${livePolls} 次`, `polls: ${livePolls}`)}
                  </Badge>
                )}
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-[#181C24] dark:text-slate-200">
                  <Clock className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                  {running
                    ? `${(elapsedTickMs / 1000).toFixed(1)}s`
                    : result
                      ? formatDuration(result.elapsedMs)
                      : "0.0s"}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {pipelineMeta.map((step, idx) => {
                const state = steps[idx]
                return (
                  <div
                    key={step.labelEn}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all ${
                      state === "done"
                        ? "border-sky-200/80 bg-sky-50/80 text-sky-700 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300"
                        : state === "active"
                          ? "border-blue-400 bg-blue-50/85 text-blue-700 ring-2 ring-blue-500/20 dark:border-blue-400/60 dark:bg-blue-500/15 dark:text-blue-300"
                          : state === "error"
                            ? "border-rose-200/80 bg-rose-50/80 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300"
                            : "border-slate-200/70 bg-slate-50/70 text-slate-400 dark:border-slate-700/70 dark:bg-[#181C24] dark:text-slate-500"
                    }`}
                  >
                    {state === "done" ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                    ) : state === "active" ? (
                      <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                    ) : state === "error" ? (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-500" />
                    ) : (
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-current font-mono text-[10px]">
                        {idx + 1}
                      </span>
                    )}
                    <span className="truncate">{t(step.labelZh, step.labelEn)}</span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Response & Synced Code Panel */}
          <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs backdrop-blur-sm dark:border-slate-700/70 dark:bg-[#1F242E]">
            {/* Tabs Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-slate-700/70">
              <div className="inline-flex rounded-xl bg-slate-100/80 p-1 dark:bg-[#181C24]">
                <button
                  type="button"
                  onClick={() => setRightTab("response")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                    rightTab === "response"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-[#1F242E] dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  {t("响应结果", "Response")}
                  {result && (
                    <span
                      className={`ml-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        result.status >= 200 && result.status < 300
                          ? "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300"
                          : "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                      }`}
                    >
                      {result.status || "ERR"}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("code")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                    rightTab === "code"
                      ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {t("实时同步代码", "Live Code")}
                </button>
              </div>

              {rightTab === "code" ? (
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200/80 bg-slate-50 p-0.5 dark:border-slate-700/70 dark:bg-[#181C24]">
                    {(
                      [
                        { id: "curl", label: "cURL" },
                        { id: "python", label: "Python" },
                        { id: "js", label: "JS" },
                      ] as const
                    ).map((langOpt) => (
                      <button
                        key={langOpt.id}
                        type="button"
                        onClick={() => setCodeLang(langOpt.id)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          codeLang === langOpt.id
                            ? "bg-white text-blue-600 shadow-xs dark:bg-[#1F242E] dark:text-blue-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {langOpt.label}
                      </button>
                    ))}
                  </div>
                  <CopyButton text={liveCode} label={t("复制", "Copy")} size="sm" />
                </div>
              ) : (
                result && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        result.status >= 200 && result.status < 300
                          ? "emerald"
                          : result.status === 429 || result.status === 402
                            ? "amber"
                            : "rose"
                      }
                      className="font-mono tabular-nums"
                    >
                      HTTP {result.status} {result.statusText}
                    </Badge>
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {formatDuration(result.elapsedMs)}
                    </span>
                    {result.requestId && (
                      <CopyButton text={result.requestId} label={`ID: ${result.requestId.slice(0, 8)}`} size="sm" />
                    )}
                  </div>
                )
              )}
            </div>

            {/* Tab Content */}
            {rightTab === "code" ? (
              <div className="flex-1 bg-[#1E2430] text-slate-100">
                <pre className="max-h-[460px] overflow-auto p-4 font-mono text-[12px] leading-relaxed text-slate-100">
                  <code>{liveCode}</code>
                </pre>
              </div>
            ) : !result && !running ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-200/80 bg-blue-50/85 text-blue-600 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-400">
                  <Zap className="h-6 w-6" />
                </div>
                <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t("准备就绪，随时发起实时解码", "Ready to run live API requests")}
                </h3>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {t(
                    "在左侧选择 Cloudflare 测试 Sitekey 或填入目标站点参数，点击「发送解码请求」即可观察真实求解全过程。",
                    "Pick a Cloudflare test sitekey or enter your target parameters on the left and click Run Solve Request.",
                  )}
                </p>
              </div>
            ) : running ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                <div className="relative flex h-12 w-12 items-center justify-center">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-25" />
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-xs">
                    <RefreshCw className="h-5 w-5 animate-spin" />
                  </div>
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {mode === "createTask" && liveTaskId
                    ? t(
                        `正在轮询异步解码结果（第 ${livePolls} 次）...`,
                        `Polling task result (attempt #${livePolls})...`,
                      )
                    : t("本地无头浏览器正在执行求解...", "Browser solver is processing challenge...")}
                </div>
                <p className="font-mono text-xs text-slate-500 tabular-nums">
                  {t("已耗时", "Elapsed")}: {(elapsedTickMs / 1000).toFixed(1)}s / {timeoutSec}s
                </p>
              </div>
            ) : (
              result && (
                <div className="flex flex-1 flex-col">
                  {/* Unauthenticated 401 verification success callout */}
                  {result.unauthenticatedTest && result.status === 401 && (
                    <div className="flex items-start gap-3 border-b border-sky-200/80 bg-sky-50/80 px-4 py-3 text-xs text-sky-900 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-200">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                      <div>
                        <div className="font-semibold">
                          {t(
                            "安全校验通过：无密钥请求已被网关拦截 (HTTP 401)",
                            "Security Verified: Unauthenticated Request Blocked (401)",
                          )}
                        </div>
                        <p className="mt-0.5 text-sky-700/90 dark:text-sky-300/85">
                          {t(
                            "本次拦截已自动写入「调用日志」，可供审计排查。",
                            "This blocked request has been logged in Usage Logs for auditing.",
                          )}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Highlight Solved Turnstile Token */}
                  {result.token && (
                    <div className="border-b border-sky-200/80 bg-sky-50/80 p-4 dark:border-sky-400/25 dark:bg-sky-500/15">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
                          <CheckCircle2 className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                          Turnstile Token ({result.token.length} chars)
                        </span>
                        <CopyButton text={result.token} label={t("复制 Token", "Copy Token")} size="sm" />
                      </div>
                      <div className="max-h-20 overflow-y-auto break-all rounded-lg border border-sky-200/80 bg-white/95 px-3 py-2 font-mono text-[11px] text-sky-900 dark:border-sky-400/25 dark:bg-[#181C24] dark:text-sky-200">
                        {result.token}
                      </div>
                    </div>
                  )}

                  {/* Highlight cf_clearance Cookie */}
                  {result.cfClearanceValue && (
                    <div className="border-b border-blue-200/80 bg-blue-50/80 p-4 dark:border-blue-400/25 dark:bg-blue-500/15">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 dark:text-blue-300">
                          <Shield className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                          cf_clearance Cookie
                        </span>
                        <CopyButton text={result.cfClearanceValue} label={t("复制 Cookie", "Copy Cookie")} size="sm" />
                      </div>
                      <div className="max-h-20 overflow-y-auto break-all rounded-lg border border-blue-200/80 bg-white/95 px-3 py-2 font-mono text-[11px] text-blue-900 dark:border-blue-400/25 dark:bg-[#181C24] dark:text-blue-200">
                        {result.cfClearanceValue}
                      </div>
                    </div>
                  )}

                  {/* Raw JSON Response */}
                  <div className="relative flex-1 bg-[#1E2430] text-slate-100">
                    <div className="flex items-center justify-between border-b border-slate-700/70 bg-[#181C24] px-4 py-2 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1.5 font-mono">
                        <Layers className="h-3.5 w-3.5 text-blue-400" />
                        application/json
                      </span>
                      <CopyButton
                        text={typeof result.body === "string" ? result.body : JSON.stringify(result.body, null, 2)}
                        label={t("复制 JSON", "Copy JSON")}
                        size="sm"
                      />
                    </div>
                    <JsonHighlighter value={result.body} />
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
