import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Eye,
  EyeOff,
  Key,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { KineticNumber } from "../components/ui/KineticNumber"
import { Modal } from "../components/ui/Modal"
import { SpotlightCard } from "../components/ui/SpotlightCard"
import { useToast } from "../components/ui/Toast"
import { ApiError, api, formatDateTime, formatNumber, formatQuota, formatRelativeTime } from "../lib/api"
import { useAuth } from "../lib/auth"
import { useI18n } from "../lib/i18n"
import type { PublicUser, UserRole, UserStatus } from "../types/api"

const AVATAR_PALETTES = [
  "bg-blue-100 text-blue-800 ring-1 ring-inset ring-blue-200/80 dark:bg-blue-500/20 dark:text-blue-200 dark:ring-blue-400/25",
  "bg-emerald-100 text-emerald-800 ring-1 ring-inset ring-emerald-200/80 dark:bg-emerald-500/20 dark:text-emerald-200 dark:ring-emerald-400/25",
  "bg-violet-100 text-violet-800 ring-1 ring-inset ring-violet-200/80 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-400/25",
  "bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200/80 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-400/25",
  "bg-rose-100 text-rose-800 ring-1 ring-inset ring-rose-200/80 dark:bg-rose-500/20 dark:text-rose-200 dark:ring-rose-400/25",
  "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-400/25",
]

function avatarStyle(seed: string): string {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length]
}

