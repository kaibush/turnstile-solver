import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Code2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Key,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { CopyButton } from "../components/ui/CopyButton"
import { KineticNumber } from "../components/ui/KineticNumber"
import { Modal } from "../components/ui/Modal"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { useToast } from "../components/ui/Toast"
import {
  ApiError,
  api,
  formatDateTime,
  formatNumber,
  formatQuota,
  formatRelativeTime,
  getPublicGatewayUrl,
} from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { ApiKeyItem, ApiKeyScope } from "../types/api"

type StatusFilter = "all" | "active" | "disabled" | "expired"
type ScopeView = "personal" | "all"
type ExpiryPreset = "keep" | "never" | "7d" | "30d" | "90d" | "365d"
type SnippetTab = "curl" | "python" | "node" | "capsolver"

const ALL_SCOPES: Array<{
  id: ApiKeyScope
  labelZh: string
  labelEn: string
  descZh: string
  descEn: string
}> = [
  {
    id: "solver",
    labelZh: "Turnstile / CF 解码",
    labelEn: "Turnstile / CF Solver",
    descZh: "/solve, /createTask, /turnstile, /cf_clearance",
    descEn: "/solve, /createTask, /turnstile, /cf_clearance",
  },
  {
    id: "scrape",
    labelZh: "页面抓取 /scrape & /v1",
    labelEn: "Web Scrape & /v1",
    descZh: "/scrape, /read, /extract, /v1 (FlareSolverr)",
    descEn: "/scrape, /read, /extract, /v1 (FlareSolverr)",
  },
  {
    id: "sessions",
    labelZh: "浏览器会话 /sessions",
    labelEn: "Browser Sessions",
    descZh: "/sessions 持久化上下文与复用",
    descEn: "/sessions persistent browser contexts",
  },
]

const QUOTA_PRESETS = [
  { labelZh: "无限制", labelEn: "Unlimited", value: -1 },
  { labelZh: "500", labelEn: "500", value: 500 },
  { labelZh: "2,000", labelEn: "2,000", value: 2000 },
  { labelZh: "10,000", labelEn: "10,000", value: 10000 },
  { labelZh: "50,000", labelEn: "50,000", value: 50000 },
]

const RPM_PRESETS = [
  { labelZh: "120 RPM", labelEn: "120 RPM", value: 120 },
  { labelZh: "300 RPM", labelEn: "300 RPM", value: 300 },
  { labelZh: "600 RPM", labelEn: "600 RPM", value: 600 },
  { labelZh: "1,200 RPM", labelEn: "1,200 RPM", value: 1200 },
  { labelZh: "不限 (0)", labelEn: "Unlimited (0)", value: 0 },
]

function isExpired(key: ApiKeyItem): boolean {
  return key.expiresAt !== null && key.expiresAt > 0 && key.expiresAt < Date.now()
}

function isExpiringSoon(key: ApiKeyItem): boolean {
  if (!key.expiresAt || key.expiresAt < Date.now()) return false
  return key.expiresAt - Date.now() < 7 * 24 * 3600 * 1000
}

function calcExpiresAt(preset: ExpiryPreset, existing: number | null): number | null {
  if (preset === "keep") return existing
  if (preset === "never") return null
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : preset === "90d" ? 90 : 365
  return Date.now() + days * 24 * 3600 * 1000
}

function buildQuickSnippet(tab: SnippetTab, baseUrl: string, rawKey: string): string {
  if (tab === "curl") {
    return `curl -X POST "${baseUrl}/solve" \\
  -H "Authorization: Bearer ${rawKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/",
    "sitekey": "1x00000000000000000000AA",
    "timeout": 60
  }'`
  }
  if (tab === "python") {
    return `import requests

resp = requests.post(
    "${baseUrl}/solve",
    headers={
        "Authorization": "Bearer ${rawKey}",
        "Content-Type": "application/json",
    },
    json={
        "url": "https://example.com/",
        "sitekey": "1x00000000000000000000AA",
        "timeout": 60,
    },
    timeout=90,
)
resp.raise_for_status()
print(resp.json())`
  }
  if (tab === "node") {
    return `const res = await fetch("${baseUrl}/solve", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${rawKey}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://example.com/",
    sitekey: "1x00000000000000000000AA",
    timeout: 60,
  }),
})
console.log(await res.json())`
  }
  return `curl -X POST "${baseUrl}/createTask" \\
  -H "Content-Type: application/json" \\
  -d '{
    "clientKey": "${rawKey}",
    "task": {
      "type": "TurnstileTaskProxyless",
      "websiteURL": "https://example.com/",
      "websiteKey": "1x00000000000000000000AA"
    }
  }'`
}

export function ApiKeysPage() {
  const { user, refreshUser } = useAuth()
  const { lang, t } = useI18n()
  const { toast } = useToast()
  const baseUrl = useMemo(() => getPublicGatewayUrl(), [])

  const isAdmin = user?.role === "admin"
  const [scopeView, setScopeView] = useState<ScopeView>("personal")
  const [keys, setKeys] = useState<ApiKeyItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")

  // Revealed key cache & per-row states
  const [revealedKeys, setRevealedKeys] = useState<Record<string, string>>({})
  const [visibleMap, setVisibleMap] = useState<Record<string, boolean>>({})
  const [revealingId, setRevealingId] = useState<string | null>(null)
  const [copyingId, setCopyingId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  // Create / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingKey, setEditingKey] = useState<ApiKeyItem | null>(null)
  const [formName, setFormName] = useState("")
  const [formScopes, setFormScopes] = useState<ApiKeyScope[]>(["solver"])
  const [formQuotaLimit, setFormQuotaLimit] = useState<number>(-1)
  const [formRpm, setFormRpm] = useState<number>(600)
  const [formExpiry, setFormExpiry] = useState<ExpiryPreset>("never")
  const [formIps, setFormIps] = useState("")
  const [savingForm, setSavingForm] = useState(false)

  // Created Celebration Modal
  const [createdResult, setCreatedResult] = useState<{ key: ApiKeyItem; rawKey: string } | null>(null)

  // Quick Code Snippet Modal
  const [snippetKey, setSnippetKey] = useState<ApiKeyItem | null>(null)
  const [snippetRaw, setSnippetRaw] = useState<string>("")
  const [snippetLoading, setSnippetLoading] = useState(false)
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("curl")

  // Delete Confirm Modal
  const [deletingKey, setDeletingKey] = useState<ApiKeyItem | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)

  const fetchKeys = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const list = await api.listKeys({ scope: isAdmin ? scopeView : "personal" })
        setKeys(list)
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t("加载密钥列表失败", "Failed to load API keys")
        toast.error(t("获取密钥失败", "Failed to load keys"), msg)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [isAdmin, scopeView, t, toast],
  )

  useEffect(() => {
    void fetchKeys()
  }, [fetchKeys])

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase()
    return keys.filter((k) => {
      const expired = isExpired(k)
      if (statusFilter === "active" && (k.status !== "active" || expired)) return false
      if (statusFilter === "disabled" && k.status !== "disabled") return false
      if (statusFilter === "expired" && !expired) return false

      if (!q) return true
      return (
        k.name.toLowerCase().includes(q) ||
        k.keyPrefix.toLowerCase().includes(q) ||
        k.maskedKey.toLowerCase().includes(q) ||
        k.username?.toLowerCase().includes(q)
      )
    })
  }, [keys, search, statusFilter])

  const stats = useMemo(() => {
    const activeCount = keys.filter((k) => k.status === "active" && !isExpired(k)).length
    const totalCalls = keys.reduce((acc, k) => acc + (k.requestCount || 0), 0)
    return { activeCount, totalCount: keys.length, totalCalls }
  }, [keys])

  const userQuotaPct = useMemo(() => {
    if (!user || user.quotaLimit < 0) return 0
    if (user.quotaLimit === 0) return 100
    return Math.min(100, Math.round((user.quotaUsed / user.quotaLimit) * 100))
  }, [user])

  const ensureRawKey = useCallback(
    async (id: string): Promise<string | null> => {
      if (revealedKeys[id]) return revealedKeys[id]
      try {
        const res = await api.revealKey(id)
        if (res.rawKey) {
          setRevealedKeys((prev) => ({ ...prev, [id]: res.rawKey }))
          return res.rawKey
        }
        return null
      } catch (err) {
        toast.error(
          t("读取完整密钥失败", "Failed to reveal API key"),
          err instanceof ApiError ? err.message : undefined,
        )
        return null
      }
    },
    [revealedKeys, t, toast],
  )

  const handleToggleReveal = async (key: ApiKeyItem) => {
    if (visibleMap[key.id]) {
      setVisibleMap((prev) => ({ ...prev, [key.id]: false }))
      return
    }
    setRevealingId(key.id)
    try {
      const raw = await ensureRawKey(key.id)
      if (raw) {
        setVisibleMap((prev) => ({ ...prev, [key.id]: true }))
      }
    } finally {
      setRevealingId(null)
    }
  }

  const handleCopyKey = async (key: ApiKeyItem) => {
    setCopyingId(key.id)
    try {
      const raw = await ensureRawKey(key.id)
      if (!raw) return
      await navigator.clipboard.writeText(raw)
      setCopiedId(key.id)
      toast.success(t("已复制 API 密钥", "API Key copied"), key.name)
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === key.id ? null : cur))
      }, 1800)
    } catch {
      toast.error(t("复制失败，请手动展开复制", "Copy failed — please reveal and copy manually"))
    } finally {
      setCopyingId(null)
    }
  }

  const handleToggleStatus = async (key: ApiKeyItem) => {
    const nextStatus = key.status === "active" ? "disabled" : "active"
    setTogglingId(key.id)
    setKeys((prev) => prev.map((item) => (item.id === key.id ? { ...item, status: nextStatus } : item)))
    try {
      const updated = await api.updateKey(key.id, { status: nextStatus })
      setKeys((prev) => prev.map((item) => (item.id === key.id ? { ...item, ...updated } : item)))
      toast.success(
        nextStatus === "active" ? t("密钥已启用", "API Key enabled") : t("密钥已禁用", "API Key disabled"),
        key.name,
      )
    } catch (err) {
      setKeys((prev) => prev.map((item) => (item.id === key.id ? { ...item, status: key.status } : item)))
      toast.error(t("更新状态失败", "Failed to update status"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setTogglingId(null)
    }
  }

  const openCreateModal = () => {
    setEditingKey(null)
    setFormName("")
    setFormScopes(["solver"])
    setFormQuotaLimit(-1)
    setFormRpm(600)
    setFormExpiry("never")
    setFormIps("")
    setEditorOpen(true)
  }

  const openEditModal = (key: ApiKeyItem) => {
    setEditingKey(key)
    setFormName(key.name)
    setFormScopes(key.scopes.length > 0 ? [...key.scopes] : ["solver"])
    setFormQuotaLimit(key.quotaLimit)
    setFormRpm(key.rateLimitRpm)
    setFormExpiry(key.expiresAt ? "keep" : "never")
    setFormIps(key.allowedIps.join("\n"))
    setEditorOpen(true)
  }

  const toggleFormScope = (scope: ApiKeyScope) => {
    setFormScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) return prev
        return prev.filter((s) => s !== scope)
      }
      return [...prev, scope]
    })
  }

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = formName.trim()
    if (!trimmedName) {
      toast.warning(t("请输入密钥名称", "Please enter a key name"))
      return
    }
    const allowedIps = formIps
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    const expiresAt = calcExpiresAt(formExpiry, editingKey?.expiresAt ?? null)

    setSavingForm(true)
    try {
      if (editingKey) {
        const updated = await api.updateKey(editingKey.id, {
          name: trimmedName,
          scopes: formScopes,
          quotaLimit: Number.isFinite(formQuotaLimit) ? formQuotaLimit : -1,
          rateLimitRpm: Number.isFinite(formRpm) && formRpm >= 0 ? formRpm : 0,
          allowedIps,
          expiresAt,
        })
        setKeys((prev) => prev.map((k) => (k.id === editingKey.id ? { ...k, ...updated } : k)))
        setEditorOpen(false)
        toast.success(t("密钥配置已更新", "API Key updated"), trimmedName)
      } else {
        const created = await api.createKey({
          name: trimmedName,
          scopes: formScopes,
          quotaLimit: Number.isFinite(formQuotaLimit) ? formQuotaLimit : -1,
          rateLimitRpm: Number.isFinite(formRpm) && formRpm >= 0 ? formRpm : 0,
          allowedIps,
          expiresAt,
        })
        setEditorOpen(false)
        setRevealedKeys((prev) => ({ ...prev, [created.key.id]: created.rawKey }))
        setCreatedResult({ key: created.key, rawKey: created.rawKey })
        await fetchKeys(true)
        void refreshUser()
        toast.success(t("API 密钥创建成功", "API Key created"), trimmedName)
      }
    } catch (err) {
      toast.error(
        editingKey ? t("更新密钥失败", "Update failed") : t("创建密钥失败", "Create failed"),
        err instanceof ApiError ? err.message : undefined,
      )
    } finally {
      setSavingForm(false)
    }
  }

  const openSnippetModal = async (key: ApiKeyItem) => {
    setSnippetKey(key)
    setSnippetTab("curl")
    setSnippetLoading(true)
    const raw = await ensureRawKey(key.id)
    setSnippetRaw(raw || key.maskedKey)
    setSnippetLoading(false)
  }

  const handleDeleteConfirm = async () => {
    if (!deletingKey) return
    setDeletingBusy(true)
    try {
      await api.deleteKey(deletingKey.id)
      setKeys((prev) => prev.filter((k) => k.id !== deletingKey.id))
      toast.success(t("API 密钥已删除", "API Key deleted"), deletingKey.name)
      setDeletingKey(null)
    } catch (err) {
      toast.error(t("删除密钥失败", "Delete failed"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setDeletingBusy(false)
    }
  }

  const jumpToPlayground = (keyId: string, rawKey?: string) => {
    try {
      sessionStorage.setItem("trawl_playground_key_id", keyId)
      if (rawKey) sessionStorage.setItem("trawl_playground_raw_key", rawKey)
    } catch {
      // ignore storage errors
    }
    window.location.hash = "#/playground"
  }

  const filterPills: Array<{ id: StatusFilter; labelZh: string; labelEn: string; count: number }> = useMemo(() => {
    const active = keys.filter((k) => k.status === "active" && !isExpired(k)).length
    const disabled = keys.filter((k) => k.status === "disabled").length
    const expired = keys.filter((k) => isExpired(k)).length
    return [
      { id: "all", labelZh: "全部", labelEn: "All", count: keys.length },
      { id: "active", labelZh: "启用中", labelEn: "Active", count: active },
      { id: "disabled", labelZh: "已禁用", labelEn: "Disabled", count: disabled },
      { id: "expired", labelZh: "已过期", labelEn: "Expired", count: expired },
    ]
  }, [keys])

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
            {t("API 密钥管理", "API Keys")}
          </h1>
          <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">
            {t(
              "为不同业务创建独立的 API 密钥，精细控制解码权限、额度上限、RPM 速率与 IP 白名单。",
              "Issue isolated API keys with fine-grained scopes, quota ceilings, RPM rate limits, and IP allowlists.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
              <button
                type="button"
                onClick={() => setScopeView("personal")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  scopeView === "personal"
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t("仅看我的", "My Keys")}
              </button>
              <button
                type="button"
                onClick={() => setScopeView("all")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  scopeView === "all"
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t("查看全站", "All Users")}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
          >
            <Plus className="h-4 w-4" />
            {t("创建 API 密钥", "Create API Key")}
          </button>
        </div>
      </div>

      {/* Top 3 Summary Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SpotlightCard className="p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("启用中密钥", "Active API Keys")}
              </p>
              <div className="mt-2.5 flex items-baseline gap-2">
                <KineticNumber
                  value={stats.activeCount}
                  className="font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
                />
                <span className="font-mono text-xs text-[#71717A]">
                  / {stats.totalCount} {t("枚", "total")}
                </span>
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200/80 bg-emerald-50 text-emerald-600 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-400">
              <Key className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-xs text-[#71717A]">
            {scopeView === "all" && isAdmin
              ? t("当前正在统计全站所有用户密钥", "Showing aggregated keys across all users")
              : t("支持一键启用/禁用与即时吊销生效", "Instant toggle & real-time revocation")}
          </p>
        </SpotlightCard>

        <SpotlightCard className="p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("密钥累计调用次数", "Total Calls Across Keys")}
              </p>
              <div className="mt-2.5 flex items-baseline gap-2">
                <KineticNumber
                  value={stats.totalCalls}
                  className="font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
                />
                <span className="text-xs text-[#71717A]">{t("次请求", "requests")}</span>
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-400">
              <Activity className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-xs text-[#71717A]">
            {t("包含所有解码、Clearance 与网页抓取调用", "Includes solver, clearance, and scrape calls")}
          </p>
        </SpotlightCard>

        <SpotlightCard className="p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("账户可用额度", "Account Quota Status")}
              </p>
              <div className="mt-2.5 flex items-baseline gap-2">
                {user && user.quotaLimit < 0 ? (
                  <span className="text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
                    {t("无限制", "Unlimited")}
                  </span>
                ) : (
                  <>
                    <KineticNumber
                      value={Math.max(0, (user?.quotaLimit ?? 0) - (user?.quotaUsed ?? 0))}
                      className="font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
                    />
                    <span className="font-mono text-xs text-[#71717A]">
                      {t("剩余", "left")} · {formatNumber(user?.quotaUsed ?? 0)} / {formatQuota(user?.quotaLimit, lang)}
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-200/80 bg-violet-50 text-violet-600 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-400">
              <Zap className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3">
            {user && user.quotaLimit < 0 ? (
              <div className="flex items-center justify-between text-xs text-[#52525B] dark:text-[#A1A1AA]">
                <span>
                  {t("已累计消耗", "Total used")}:{" "}
                  <strong className="font-mono text-[#18181B] dark:text-[#F4F4F5]">
                    {formatNumber(user.quotaUsed)}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300">
                  {t("无限配额", "Unlimited")}
                </span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      userQuotaPct >= 95
                        ? "bg-rose-500"
                        : userQuotaPct >= 80
                          ? "bg-amber-500"
                          : "bg-gradient-to-r from-blue-500 to-emerald-500"
                    }`}
                    style={{ width: `${userQuotaPct}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[11px] text-[#71717A]">
                  <span>
                    {userQuotaPct}% {t("已用", "used")}
                  </span>
                  <span>
                    {formatNumber(user?.quotaUsed ?? 0)} / {formatNumber(user?.quotaLimit ?? 0)}
                  </span>
                </div>
              </div>
            )}
          </div>
        </SpotlightCard>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 md:flex-row md:items-center md:justify-between dark:border-white/[0.08] dark:bg-[#1A1D25]">
        <div className="relative flex-1 md:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("搜索密钥名称、前缀或归属用户...", "Search key name, prefix, or owner...")}
            className="w-full rounded-xl border border-slate-200/90 bg-[#F8F9FB] py-2 pl-9 pr-3 text-sm text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.09] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#1A1D25] dark:focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
            {filterPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  statusFilter === pill.id
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                <span>{t(pill.labelZh, pill.labelEn)}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                    statusFilter === pill.id
                      ? "bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
                      : "bg-slate-200/70 text-[#52525B] dark:bg-white/[0.08] dark:text-[#A1A1AA]"
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchKeys(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#52525B] transition hover:bg-[#F8F9FB] hover:text-[#18181B] disabled:opacity-60 dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {t("刷新", "Refresh")}
          </button>
        </div>
      </div>

      {/* Keys Table Card */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D25]">
        {loading ? (
          <div className="divide-y divide-slate-200/75 p-4 dark:divide-white/[0.07]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-4">
                <div className="space-y-2">
                  <div className="h-4 w-36 animate-pulse rounded bg-slate-200/75 dark:bg-[#222631]" />
                  <div className="h-3 w-48 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
                </div>
                <div className="h-7 w-44 animate-pulse rounded-lg bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-7 w-24 animate-pulse rounded-lg bg-[#F1F2F6] dark:bg-[#14171F]" />
              </div>
            ))}
          </div>
        ) : filteredKeys.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-400">
              <Key className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {keys.length === 0
                ? t("还没有创建 API 密钥", "No API keys yet")
                : t("没有符合筛选条件的密钥", "No matching API keys")}
            </h3>
            <p className="mt-1.5 max-w-sm text-sm text-[#52525B] dark:text-[#A1A1AA]">
              {keys.length === 0
                ? t(
                    "创建您的第一枚 API 密钥即可开始调用 Turnstile 解码、Cloudflare Clearance 与网页抓取网关。",
                    "Create your first API key to authenticate against Turnstile solver, clearance, and scraping endpoints.",
                  )
                : t(
                    "请尝试清空搜索词或切换状态筛选条件。",
                    "Try clearing your search query or switching status filter pills.",
                  )}
            </p>
            {keys.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
              >
                <Plus className="h-4 w-4" />
                {t("立即创建第一枚密钥", "Create Your First Key")}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="border-b border-slate-200/80 bg-[#F8F9FB] text-[11px] font-semibold uppercase tracking-wider text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]">
                <tr>
                  <th className="px-4 py-3">{t("密钥名称与权限", "Name & Scopes")}</th>
                  <th className="px-4 py-3">API Key</th>
                  <th className="px-4 py-3">{t("状态", "Status")}</th>
                  <th className="px-4 py-3">{t("额度 / 限流", "Quota / Rate")}</th>
                  <th className="px-4 py-3">{t("有效期与活跃度", "Expiry & Activity")}</th>
                  <th className="px-4 py-3 text-right">{t("操作", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.07]">
                {filteredKeys.map((key) => {
                  const expired = isExpired(key)
                  const expiring = isExpiringSoon(key)
                  const revealed = visibleMap[key.id] && revealedKeys[key.id]
                  const quotaPct =
                    key.quotaLimit < 0
                      ? 0
                      : key.quotaLimit === 0
                        ? 100
                        : Math.min(100, Math.round((key.quotaUsed / key.quotaLimit) * 100))

                  return (
                    <tr key={key.id} className="group transition hover:bg-[#F8F9FB] dark:hover:bg-white/[0.025]">
                      {/* Name + Owner + Scopes */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">{key.name}</span>
                            {isAdmin && scopeView === "all" && key.username && (
                              <span className="inline-flex items-center rounded-full border border-slate-200/80 bg-[#F8F9FB] px-2 py-0.5 font-mono text-[11px] font-medium text-[#52525B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA]">
                                @{key.username}
                              </span>
                            )}
                            {key.allowedIps.length > 0 && (
                              <span
                                title={key.allowedIps.join(", ")}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-[#F8F9FB] px-1.5 py-0.5 text-[10px] font-medium text-[#52525B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA]"
                              >
                                <Globe className="h-2.5 w-2.5 text-blue-600 dark:text-blue-400" />
                                {key.allowedIps.length} IP
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {key.scopes.map((sc) => (
                              <span
                                key={sc}
                                className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  sc === "solver"
                                    ? "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-300"
                                    : sc === "scrape"
                                      ? "border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300"
                                      : "border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300"
                                }`}
                              >
                                {sc}
                              </span>
                            ))}
                          </div>
                        </div>
                      </td>

                      {/* API Key Pill + Eye + Copy + Snippet */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="inline-flex max-w-[290px] items-center gap-1 rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#14171F]">
                          <code
                            className="truncate font-mono text-xs text-[#18181B] dark:text-[#F4F4F5]"
                            title={revealed ? revealedKeys[key.id] : key.maskedKey}
                          >
                            {revealed ? revealedKeys[key.id] : key.maskedKey}
                          </code>
                          <div className="ml-1 flex shrink-0 items-center gap-0.5 border-l border-slate-200/80 pl-1.5 dark:border-white/[0.08]">
                            <button
                              type="button"
                              onClick={() => void handleToggleReveal(key)}
                              disabled={revealingId === key.id}
                              title={revealed ? t("隐藏密钥", "Hide key") : t("查看完整密钥", "Reveal key")}
                              className="rounded-md p-1 text-[#71717A] transition hover:bg-slate-200/70 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                            >
                              {revealingId === key.id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : revealed ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyKey(key)}
                              disabled={copyingId === key.id}
                              title={t("复制完整密钥", "Copy full key")}
                              className="rounded-md p-1 text-[#71717A] transition hover:bg-slate-200/70 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                            >
                              {copiedId === key.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void openSnippetModal(key)}
                              title={t("快捷接入代码", "Quick integration code")}
                              className="rounded-md p-1 text-[#71717A] transition hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-500/12 dark:hover:text-blue-400"
                            >
                              <Code2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </td>

                      {/* Interactive Status Switch */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex flex-col items-start gap-1.5">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={key.status === "active"}
                              disabled={togglingId === key.id}
                              onClick={() => void handleToggleStatus(key)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/25 disabled:opacity-50 ${
                                key.status === "active" ? "bg-emerald-500" : "bg-slate-200 dark:bg-slate-700"
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                  key.status === "active" ? "translate-x-4.5" : "translate-x-1"
                                }`}
                              />
                            </button>
                            <span
                              className={`text-xs font-medium ${
                                key.status === "active" ? "text-emerald-700 dark:text-emerald-400" : "text-[#71717A]"
                              }`}
                            >
                              {key.status === "active" ? t("启用中", "Active") : t("已禁用", "Disabled")}
                            </span>
                          </div>
                          {expired && (
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200/80 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                              {t("已过期", "Expired")}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Quota + RPM */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="w-40 space-y-1.5">
                          <div className="flex items-center justify-between gap-1.5 font-mono text-[11px] tabular-nums">
                            <span className="text-[#18181B] dark:text-[#F4F4F5]">
                              {formatNumber(key.quotaUsed)}
                              <span className="text-[#71717A]">
                                {" / "}
                                {key.quotaLimit < 0 ? t("无限", "∞") : formatQuota(key.quotaLimit, lang)}
                              </span>
                            </span>
                            <span className="rounded-md border border-amber-200/80 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300">
                              {key.rateLimitRpm > 0 ? `${key.rateLimitRpm} RPM` : t("不限速", "No RPM")}
                            </span>
                          </div>
                          {key.quotaLimit >= 0 ? (
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  quotaPct >= 95
                                    ? "bg-rose-500"
                                    : quotaPct >= 80
                                      ? "bg-amber-500"
                                      : "bg-gradient-to-r from-blue-500 to-emerald-500"
                                }`}
                                style={{ width: `${quotaPct}%` }}
                              />
                            </div>
                          ) : (
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                              <div className="h-full w-full rounded-full bg-gradient-to-r from-blue-500/30 to-emerald-500/30" />
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Expiry & Last Used */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="space-y-1 text-xs">
                          <div className="flex items-center gap-1.5">
                            <Clock
                              className={`h-3.5 w-3.5 ${
                                expired
                                  ? "text-rose-600 dark:text-rose-400"
                                  : expiring
                                    ? "text-amber-600 dark:text-amber-400"
                                    : "text-[#71717A]"
                              }`}
                            />
                            <span
                              className={
                                expired
                                  ? "font-medium text-rose-600 dark:text-rose-400"
                                  : expiring
                                    ? "font-medium text-amber-600 dark:text-amber-400"
                                    : "text-[#52525B] dark:text-[#A1A1AA]"
                              }
                            >
                              {key.expiresAt
                                ? formatDateTime(key.expiresAt, lang).slice(0, 10)
                                : t("永不过期", "Never")}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[11px] text-[#71717A] tabular-nums">
                            <span>{formatRelativeTime(key.lastUsedAt, lang)}</span>
                            <span>·</span>
                            <span>
                              {formatNumber(key.requestCount)} {t("次", "calls")}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right align-middle">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(key)}
                            title={t("编辑配置", "Edit key")}
                            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openSnippetModal(key)}
                            title={t("接入示例代码", "Code snippets")}
                            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-500/12 dark:hover:text-blue-400"
                          >
                            <Code2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingKey(key)}
                            title={t("删除密钥", "Delete key")}
                            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/12 dark:hover:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Key Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingKey ? t("编辑 API 密钥", "Edit API Key") : t("创建新 API 密钥", "Create API Key")}
        description={
          editingKey
            ? t(
                "修改密钥的权限范围、额度限制、速率与有效期，保存后立即生效。",
                "Changes take effect immediately across the gateway.",
              )
            : t(
                "新密钥将生成唯一的 sk-trawl- 前缀凭据并可随时启停。",
                "A unique sk-trawl- credential will be issued immediately.",
              )
        }
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] hover:text-[#18181B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="submit"
              form="api-key-editor-form"
              disabled={savingForm}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {savingForm ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : editingKey ? (
                <Check className="h-4 w-4" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {editingKey ? t("保存修改", "Save Changes") : t("立即创建", "Create Key")}
            </button>
          </div>
        }
      >
        <form id="api-key-editor-form" onSubmit={handleSaveForm} className="space-y-5">
          {/* Name */}
          <div>
            <label
              htmlFor="key-form-name"
              className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
            >
              {t("密钥名称", "Key Name")} <span className="text-rose-600 dark:text-rose-400">*</span>
            </label>
            <input
              id="key-form-name"
              type="text"
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder={t("例如：生产环境解码服务 / 爬虫集群 A", "e.g., Production Solver / Scraper Cluster A")}
              className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-sm text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            />
          </div>

          {/* Scopes tactile cards */}
          <div>
            <div className="mb-2 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("接口权限范围 (Scopes)", "Allowed Scopes")}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {ALL_SCOPES.map((sc) => {
                const checked = formScopes.includes(sc.id)
                const scopeChipClass =
                  sc.id === "solver"
                    ? "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-300"
                    : sc.id === "scrape"
                      ? "border-blue-200/80 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300"
                      : "border-amber-200/80 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300"
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => toggleFormScope(sc.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      checked
                        ? "border-blue-500/60 bg-blue-50/50 text-[#18181B] dark:border-blue-400/50 dark:bg-blue-500/10 dark:text-[#F4F4F5]"
                        : "border-slate-200/80 bg-[#F8F9FB] hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#14171F] dark:hover:border-white/20"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${scopeChipClass}`}
                      >
                        {sc.id}
                      </span>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                          checked
                            ? "border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500"
                            : "border-slate-300 dark:border-white/25"
                        }`}
                      >
                        {checked && <Check className="h-2.5 w-2.5" />}
                      </span>
                    </div>
                    <span className="mt-2 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      {t(sc.labelZh, sc.labelEn)}
                    </span>
                    <span className="mt-0.5 text-[11px] leading-snug text-[#71717A]">{t(sc.descZh, sc.descEn)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Quota & RPM */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="key-form-quota"
                className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
              >
                {t("调用额度上限 (-1 为不限制)", "Quota Limit (-1 = Unlimited)")}
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {QUOTA_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setFormQuotaLimit(p.value)}
                    className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-medium transition ${
                      formQuotaLimit === p.value
                        ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                        : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                    }`}
                  >
                    {t(p.labelZh, p.labelEn)}
                  </button>
                ))}
              </div>
              <input
                id="key-form-quota"
                type="number"
                min={-1}
                value={formQuotaLimit}
                onChange={(e) => setFormQuotaLimit(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="key-form-rpm"
                className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
              >
                {t("速率限制 (每分钟请求 RPM)", "Rate Limit (RPM)")}
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {RPM_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setFormRpm(p.value)}
                    className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-medium transition ${
                      formRpm === p.value
                        ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                        : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                    }`}
                  >
                    {t(p.labelZh, p.labelEn)}
                  </button>
                ))}
              </div>
              <input
                id="key-form-rpm"
                type="number"
                min={0}
                value={formRpm}
                onChange={(e) => setFormRpm(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
              <p className="mt-1.5 text-[11px] text-[#71717A] dark:text-[#A1A1AA]">
                {t(
                  "填 0 表示不限速；异步轮询 /getTaskResult 与 /result 不计入限流。",
                  "Set 0 for unlimited; polling /getTaskResult and /result does not consume RPM.",
                )}
              </p>
            </div>
          </div>

          {/* Expiration */}
          <div>
            <div className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("有效期", "Expiration")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ...(editingKey?.expiresAt
                    ? [
                        {
                          id: "keep" as const,
                          zh: `保持现有 (${formatDateTime(editingKey.expiresAt, lang).slice(0, 10)})`,
                          en: `Keep (${formatDateTime(editingKey.expiresAt, lang).slice(0, 10)})`,
                        },
                      ]
                    : []),
                  { id: "never" as const, zh: "永不过期", en: "Never" },
                  { id: "7d" as const, zh: "7 天", en: "7 Days" },
                  { id: "30d" as const, zh: "30 天", en: "30 Days" },
                  { id: "90d" as const, zh: "90 天", en: "90 Days" },
                  { id: "365d" as const, zh: "1 年", en: "1 Year" },
                ] as Array<{ id: ExpiryPreset; zh: string; en: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormExpiry(opt.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    formExpiry === opt.id
                      ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                      : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                  }`}
                >
                  {t(opt.zh, opt.en)}
                </button>
              ))}
            </div>
          </div>

          {/* IP Allowlist */}
          <div>
            <label
              htmlFor="key-form-ips"
              className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
            >
              {t("IP 白名单（可选，留空允许所有来源 IP）", "IP Allowlist (Optional — leave empty to allow any IP)")}
            </label>
            <textarea
              id="key-form-ips"
              rows={2}
              value={formIps}
              onChange={(e) => setFormIps(e.target.value)}
              placeholder={t(
                "多个 IP 可使用逗号或换行分隔，例如：1.2.3.4, 5.6.7.8",
                "Separate IPs by comma or newline, e.g. 1.2.3.4, 5.6.7.8",
              )}
              className="w-full rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 font-mono text-xs text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            />
          </div>
        </form>
      </Modal>

      {/* Created Key Celebration Modal */}
      <Modal
        open={Boolean(createdResult)}
        onClose={() => setCreatedResult(null)}
        title={t("API 密钥已签发", "API Key Issued")}
        description={t(
          "请妥善保管您的密钥，切勿泄露到公开仓库或前端代码。",
          "Store this secret securely and avoid exposing it in client-side code.",
        )}
        size="md"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (createdResult) {
                  const id = createdResult.key.id
                  const raw = createdResult.rawKey
                  setCreatedResult(null)
                  jumpToPlayground(id, raw)
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              <Play className="h-4 w-4" />
              {t("前往解码实验室测试", "Test in Playground")}
            </button>
            <button
              type="button"
              onClick={() => setCreatedResult(null)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("完成", "Done")}
            </button>
          </div>
        }
      >
        {createdResult && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/80 p-3.5 dark:border-emerald-500/25 dark:bg-emerald-500/12">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-white">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                  {createdResult.key.name}
                </div>
                <div className="text-xs text-emerald-800/80 dark:text-emerald-200/80">
                  {t("权限：", "Scopes: ")}
                  {createdResult.key.scopes.join(", ")} ·{" "}
                  {createdResult.key.rateLimitRpm > 0 ? `${createdResult.key.rateLimitRpm} RPM` : t("不限速", "No RPM")}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-[#161922] p-4 text-slate-100">
              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-mono uppercase tracking-wider">Secret API Key</span>
                <CopyButton
                  text={createdResult.rawKey}
                  label={t("复制密钥", "Copy Key")}
                  size="sm"
                  className="!border-slate-700/80 !bg-slate-800/80 !text-slate-200 hover:!border-slate-600 hover:!bg-slate-700 hover:!text-white"
                />
              </div>
              <code className="block break-all font-mono text-sm font-semibold text-emerald-300">
                {createdResult.rawKey}
              </code>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2.5 text-xs text-[#52525B] dark:border-white/[0.08] dark:bg-[#14171F] dark:text-[#A1A1AA]">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                {t("快速验证：复制一键 cURL 解码命令", "Quick verify: copy ready-to-run cURL")}
              </span>
              <CopyButton
                text={buildQuickSnippet("curl", baseUrl, createdResult.rawKey)}
                label={t("复制 cURL", "Copy cURL")}
                size="sm"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Quick Integration Snippet Modal */}
      <Modal
        open={Boolean(snippetKey)}
        onClose={() => setSnippetKey(null)}
        title={
          snippetKey
            ? `${t("快捷接入代码", "Quick Integration")} · ${snippetKey.name}`
            : t("快捷接入代码", "Quick Integration")
        }
        description={t(
          "已自动注入当前网关地址与该密钥真实凭据，可直接复制运行。",
          "Pre-filled with your live gateway URL and this API key.",
        )}
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-2">
            {snippetKey && (
              <button
                type="button"
                onClick={() => {
                  const id = snippetKey.id
                  const raw = snippetRaw
                  setSnippetKey(null)
                  jumpToPlayground(id, raw)
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200/80 bg-violet-50 px-3.5 py-2 text-xs font-medium text-violet-700 transition hover:bg-violet-100/80 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-300 dark:hover:bg-violet-500/20"
              >
                <Play className="h-3.5 w-3.5" />
                {t("在实验室测试此密钥", "Open in Playground")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSnippetKey(null)}
              className="rounded-xl bg-[#22252D] px-4 py-2 text-xs font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {t("关闭", "Close")}
            </button>
          </div>
        }
      >
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
              {(
                [
                  { id: "curl", label: "cURL /solve" },
                  { id: "python", label: "Python" },
                  { id: "node", label: "Node.js" },
                  { id: "capsolver", label: "Capsolver" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetTab(tab.id)}
                  className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                    snippetTab === tab.id
                      ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                      : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {!snippetLoading && (
              <CopyButton
                text={buildQuickSnippet(snippetTab, baseUrl, snippetRaw)}
                label={t("复制代码", "Copy Snippet")}
                size="sm"
              />
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#161922] text-slate-100">
            {snippetLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
                {t("正在安全读取密钥...", "Loading key secret...")}
              </div>
            ) : (
              <pre className="max-h-[360px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-100">
                <code>{buildQuickSnippet(snippetTab, baseUrl, snippetRaw)}</code>
              </pre>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#71717A]">
            <Shield className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            {t(
              "提示：也支持通过 X-API-Key 请求头或 JSON Body 中的 clientKey 字段传递密钥。",
              "Tip: You can also authenticate using the X-API-Key header or body.clientKey.",
            )}
          </div>
        </div>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        open={Boolean(deletingKey)}
        onClose={() => setDeletingKey(null)}
        title={t("确认删除 API 密钥", "Delete API Key")}
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingKey(null)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              disabled={deletingBusy}
              onClick={() => void handleDeleteConfirm()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-700 active:scale-[0.98] disabled:opacity-60"
            >
              {deletingBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {t("确认删除", "Delete")}
            </button>
          </div>
        }
      >
        {deletingKey && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200/80 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                {t(
                  "删除后该密钥将立即失效且不可恢复，使用该密钥的所有客户端请求都将返回 401 鉴权失败。",
                  "This action is permanent. All clients using this key will immediately receive 401 Unauthorized.",
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#14171F]">
              <div className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">{deletingKey.name}</div>
              <code className="mt-0.5 block font-mono text-xs text-[#71717A]">{deletingKey.maskedKey}</code>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