function initialsOf(name: string, username: string): string {
  const source = (name || username || "U").trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

const QUOTA_PRESETS = [
  { zh: "无限制 (-1)", en: "Unlimited (-1)", value: -1 },
  { zh: "1,000", en: "1,000", value: 1000 },
  { zh: "10,000", en: "10,000", value: 10000 },
  { zh: "50,000", en: "50,000", value: 50000 },
]

export function UsersPage() {
  const { user, refreshUser } = useAuth()
  const { lang, t } = useI18n()
  const { toast } = useToast()

  const isAdmin = user?.role === "admin"

  const [users, setUsers] = useState<PublicUser[]>([])
  const [summary, setSummary] = useState({
    totalUsers: 0,
    activeUsers: 0,
    disabledUsers: 0,
    adminCount: 0,
  })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  // Filters
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all")
  const [statusFilter, setStatusFilter] = useState<"all" | UserStatus>("all")
  const [togglingId, setTogglingId] = useState<string | null>(null)

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false)
  const [cUsername, setCUsername] = useState("")
  const [cDisplayName, setCDisplayName] = useState("")
  const [cEmail, setCEmail] = useState("")
  const [cPassword, setCPassword] = useState("")
  const [cShowPwd, setCShowPwd] = useState(false)
  const [cRole, setCRole] = useState<UserRole>("user")
  const [cQuota, setCQuota] = useState<number>(1000)
  const [creating, setCreating] = useState(false)

  // Edit Modal
  const [editingUser, setEditingUser] = useState<PublicUser | null>(null)
  const [eDisplayName, setEDisplayName] = useState("")
  const [eEmail, setEEmail] = useState("")
  const [eRole, setERole] = useState<UserRole>("user")
  const [eStatus, setEStatus] = useState<UserStatus>("active")
  const [eQuotaLimit, setEQuotaLimit] = useState<number>(-1)
  const [eResetQuotaUsed, setEResetQuotaUsed] = useState(false)
  const [eNewPassword, setENewPassword] = useState("")
  const [eSaving, setESaving] = useState(false)

  // Quick Quota Modal
  const [quotaUser, setQuotaUser] = useState<PublicUser | null>(null)
  const [qLimit, setQLimit] = useState<number>(-1)
  const [qResetUsed, setQResetUsed] = useState(false)
  const [qSaving, setQSaving] = useState(false)

  // Delete Confirm Modal
  const [deletingUser, setDeletingUser] = useState<PublicUser | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)

  const fetchUsers = useCallback(
    async (silent = false) => {
      if (!isAdmin) return
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const res = await api.adminListUsers()
        setUsers(res.items ?? [])
        if (res.summary) {
          setSummary(res.summary)
        } else {
          const items = res.items ?? []
          setSummary({
            totalUsers: items.length,
            activeUsers: items.filter((u) => u.status === "active").length,
            disabledUsers: items.filter((u) => u.status === "disabled").length,
            adminCount: items.filter((u) => u.role === "admin").length,
          })
        }
      } catch (err) {
        toast.error(t("加载用户列表失败", "Failed to load users"), err instanceof ApiError ? err.message : undefined)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [isAdmin, t, toast],
  )

  useEffect(() => {
    void fetchUsers()
  }, [fetchUsers])

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false
      if (statusFilter !== "all" && u.status !== statusFilter) return false
      if (!q) return true
      return (
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q)
      )
    })
  }, [users, search, roleFilter, statusFilter])

  const handleToggleStatus = async (target: PublicUser) => {
    if (target.id === user?.id) {
      toast.warning(t("无法禁用当前登录的管理员账号", "You cannot disable your own account"))
      return
    }
    const nextStatus: UserStatus = target.status === "active" ? "disabled" : "active"
    setTogglingId(target.id)
    setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, status: nextStatus } : u)))
    try {
      await api.adminUpdateUser(target.id, { status: nextStatus })
      await fetchUsers(true)
      toast.success(
        nextStatus === "active" ? t("用户已启用", "User enabled") : t("用户已禁用", "User disabled"),
        `@${target.username}`,
      )
    } catch (err) {
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, status: target.status } : u)))
      toast.error(t("更新状态失败", "Status update failed"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setTogglingId(null)
    }
  }

  const openCreateModal = () => {
    setCUsername("")
    setCDisplayName("")
    setCEmail("")
    setCPassword("")
    setCShowPwd(false)
    setCRole("user")
    setCQuota(1000)
    setCreateOpen(true)
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cUsername.trim() || !cPassword) {
      toast.warning(t("请填写用户名和初始密码", "Username and password are required"))
      return
    }
    setCreating(true)
    try {
      await api.adminCreateUser({
        username: cUsername.trim(),
        password: cPassword,
        displayName: cDisplayName.trim() || cUsername.trim(),
        email: cEmail.trim() || undefined,
        role: cRole,
        quotaLimit: Number.isFinite(cQuota) ? cQuota : -1,
      })
      setCreateOpen(false)
      await fetchUsers(true)
      toast.success(t("新用户创建成功", "User created"), `@${cUsername.trim()}`)
    } catch (err) {
      toast.error(t("创建用户失败", "Failed to create user"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setCreating(false)
    }
  }

  const openEditModal = (target: PublicUser) => {
    setEditingUser(target)
    setEDisplayName(target.displayName)
    setEEmail(target.email ?? "")
    setERole(target.role)
    setEStatus(target.status)
    setEQuotaLimit(target.quotaLimit)
    setEResetQuotaUsed(false)
    setENewPassword("")
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingUser) return
    setESaving(true)
    try {
      await api.adminUpdateUser(editingUser.id, {
        displayName: eDisplayName.trim() || editingUser.username,
        email: eEmail.trim() || null,
        role: editingUser.id === user?.id ? editingUser.role : eRole,
        status: editingUser.id === user?.id ? editingUser.status : eStatus,
        quotaLimit: Number.isFinite(eQuotaLimit) ? eQuotaLimit : -1,
        ...(eResetQuotaUsed ? { quotaUsed: 0 } : {}),
        ...(eNewPassword.trim() ? { password: eNewPassword.trim() } : {}),
      })
      if (editingUser.id === user?.id) {
        void refreshUser()
      }
      setEditingUser(null)
      await fetchUsers(true)
      toast.success(t("用户信息已更新", "User updated"), `@${editingUser.username}`)
    } catch (err) {
      toast.error(t("更新失败", "Update failed"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setESaving(false)
    }
  }

  const openQuotaModal = (target: PublicUser) => {
    setQuotaUser(target)
    setQLimit(target.quotaLimit)
    setQResetUsed(false)
  }

  const handleSaveQuota = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quotaUser) return
    setQSaving(true)
    try {
      await api.adminUpdateUser(quotaUser.id, {
        quotaLimit: Number.isFinite(qLimit) ? qLimit : -1,
        ...(qResetUsed ? { quotaUsed: 0 } : {}),
      })
      if (quotaUser.id === user?.id) void refreshUser()
      setQuotaUser(null)
      await fetchUsers(true)
      toast.success(t("额度已调整", "Quota updated"), `@${quotaUser.username}`)
    } catch (err) {
      toast.error(t("调整额度失败", "Failed to update quota"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setQSaving(false)
    }
  }

  const handleDeleteUser = async () => {
    if (!deletingUser) return
    setDeletingBusy(true)
    try {
      await api.adminDeleteUser(deletingUser.id)
      setDeletingUser(null)
      await fetchUsers(true)
      toast.success(t("用户已删除", "User deleted"), `@${deletingUser.username}`)
    } catch (err) {
      toast.error(t("删除用户失败", "Failed to delete user"), err instanceof ApiError ? err.message : undefined)
    } finally {
      setDeletingBusy(false)
    }
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-rose-200/80 bg-rose-50 text-rose-600 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-400">
          <ShieldAlert className="h-8 w-8" />
        </div>
        <h2 className="mt-5 text-xl font-semibold text-[#18181B] dark:text-[#F4F4F5]">
          {t("仅超级管理员可访问", "Administrator Access Required")}
        </h2>
        <p className="mt-2 max-w-md text-sm text-[#52525B] dark:text-[#A1A1AA]">
          {t(
            "您当前的账号角色为普通用户，无权查看或管理全站用户配额与权限。",
            "Your current account role does not have permission to manage users or quotas.",
          )}
        </p>
        <a
          href="#/dashboard"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("返回总览仪表盘", "Back to Dashboard")}
        </a>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
            {t("用户与配额管理", "User & Quota Management")}
          </h1>
          <p className="mt-1 text-sm text-[#52525B] dark:text-[#A1A1AA]">
            {t(
              "管理所有控制台注册用户，实时分配调用额度、调整角色权限与启停账户。",
              "Manage console accounts, assign API call quotas, adjust roles, and control account access.",
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
        >
          <UserPlus className="h-4 w-4" />
          {t("新建用户", "Create User")}
        </button>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <SpotlightCard className="p-4 sm:p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("总用户数", "Total Users")}
              </p>
              <KineticNumber
                value={summary.totalUsers}
                className="mt-2 block font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
              />
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-blue-200/80 bg-blue-50 text-blue-600 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-400">
              <Users className="h-4 w-4" />
            </div>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("正常活跃", "Active Users")}
              </p>
              <KineticNumber
                value={summary.activeUsers}
                className="mt-2 block font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
              />
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-200/80 bg-emerald-50 text-emerald-600 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-400">
              <UserCheck className="h-4 w-4" />
            </div>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("已禁用账号", "Disabled")}
              </p>
              <KineticNumber
                value={summary.disabledUsers}
                className={`mt-2 block font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                  summary.disabledUsers > 0 ? "text-rose-600 dark:text-rose-400" : "text-[#18181B] dark:text-[#F4F4F5]"
                }`}
              />
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-200/80 bg-rose-50 text-rose-600 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-400">
              <Ban className="h-4 w-4" />
            </div>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                {t("管理员账号", "Admins")}
              </p>
              <KineticNumber
                value={summary.adminCount}
                className="mt-2 block font-mono text-2xl font-semibold tracking-tight text-[#18181B] tabular-nums dark:text-[#F4F4F5]"
              />
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-200/80 bg-violet-50 text-violet-600 dark:border-violet-500/25 dark:bg-violet-500/12 dark:text-violet-400">
              <ShieldCheck className="h-4 w-4" />
            </div>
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
            placeholder={t("搜索用户名、昵称或邮箱...", "Search username, display name, or email...")}
            className="w-full rounded-xl border border-slate-200/90 bg-[#F8F9FB] py-2 pl-9 pr-3 text-sm text-[#18181B] outline-none transition placeholder:text-[#71717A]/75 focus:border-blue-500/60 focus:bg-white focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.09] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:placeholder:text-[#71717A] dark:focus:border-blue-400/60 dark:focus:bg-[#1A1D25] dark:focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
            {(
              [
                { id: "all", zh: "全部角色", en: "All Roles" },
                { id: "admin", zh: "管理员", en: "Admin" },
                { id: "user", zh: "普通用户", en: "User" },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRoleFilter(r.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  roleFilter === r.id
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t(r.zh, r.en)}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl bg-[#F1F2F6] p-1 dark:bg-[#14171F]">
            {(
              [
                { id: "all", zh: "全部状态", en: "All" },
                { id: "active", zh: "正常", en: "Active" },
                { id: "disabled", zh: "已禁用", en: "Disabled" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStatusFilter(s.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  statusFilter === s.id
                    ? "bg-white text-[#18181B] shadow-[0_1px_3px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.04)] dark:bg-[#222631] dark:text-[#F4F4F5]"
                    : "text-[#71717A] hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]"
                }`}
              >
                {t(s.zh, s.en)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchUsers(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-xs font-medium text-[#52525B] transition hover:bg-[#F8F9FB] hover:text-[#18181B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D] dark:hover:text-[#F4F4F5]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {t("刷新", "Refresh")}
          </button>
        </div>
      </div>

      {/* Users Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#1A1D25]">
        {loading ? (
          <div className="divide-y divide-slate-200/75 p-4 dark:divide-white/[0.07]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-4">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 animate-pulse rounded-full bg-slate-200/75 dark:bg-[#222631]" />
                  <div className="space-y-1.5">
                    <div className="h-4 w-28 animate-pulse rounded bg-slate-200/75 dark:bg-[#222631]" />
                    <div className="h-3 w-40 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
                  </div>
                </div>
                <div className="h-5 w-20 animate-pulse rounded-full bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-5 w-32 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
                <div className="h-7 w-24 animate-pulse rounded bg-[#F1F2F6] dark:bg-[#14171F]" />
              </div>
            ))}
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <Users className="h-10 w-10 text-slate-300 dark:text-slate-600" />
            <h3 className="mt-3 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("没有匹配的用户", "No matching users")}
            </h3>
            <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">
              {t("请尝试修改搜索条件或新建用户账号。", "Adjust your filters or create a new user account.")}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] text-left text-sm">
              <thead className="border-b border-slate-200/80 bg-[#F8F9FB] text-[11px] font-semibold uppercase tracking-wider text-[#71717A] dark:border-white/[0.08] dark:bg-[#14171F]">
                <tr>
                  <th className="px-4 py-3">{t("用户信息", "User")}</th>
                  <th className="px-3 py-3">{t("角色", "Role")}</th>
                  <th className="px-3 py-3">{t("状态", "Status")}</th>
                  <th className="px-3 py-3">{t("额度使用情况", "Quota Usage")}</th>
                  <th className="px-3 py-3">{t("密钥 / 调用量", "Keys / Calls")}</th>
                  <th className="px-3 py-3">{t("最近登录 / 注册", "Last Login / Joined")}</th>
                  <th className="px-4 py-3 text-right">{t("操作", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.07]">
                {filteredUsers.map((u) => {
                  const isSelf = u.id === user?.id
                  const quotaPct =
                    u.quotaLimit < 0
                      ? 0
                      : u.quotaLimit === 0
                        ? 100
                        : Math.min(100, Math.round((u.quotaUsed / u.quotaLimit) * 100))

                  return (
                    <tr key={u.id} className="transition hover:bg-[#F8F9FB] dark:hover:bg-white/[0.025]">
                      {/* Avatar + Name + Username + Email */}
                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarStyle(u.username)}`}
                          >
                            {initialsOf(u.displayName, u.username)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                {u.displayName}
                              </span>
                              {isSelf && (
                                <span className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/12 dark:text-blue-300">
                                  {t("我", "You")}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-[#71717A]">
                              <span className="font-mono">@{u.username}</span>
                              {u.email && (
                                <>
                                  <span>·</span>
                                  <span className="truncate">{u.email}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Role */}
                      <td className="whitespace-nowrap px-3 py-3.5 align-middle">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            u.role === "admin"
                              ? "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/15 dark:text-violet-300"
                              : "border-slate-200/80 bg-[#F8F9FB] text-[#52525B] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA]"
                          }`}
                        >
                          {u.role === "admin" ? t("超级管理员", "Admin") : t("普通用户", "User")}
                        </span>
                      </td>

                      {/* Status + Quick Toggle */}
                      <td className="whitespace-nowrap px-3 py-3.5 align-middle">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={u.status === "active"}
                            disabled={isSelf || togglingId === u.id}
                            title={
                              isSelf
                                ? t("不可禁用当前登录账号", "Cannot disable your own account")
                                : u.status === "active"
                                  ? t("点击禁用用户", "Click to disable user")
                                  : t("点击启用用户", "Click to enable user")
                            }
                            onClick={() => void handleToggleStatus(u)}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/25 ${
                              isSelf ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                            } ${u.status === "active" ? "bg-emerald-500" : "bg-slate-200 dark:bg-slate-700"}`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                u.status === "active" ? "translate-x-4.5" : "translate-x-1"
                              }`}
                            />
                          </button>
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                              u.status === "active"
                                ? "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300"
                                : "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
                            }`}
                          >
                            {u.status === "active" ? t("正常", "Active") : t("已禁用", "Disabled")}
                          </span>
                        </div>
                      </td>

                      {/* Quota Usage + Quick Adjust */}
                      <td className="px-3 py-3.5 align-middle">
                        <div className="flex items-center gap-2.5">
                          <div className="w-32 space-y-1">
                            <div className="flex justify-between font-mono text-[11px] tabular-nums">
                              <span className="text-[#18181B] dark:text-[#F4F4F5]">{formatNumber(u.quotaUsed)}</span>
                              <span className="text-[#71717A]">
                                / {u.quotaLimit < 0 ? t("无限", "∞") : formatQuota(u.quotaLimit, lang)}
                              </span>
                            </div>
                            {u.quotaLimit >= 0 ? (
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
                                <div
                                  className={`h-full rounded-full ${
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
                          <button
                            type="button"
                            onClick={() => openQuotaModal(u)}
                            className="rounded-lg border border-slate-200/90 bg-[#F8F9FB] px-2 py-1 text-[11px] font-medium text-[#52525B] transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:border-blue-500/35 dark:hover:bg-blue-500/12 dark:hover:text-blue-300"
                          >
                            {t("调整额度", "Quota")}
                          </button>
                        </div>
                      </td>

                      {/* Keys & Total Requests */}
                      <td className="whitespace-nowrap px-3 py-3.5 align-middle font-mono text-xs tabular-nums">
                        <div className="flex items-center gap-1.5 text-[#18181B] dark:text-[#F4F4F5]">
                          <Key className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>{u.keyCount ?? 0}</span>
                          <span className="text-slate-300 dark:text-slate-600">|</span>
                          <Activity className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          <span>{formatNumber(u.totalRequests ?? 0)}</span>
                        </div>
                      </td>

                      {/* Last Login & Created */}
                      <td className="whitespace-nowrap px-3 py-3.5 align-middle text-xs">
                        <div className="text-[#18181B] dark:text-[#F4F4F5]">
                          {formatRelativeTime(u.lastLoginAt, lang)}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#71717A]">
                          {formatDateTime(u.createdAt, lang).slice(0, 10)}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="whitespace-nowrap px-4 py-3.5 text-right align-middle">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title={t("编辑用户", "Edit user")}
                            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => setDeletingUser(u)}
                            title={isSelf ? t("不可删除自己", "Cannot delete yourself") : t("删除用户", "Delete user")}
                            className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-rose-500/12 dark:hover:text-rose-400"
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

      {/* Create User Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("新建控制台用户", "Create User Account")}
        description={t(
          "创建后该用户即可登录控制台并自行签发 API 密钥。",
          "The new user can sign in and issue their own API keys.",
        )}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="submit"
              form="create-user-form"
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {creating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              {t("创建账号", "Create")}
            </button>
          </div>
        }
      >
        <form id="create-user-form" onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="cu-username"
                className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
              >
                {t("用户名", "Username")} <span className="text-rose-600 dark:text-rose-400">*</span>
              </label>
              <input
                id="cu-username"
                type="text"
                required
                value={cUsername}
                onChange={(e) => setCUsername(e.target.value)}
                placeholder="alice"
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
            </div>
            <div>
              <label
                htmlFor="cu-display"
                className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
              >
                {t("显示名称", "Display Name")}
              </label>
              <input
                id="cu-display"
                type="text"
                value={cDisplayName}
                onChange={(e) => setCDisplayName(e.target.value)}
                placeholder="Alice Chen"
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="cu-email" className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {t("邮箱（可选）", "Email (Optional)")}
              </label>
              <input
                id="cu-email"
                type="email"
                value={cEmail}
                onChange={(e) => setCEmail(e.target.value)}
                placeholder="alice@example.com"
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
            </div>
            <div>
              <label htmlFor="cu-pwd" className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {t("初始密码", "Initial Password")} <span className="text-rose-600 dark:text-rose-400">*</span>
              </label>
              <div className="relative">
                <input
                  id="cu-pwd"
                  type={cShowPwd ? "text" : "password"}
                  required
                  minLength={6}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200/90 bg-white py-2 pl-3 pr-9 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
                <button
                  type="button"
                  onClick={() => setCShowPwd((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                >
                  {cShowPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Role Selector */}
          <div>
            <div className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("账号角色", "Role")}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: "user" as const,
                    zh: "普通用户",
                    en: "Standard User",
                    descZh: "管理自己的密钥与日志",
                    descEn: "Manage own keys & logs",
                  },
                  {
                    id: "admin" as const,
                    zh: "超级管理员",
                    en: "Administrator",
                    descZh: "全站用户与网关配置权限",
                    descEn: "Full user & gateway settings",
                  },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setCRole(r.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    cRole === r.id
                      ? r.id === "admin"
                        ? "border-violet-500/60 bg-violet-50/70 text-[#18181B] dark:border-violet-400/50 dark:bg-violet-500/12 dark:text-[#F4F4F5]"
                        : "border-blue-500/60 bg-blue-50/70 text-[#18181B] dark:border-blue-400/50 dark:bg-blue-500/12 dark:text-[#F4F4F5]"
                      : "border-slate-200/80 bg-[#F8F9FB] hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#14171F] dark:hover:border-white/20"
                  }`}
                >
                  <div className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">{t(r.zh, r.en)}</div>
                  <div className="mt-0.5 text-[11px] text-[#71717A]">{t(r.descZh, r.descEn)}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Initial Quota */}
          <div>
            <label htmlFor="cu-quota" className="mb-1.5 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              {t("初始调用额度 (-1 为无限制)", "Initial Quota Limit (-1 = Unlimited)")}
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUOTA_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setCQuota(p.value)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    cQuota === p.value
                      ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                      : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                  }`}
                >
                  {t(p.zh, p.en)}
                </button>
              ))}
            </div>
            <input
              id="cu-quota"
              type="number"
              min={-1}
              value={cQuota}
              onChange={(e) => setCQuota(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            />
          </div>
        </form>
      </Modal>

      {/* Edit User Modal */}
      <Modal
        open={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={editingUser ? `${t("编辑用户", "Edit User")} · @${editingUser.username}` : t("编辑用户", "Edit User")}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="submit"
              form="edit-user-form"
              disabled={eSaving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {eSaving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {t("保存更新", "Save Changes")}
            </button>
          </div>
        }
      >
        {editingUser && (
          <form id="edit-user-form" onSubmit={handleSaveEdit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="eu-display"
                  className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                >
                  {t("显示名称", "Display Name")}
                </label>
                <input
                  id="eu-display"
                  type="text"
                  value={eDisplayName}
                  onChange={(e) => setEDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
              </div>
              <div>
                <label
                  htmlFor="eu-email"
                  className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                >
                  {t("邮箱", "Email")}
                </label>
                <input
                  id="eu-email"
                  type="email"
                  value={eEmail}
                  onChange={(e) => setEEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="eu-role"
                  className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                >
                  {t("角色", "Role")}
                </label>
                <select
                  id="eu-role"
                  disabled={editingUser.id === user?.id}
                  value={eRole}
                  onChange={(e) => setERole(e.target.value as UserRole)}
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-50 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5]"
                >
                  <option value="user">{t("普通用户", "User")}</option>
                  <option value="admin">{t("超级管理员", "Admin")}</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="eu-status"
                  className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                >
                  {t("状态", "Status")}
                </label>
                <select
                  id="eu-status"
                  disabled={editingUser.id === user?.id}
                  value={eStatus}
                  onChange={(e) => setEStatus(e.target.value as UserStatus)}
                  className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-50 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5]"
                >
                  <option value="active">{t("正常", "Active")}</option>
                  <option value="disabled">{t("已禁用", "Disabled")}</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="eu-quota" className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {t("总额度上限 (-1 = 无限制)", "Quota Limit (-1 = Unlimited)")}
              </label>
              <input
                id="eu-quota"
                type="number"
                min={-1}
                value={eQuotaLimit}
                onChange={(e) => setEQuotaLimit(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                <input
                  type="checkbox"
                  checked={eResetQuotaUsed}
                  onChange={(e) => setEResetQuotaUsed(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-blue-600 dark:accent-blue-400"
                />
                <span>
                  {t(
                    `同时将已用额度（当前 ${formatNumber(editingUser.quotaUsed)}）清零`,
                    `Reset used quota (currently ${formatNumber(editingUser.quotaUsed)}) to 0`,
                  )}
                </span>
              </label>
            </div>

            <div>
              <label htmlFor="eu-pwd" className="mb-1 block text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                {t("重置密码（留空则不修改）", "Reset Password (Leave blank to keep unchanged)")}
              </label>
              <input
                id="eu-pwd"
                type="password"
                minLength={6}
                value={eNewPassword}
                onChange={(e) => setENewPassword(e.target.value)}
                placeholder={t("输入新密码（至少 6 位）", "Enter new password (min 6 chars)")}
                className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
              />
            </div>
          </form>
        )}
      </Modal>

      {/* Quick Quota Adjustment Modal */}
      <Modal
        open={Boolean(quotaUser)}
        onClose={() => setQuotaUser(null)}
        title={
          quotaUser ? `${t("快捷调整额度", "Adjust Quota")} · @${quotaUser.username}` : t("调整额度", "Adjust Quota")
        }
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setQuotaUser(null)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="submit"
              form="quick-quota-form"
              disabled={qSaving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#22252D] px-4 py-2 text-sm font-medium text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.20)] transition hover:bg-[#161920] active:scale-[0.98] disabled:opacity-60 dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              {qSaving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              {t("立即生效", "Apply")}
            </button>
          </div>
        }
      >
        {quotaUser && (
          <form id="quick-quota-form" onSubmit={handleSaveQuota} className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2.5 text-xs dark:border-white/[0.08] dark:bg-[#14171F]">
              <span className="text-[#71717A]">{t("当前已用 / 上限", "Used / Limit")}</span>
              <span className="font-mono font-semibold text-[#18181B] tabular-nums dark:text-[#F4F4F5]">
                {formatNumber(quotaUser.quotaUsed)} /{" "}
                {quotaUser.quotaLimit < 0 ? t("无限制", "Unlimited") : formatNumber(quotaUser.quotaLimit)}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUOTA_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setQLimit(p.value)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    qLimit === p.value
                      ? "border-blue-500/60 bg-blue-50 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                      : "border-slate-200/80 bg-white text-[#52525B] hover:bg-[#F8F9FB] dark:border-white/[0.08] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
                  }`}
                >
                  {t(p.zh, p.en)}
                </button>
              ))}
              {qLimit >= 0 && (
                <button
                  type="button"
                  onClick={() => setQLimit((cur) => Math.max(0, cur) + 5000)}
                  className="rounded-lg border border-emerald-200/80 bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-100/80 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
                >
                  +5,000
                </button>
              )}
            </div>

            <input
              type="number"
              min={-1}
              value={qLimit}
              onChange={(e) => setQLimit(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200/90 bg-white px-3 py-2 font-mono text-sm text-[#18181B] outline-none transition focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/15 dark:border-white/[0.10] dark:bg-[#14171F] dark:text-[#F4F4F5] dark:focus:border-blue-400/60 dark:focus:ring-blue-500/20"
            />

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
              <input
                type="checkbox"
                checked={qResetUsed}
                onChange={(e) => setQResetUsed(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-blue-600 dark:accent-blue-400"
              />
              <RotateCcw className="h-3.5 w-3.5 text-[#71717A]" />
              <span>{t("重置已用计数为 0", "Reset used counter to 0")}</span>
            </label>
          </form>
        )}
      </Modal>

      {/* Delete User Confirm Modal */}
      <Modal
        open={Boolean(deletingUser)}
        onClose={() => setDeletingUser(null)}
        title={t("确认删除用户", "Delete User")}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingUser(null)}
              className="rounded-xl border border-slate-200/90 bg-white px-4 py-2 text-sm font-medium text-[#52525B] transition hover:bg-[#F8F9FB] dark:border-white/[0.09] dark:bg-[#222631] dark:text-[#A1A1AA] dark:hover:bg-[#2A2F3D]"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              disabled={deletingBusy}
              onClick={() => void handleDeleteUser()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-700 active:scale-[0.98] disabled:opacity-60"
            >
              {deletingBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {t("确认删除", "Delete")}
            </button>
          </div>
        }
      >
        {deletingUser && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-xl border border-rose-200/80 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                {t(
                  "删除用户将同时吊销其名下所有 API 密钥，该操作不可撤销。",
                  "Deleting this user will also revoke all of their API keys permanently.",
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#14171F]">
              <div className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">{deletingUser.displayName}</div>
              <div className="font-mono text-xs text-[#71717A]">@{deletingUser.username}</div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
