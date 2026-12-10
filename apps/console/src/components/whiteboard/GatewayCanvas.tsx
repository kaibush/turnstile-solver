import {
  Activity,
  ArrowUpRight,
  Cpu,
  Gauge,
  Globe,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react"
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { formatDuration, formatNumber } from "../../lib/api"
import { useI18n } from "../../lib/i18n"
import { useTheme } from "../../lib/theme"
import type { OverviewResponse } from "../../types/api"
import { Badge } from "../ui/Badge"

export interface GatewayCanvasProps {
  overview?: OverviewResponse | null
  mode?: "full" | "hero"
  onNavigate?: (route: string) => void
  requireApiKeyAuth?: boolean
  className?: string
}

type NodeId = "client" | "auth" | "quota" | "pool" | "solver"

interface Point {
  x: number
  y: number
}

interface NodePositionMap {
  client: Point
  auth: Point
  quota: Point
  pool: Point
  solver: Point
}

interface EdgeDef {
  id: string
  from: NodeId
  to: NodeId
  colorLight: string
  colorDark: string
  packetDur: string
  packetDelay: string
}

const NODE_WIDTH_FULL = 198
const NODE_HEIGHT_FULL = 114
const NODE_WIDTH_HERO = 184
const NODE_HEIGHT_HERO = 102

const DEFAULT_POSITIONS_FULL: NodePositionMap = {
  client: { x: 24, y: 118 },
  auth: { x: 262, y: 34 },
  quota: { x: 500, y: 146 },
  pool: { x: 738, y: 34 },
  solver: { x: 954, y: 136 },
}

const DEFAULT_POSITIONS_HERO: NodePositionMap = {
  client: { x: 16, y: 20 },
  auth: { x: 230, y: 14 },
  quota: { x: 444, y: 24 },
  pool: { x: 334, y: 166 },
  solver: { x: 96, y: 166 },
}

const STAGE_BOUNDS_FULL = { width: 1178, height: 296 }
const STAGE_BOUNDS_HERO = { width: 644, height: 292 }

function clonePositions(map: NodePositionMap): NodePositionMap {
  return {
    client: { ...map.client },
    auth: { ...map.auth },
    quota: { ...map.quota },
    pool: { ...map.pool },
    solver: { ...map.solver },
  }
}

function computeEdgeGeometry(
  sourcePos: Point,
  targetPos: Point,
  nodeWidth: number,
  nodeHeight: number,
): { path: string; start: Point; end: Point } {
  const sCx = sourcePos.x + nodeWidth / 2
  const sCy = sourcePos.y + nodeHeight / 2
  const tCx = targetPos.x + nodeWidth / 2
  const tCy = targetPos.y + nodeHeight / 2

  const dx = tCx - sCx
  const dy = tCy - sCy

  let start: Point
  let end: Point
  let c1: Point
  let c2: Point

  if (Math.abs(dx) >= Math.abs(dy) * 0.82) {
    if (dx >= 0) {
      start = { x: sourcePos.x + nodeWidth, y: sCy }
      end = { x: targetPos.x, y: tCy }
      const pull = Math.max(46, Math.min(130, Math.abs(end.x - start.x) * 0.52))
      c1 = { x: start.x + pull, y: start.y }
      c2 = { x: end.x - pull, y: end.y }
    } else {
      start = { x: sourcePos.x, y: sCy }
      end = { x: targetPos.x + nodeWidth, y: tCy }
      const pull = Math.max(46, Math.min(130, Math.abs(start.x - end.x) * 0.52))
      c1 = { x: start.x - pull, y: start.y }
      c2 = { x: end.x + pull, y: end.y }
    }
  } else {
    if (dy >= 0) {
      start = { x: sCx, y: sourcePos.y + nodeHeight }
      end = { x: tCx, y: targetPos.y }
      const pull = Math.max(44, Math.min(110, Math.abs(end.y - start.y) * 0.58))
      c1 = { x: start.x, y: start.y + pull }
      c2 = { x: end.x, y: end.y - pull }
    } else {
      start = { x: sCx, y: sourcePos.y }
      end = { x: tCx, y: targetPos.y + nodeHeight }
      const pull = Math.max(44, Math.min(110, Math.abs(start.y - end.y) * 0.58))
      c1 = { x: start.x, y: start.y - pull }
      c2 = { x: end.x, y: end.y + pull }
    }
  }

  const path = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`
  return { path, start, end }
}

export function GatewayCanvas({
  overview,
  mode = "full",
  onNavigate,
  requireApiKeyAuth,
  className = "",
}: GatewayCanvasProps) {
  const { t } = useI18n()
  const { theme } = useTheme()
  const isDark = theme === "dark"
  const isHero = mode === "hero"
  const nodeWidth = isHero ? NODE_WIDTH_HERO : NODE_WIDTH_FULL
  const nodeHeight = isHero ? NODE_HEIGHT_HERO : NODE_HEIGHT_FULL
  const stageBounds = isHero ? STAGE_BOUNDS_HERO : STAGE_BOUNDS_FULL
  const defaultMap = isHero ? DEFAULT_POSITIONS_HERO : DEFAULT_POSITIONS_FULL

  const containerRef = useRef<HTMLDivElement>(null)
  const [positions, setPositions] = useState<NodePositionMap>(() => clonePositions(defaultMap))
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [selectedNode, setSelectedNode] = useState<NodeId | null>(null)
  const [hoveredNode, setHoveredNode] = useState<NodeId | null>(null)
  const [draggingNode, setDraggingNode] = useState<NodeId | null>(null)
  const [isPanning, setIsPanning] = useState(false)

  const hasUserInteractedRef = useRef(false)
  const panStartRef = useRef<{ pointerX: number; pointerY: number; panX: number; panY: number } | null>(null)
  const nodeDragRef = useRef<{
    id: NodeId
    pointerX: number
    pointerY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)

  const fitView = useCallback(
    (resetNodes = false) => {
      if (resetNodes) {
        setPositions(clonePositions(defaultMap))
      }
      const el = containerRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const padX = isHero ? 24 : 36
      const padY = isHero ? 24 : 44
      const availW = Math.max(120, rect.width - padX * 2)
      const availH = Math.max(120, rect.height - padY * 2)
      const nextZoom = Math.max(0.52, Math.min(1.06, Math.min(availW / stageBounds.width, availH / stageBounds.height)))
      const scaledW = stageBounds.width * nextZoom
      const scaledH = stageBounds.height * nextZoom
      setZoom(Number(nextZoom.toFixed(3)))
      setPan({
        x: Math.round((rect.width - scaledW) / 2),
        y: Math.round((rect.height - scaledH) / 2) + (isHero ? 4 : 8),
      })
    },
    [defaultMap, isHero, stageBounds.height, stageBounds.width],
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    fitView(false)
    const observer = new ResizeObserver(() => {
      if (!hasUserInteractedRef.current) {
        fitView(false)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitView])

  const shieldEnabled = overview?.system.requireApiKeyAuth ?? requireApiKeyAuth ?? true
  const authDenied = overview?.summary.authDeniedRequests ?? 0
  const totalRequests = overview?.summary.totalRequests ?? 0
  const activeKeys = overview?.summary.activeKeys ?? (isHero ? 12 : 0)
  const totalKeys = overview?.summary.totalKeys ?? (isHero ? 14 : 0)
  const poolSize = overview?.system.browserPoolSize ?? (isHero ? 6 : 0)
  const poolAvailable = overview?.system.browserPoolAvailable ?? (isHero ? 5 : 0)
  const poolBusy = overview?.system.browserPoolBusy ?? (isHero ? 1 : 0)
  const poolReady = overview?.system.browserPoolReady ?? true
  const activeTasks = overview?.system.activeSolverTasks ?? (isHero ? 2 : 0)
  const successRate = overview?.summary.successRate ?? (isHero ? 99.4 : 100)
  const avgDurationMs = overview?.summary.avgDurationMs ?? (isHero ? 1420 : 0)

  const edges = useMemo<EdgeDef[]>(
    () => [
      {
        id: "client-auth",
        from: "client",
        to: "auth",
        colorLight: "#3B82F6",
        colorDark: "#60A5FA",
        packetDur: "2.4s",
        packetDelay: "0s",
      },
      {
        id: "auth-quota",
        from: "auth",
        to: "quota",
        colorLight: shieldEnabled ? "#10B981" : "#F59E0B",
        colorDark: shieldEnabled ? "#34D399" : "#FBBF24",
        packetDur: "2.6s",
        packetDelay: "0.45s",
      },
      {
        id: "quota-pool",
        from: "quota",
        to: "pool",
        colorLight: "#F59E0B",
        colorDark: "#FBBF24",
        packetDur: "2.5s",
        packetDelay: "0.9s",
      },
      {
        id: "pool-solver",
        from: "pool",
        to: "solver",
        colorLight: "#8B5CF6",
        colorDark: "#A78BFA",
        packetDur: "2.3s",
        packetDelay: "1.35s",
      },
    ],
    [shieldEnabled],
  )

  const nodeMeta = useMemo(() => {
    const ShieldIcon = shieldEnabled ? ShieldCheck : ShieldAlert
    return {
      client: {
        id: "client" as NodeId,
        code: "01 CLIENT",
        codeBadge: "bg-[#EFF6FF] text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-300",
        title: t("客户端 / SDK", "Client / SDK"),
        subtitle: "Bearer · X-API-Key · clientKey",
        icon: Globe,
        iconBox: "bg-[#EFF6FF] text-[#2563EB] dark:bg-blue-500/15 dark:text-blue-400",
        led: "bg-blue-500",
        pulse: true,
        highlightDefault: false,
        selectedRing: "border-blue-500 ring-3 ring-blue-500/15 dark:border-blue-400 dark:ring-blue-400/20",
        badgeText: isHero ? t("多协议兼容", "Multi-Protocol") : `${formatNumber(totalRequests)} ${t("次请求", "reqs")}`,
        badgeVariant: "sky" as const,
        description: t(
          "兼容 Capsolver、Turnstile 与自定义爬虫 SDK，自动提取并透传认证凭证。",
          "Compatible with Capsolver, Turnstile, and custom SDKs with automatic credential extraction.",
        ),
        metrics: [
          { label: t("统计窗口调用", "Window Calls"), value: formatNumber(totalRequests) },
          { label: t("支持认证头", "Auth Headers"), value: "3 Modes" },
          { label: t("协议入口", "Protocols"), value: "REST / Capsolver" },
        ],
        actionLabel: t("查看接入文档", "Integration Docs"),
        actionRoute: "docs",
      },
      auth: {
        id: "auth" as NodeId,
        code: "02 AUTH SHIELD",
        codeBadge: shieldEnabled
          ? "bg-[#ECFDF5] text-[#059669] dark:bg-emerald-500/15 dark:text-emerald-300"
          : "bg-[#FFFBEB] text-[#D97706] dark:bg-amber-500/15 dark:text-amber-300",
        title: t("API Key 鉴权盾", "API Key Shield"),
        subtitle: shieldEnabled
          ? t("严格凭证拦截已启用", "Strict Auth Guard Active")
          : t("当前为开放模式", "Open Access Mode"),
        icon: ShieldIcon,
        iconBox: shieldEnabled
          ? "bg-[#ECFDF5] text-[#059669] dark:bg-emerald-500/15 dark:text-emerald-400"
          : "bg-[#FFFBEB] text-[#D97706] dark:bg-amber-500/15 dark:text-amber-400",
        led: shieldEnabled ? "bg-emerald-500" : "bg-amber-500",
        pulse: shieldEnabled,
        highlightDefault: shieldEnabled,
        selectedRing: shieldEnabled
          ? "border-emerald-500 ring-3 ring-emerald-500/15 dark:border-emerald-400 dark:ring-emerald-400/20"
          : "border-amber-500 ring-3 ring-amber-500/15 dark:border-amber-400 dark:ring-amber-400/20",
        badgeText: shieldEnabled ? `${t("已拦截", "Blocked")} ${formatNumber(authDenied)}` : t("鉴权关闭", "Guard OFF"),
        badgeVariant: shieldEnabled ? ("emerald" as const) : ("amber" as const),
        description: shieldEnabled
          ? t(
              "实时校验 API Key 有效性、状态、作用域与 IP 白名单，自动阻断未授权流量。",
              "Validates API key signature, status, scopes, and IP allowlists to block unauthorized calls.",
            )
          : t(
              "警告：API Key 强制鉴权当前未开启，建议前往系统设置开启防护。",
              "Warning: Mandatory API Key auth is currently disabled. Enable it in System Settings.",
            ),
        metrics: [
          { label: t("防护状态", "Shield Status"), value: shieldEnabled ? "ON" : "OFF" },
          { label: t("拦截未授权", "Auth Denied"), value: formatNumber(authDenied) },
          { label: t("白名单校验", "IP Allowlist"), value: t("已就绪", "Ready") },
        ],
        actionLabel: t("查看拦截日志", "Inspect Auth Logs"),
        actionRoute: "logs",
      },
      quota: {
        id: "quota" as NodeId,
        code: "03 QUOTA",
        codeBadge: "bg-[#FFFBEB] text-[#D97706] dark:bg-amber-500/15 dark:text-amber-300",
        title: t("配额与限流器", "Quota & RPM Guard"),
        subtitle: t("多租户额度 · 令牌桶限速", "Per-Key Quota · RPM Limiter"),
        icon: Gauge,
        iconBox: "bg-[#FFFBEB] text-[#D97706] dark:bg-amber-500/15 dark:text-amber-400",
        led: "bg-amber-500",
        pulse: activeKeys > 0,
        highlightDefault: false,
        selectedRing: "border-amber-500 ring-3 ring-amber-500/15 dark:border-amber-400 dark:ring-amber-400/20",
        badgeText: `${formatNumber(activeKeys)} / ${formatNumber(totalKeys)} ${t("活跃密钥", "Keys")}`,
        badgeVariant: "amber" as const,
        description: t(
          "按用户与密钥维度精确追踪调用配额、到期时间与每分钟并发速率上限（RPM）。",
          "Enforces per-user and per-key call quotas, expiration dates, and sliding-window RPM rate limits.",
        ),
        metrics: [
          {
            label: t("活跃 API 密钥", "Active Keys"),
            value: `${formatNumber(activeKeys)} / ${formatNumber(totalKeys)}`,
          },
          { label: t("限流策略", "Rate Strategy"), value: "Sliding RPM" },
          {
            label: t("已用配额", "Quota Used"),
            value: overview ? formatNumber(overview.summary.quotaUsed) : "1,284",
          },
        ],
        actionLabel: t("管理 API 密钥", "Manage API Keys"),
        actionRoute: "keys",
      },
      pool: {
        id: "pool" as NodeId,
        code: "04 POOL",
        codeBadge: "bg-[#F5F3FF] text-[#7C3AED] dark:bg-violet-500/15 dark:text-violet-300",
        title: t("Camoufox 浏览器池", "Camoufox Pool"),
        subtitle: poolReady ? t("指纹隔离热池在线", "Anti-Detect Warm Pool") : t("浏览器池预热中", "Warming Instances"),
        icon: Cpu,
        iconBox: "bg-[#F5F3FF] text-[#7C3AED] dark:bg-violet-500/15 dark:text-violet-400",
        led: poolReady ? "bg-violet-500" : "bg-amber-500",
        pulse: poolReady,
        highlightDefault: false,
        selectedRing: "border-violet-500 ring-3 ring-violet-500/15 dark:border-violet-400 dark:ring-violet-400/20",
        badgeText: `${poolAvailable}/${poolSize} ${t("空闲", "Idle")}${poolBusy > 0 ? ` · ${poolBusy} ${t("繁忙", "Busy")}` : ""}`,
        badgeVariant: poolReady ? ("indigo" as const) : ("amber" as const),
        description: t(
          "基于 Camoufox 的高隐蔽浏览器实例池，支持并发复用、自动健康回收与上下文隔离。",
          "Stealth Camoufox browser instance pool with concurrent reuse, health recovery, and isolated contexts.",
        ),
        metrics: [
          { label: t("可用 / 总实例", "Avail / Total"), value: `${poolAvailable} / ${poolSize}` },
          { label: t("运行中实例", "Busy Instances"), value: String(poolBusy) },
          { label: t("活跃任务", "Active Tasks"), value: String(activeTasks) },
        ],
        actionLabel: t("前往解码实验室", "Open Playground"),
        actionRoute: "playground",
      },
      solver: {
        id: "solver" as NodeId,
        code: "05 SOLVER",
        codeBadge: "bg-[#F0F9FF] text-[#0284C7] dark:bg-sky-500/15 dark:text-sky-300",
        title: t("Turnstile & CF 解码", "Turnstile & CF Solver"),
        subtitle: t("自动化质询穿透引擎", "Automated Challenge Engine"),
        icon: Sparkles,
        iconBox: "bg-[#F0F9FF] text-[#0284C7] dark:bg-sky-500/15 dark:text-sky-400",
        led: successRate >= 90 ? "bg-emerald-500" : successRate >= 70 ? "bg-amber-500" : "bg-rose-500",
        pulse: true,
        highlightDefault: false,
        selectedRing: "border-sky-500 ring-3 ring-sky-500/15 dark:border-sky-400 dark:ring-sky-400/20",
        badgeText: `${successRate.toFixed(1)}% · ${formatDuration(avgDurationMs)}`,
        badgeVariant:
          successRate >= 90 ? ("emerald" as const) : successRate >= 70 ? ("amber" as const) : ("rose" as const),
        description: t(
          "智能识别 Cloudflare Turnstile、JS Challenge 与目标站点抓取任务，输出高置信度 Token 与 Cookies。",
          "Solves Cloudflare Turnstile, JS challenges, and protected scrapes with high-confidence tokens and cookies.",
        ),
        metrics: [
          { label: t("解码成功率", "Success Rate"), value: `${successRate.toFixed(1)}%` },
          { label: t("平均耗时", "Avg Latency"), value: formatDuration(avgDurationMs) },
          { label: t("并发活跃", "In-Flight"), value: String(activeTasks) },
        ],
        actionLabel: t("前往解码实验室", "Test in Playground"),
        actionRoute: "playground",
      },
    }
  }, [
    activeKeys,
    activeTasks,
    avgDurationMs,
    authDenied,
    isHero,
    overview,
    poolAvailable,
    poolBusy,
    poolReady,
    poolSize,
    shieldEnabled,
    successRate,
    t,
    totalKeys,
    totalRequests,
  ])

  const handleCanvasPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement
      if (target.closest("[data-canvas-ui='true']") || target.closest("[data-canvas-node='true']")) {
        return
      }
      hasUserInteractedRef.current = true
      setIsPanning(true)
      setSelectedNode(null)
      panStartRef.current = {
        pointerX: event.clientX,
        pointerY: event.clientY,
        panX: pan.x,
        panY: pan.y,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [pan.x, pan.y],
  )

  const handleCanvasPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current) return
    const dx = event.clientX - panStartRef.current.pointerX
    const dy = event.clientY - panStartRef.current.pointerY
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    })
  }, [])

  const handleCanvasPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panStartRef.current) return
    panStartRef.current = null
    setIsPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  const handleNodePointerDown = useCallback(
    (id: NodeId, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.stopPropagation()
      hasUserInteractedRef.current = true
      setDraggingNode(id)
      nodeDragRef.current = {
        id,
        pointerX: event.clientX,
        pointerY: event.clientY,
        originX: positions[id].x,
        originY: positions[id].y,
        moved: false,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [positions],
  )

  const handleNodePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = nodeDragRef.current
      if (!drag) return
      const dxScreen = event.clientX - drag.pointerX
      const dyScreen = event.clientY - drag.pointerY
      if (!drag.moved && Math.hypot(dxScreen, dyScreen) > 4) {
        drag.moved = true
      }
      if (!drag.moved) return
      const nextX = drag.originX + dxScreen / zoom
      const nextY = drag.originY + dyScreen / zoom
      setPositions((prev) => ({
        ...prev,
        [drag.id]: { x: nextX, y: nextY },
      }))
    },
    [zoom],
  )

  const handleNodePointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = nodeDragRef.current
    if (!drag) return
    const wasClick = !drag.moved
    const clickedId = drag.id
    nodeDragRef.current = null
    setDraggingNode(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (wasClick) {
      setSelectedNode((prev) => (prev === clickedId ? null : clickedId))
    }
  }, [])

  const applyZoom = useCallback((delta: number) => {
    hasUserInteractedRef.current = true
    setZoom((prevZoom) => {
      const nextZoom = Number(Math.max(0.5, Math.min(1.6, prevZoom + delta)).toFixed(2))
      const el = containerRef.current
      if (el) {
        const rect = el.getBoundingClientRect()
        const cx = rect.width / 2
        const cy = rect.height / 2
        const ratio = nextZoom / prevZoom
        setPan((prevPan) => ({
          x: cx - (cx - prevPan.x) * ratio,
          y: cy - (cy - prevPan.y) * ratio,
        }))
      }
      return nextZoom
    })
  }, [])

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      applyZoom(event.deltaY < 0 ? 0.1 : -0.1)
    },
    [applyZoom],
  )

  const handleReset = useCallback(() => {
    hasUserInteractedRef.current = false
    setSelectedNode(null)
    fitView(true)
  }, [fitView])

  const activeFocusNode = selectedNode ?? hoveredNode
  const inspected = selectedNode ? nodeMeta[selectedNode] : null
  const orderedNodes: NodeId[] = ["client", "auth", "quota", "pool", "solver"]

  return (
    <div
      ref={containerRef}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerUp}
      onWheel={handleWheel}
      className={`bg-whiteboard-grid relative select-none overflow-hidden rounded-[15px] border border-slate-200/80 bg-[#FAFBFD] dark:border-white/[0.08] dark:bg-[#14171F] ${
        isPanning ? "cursor-grabbing" : "cursor-grab"
      } ${isHero ? "h-[336px] w-full" : "h-full min-h-[376px] w-full"} ${className}`}
    >
      {/* Top-Left Live Status Pill */}
      <div
        data-canvas-ui="true"
        className="studio-glass pointer-events-auto absolute top-3 left-3 z-20 flex items-center gap-2.5 rounded-full px-3 py-1.5 text-xs"
      >
        <span className="relative flex h-2 w-2">
          <span className="animate-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-500/50" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
        </span>
        <span className="font-semibold tracking-[-0.01em] text-[#18181B] dark:text-[#F4F4F5]">
          {isHero ? t("实时网关管道", "Live Gateway Pipeline") : t("可交互拓扑画布", "Interactive Topology")}
        </span>
        <span className="hidden h-3 w-px bg-slate-200 sm:inline-block dark:bg-white/[0.12]" />
        <span className="hidden text-[11px] text-[#71717A] sm:inline dark:text-[#A1A1AA]">
          {t("拖拽节点 · 点击检查", "Drag nodes · Click to inspect")}
        </span>
      </div>

      {/* Floating Glass Zoom & Reset Toolbar */}
      <div
        data-canvas-ui="true"
        className={`studio-glass pointer-events-auto absolute z-20 flex items-center gap-0.5 rounded-xl p-1 ${
          isHero ? "bottom-3 left-3" : "top-3 right-3"
        }`}
      >
        <button
          type="button"
          onClick={() => applyZoom(-0.15)}
          title={t("缩小", "Zoom Out")}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#52525B] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => fitView(false)}
          title={t("适应画布", "Fit View")}
          className="tabular-nums flex h-7 min-w-[46px] items-center justify-center rounded-lg px-1.5 font-mono text-[11px] font-semibold text-[#18181B] transition-colors hover:bg-slate-100 dark:text-[#F4F4F5] dark:hover:bg-white/[0.08]"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => applyZoom(0.15)}
          title={t("放大", "Zoom In")}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#52525B] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-white/[0.12]" />
        <button
          type="button"
          onClick={handleReset}
          title={t("重置布局", "Reset Canvas")}
          className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[#52525B] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:text-[#A1A1AA] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
        >
          <RotateCcw className="h-3 w-3" />
          <span className="hidden sm:inline">{t("重置", "Reset")}</span>
        </button>
      </div>

      {/* Interactive Pan/Zoom Stage */}
      <div
        className="absolute inset-0 origin-top-left will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
        }}
      >
        {/* SVG Semantic Colored Bezier Wires & Glowing Animated Data Packets */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
          width="1"
          height="1"
        >
          {edges.map((edge) => {
            const geom = computeEdgeGeometry(positions[edge.from], positions[edge.to], nodeWidth, nodeHeight)
            const isHighlighted =
              activeFocusNode !== null && (edge.from === activeFocusNode || edge.to === activeFocusNode)
            const isDimmed = activeFocusNode !== null && !isHighlighted
            const strokeColor = isDark ? edge.colorDark : edge.colorLight

            return (
              <g key={edge.id} style={{ opacity: isDimmed ? 0.25 : 1, transition: "opacity 200ms ease" }}>
                {/* Soft Semantic Base Track */}
                <path
                  d={geom.path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isHighlighted ? 2.2 : 1.5}
                  strokeOpacity={isHighlighted ? 0.32 : 0.16}
                  strokeLinecap="round"
                />
                {/* Flowing Dashed Bezier Wire */}
                <path
                  d={geom.path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isHighlighted ? 2.1 : 1.75}
                  strokeOpacity={isHighlighted ? 0.95 : 0.72}
                  strokeDasharray="5 5"
                  strokeLinecap="round"
                  className="animate-flow-dash"
                />
                {/* Crisp Semantic Anchor Ports */}
                <circle
                  cx={geom.start.x}
                  cy={geom.start.y}
                  r={3}
                  fill={strokeColor}
                  fillOpacity={isHighlighted ? 1 : 0.8}
                />
                <circle
                  cx={geom.end.x}
                  cy={geom.end.y}
                  r={3}
                  fill={strokeColor}
                  fillOpacity={isHighlighted ? 1 : 0.8}
                />
                {/* Animated Glowing Packet Aura */}
                <circle r={isHighlighted ? 6.5 : 5} fill={strokeColor} fillOpacity={0.22}>
                  <animateMotion
                    dur={edge.packetDur}
                    begin={edge.packetDelay}
                    repeatCount="indefinite"
                    path={geom.path}
                  />
                </circle>
                {/* Animated Packet Core */}
                <circle r={isHighlighted ? 3.4 : 2.8} fill={strokeColor}>
                  <animateMotion
                    dur={edge.packetDur}
                    begin={edge.packetDelay}
                    repeatCount="indefinite"
                    path={geom.path}
                  />
                </circle>
              </g>
            )
          })}
        </svg>

        {/* Draggable Semantic Pipeline Nodes */}
        {orderedNodes.map((id) => {
          const item = nodeMeta[id]
          const Icon = item.icon
          const pos = positions[id]
          const isSelected = selectedNode === id
          const isDragging = draggingNode === id

          return (
            <div
              key={id}
              data-canvas-node="true"
              onPointerDown={(e) => handleNodePointerDown(id, e)}
              onPointerMove={handleNodePointerMove}
              onPointerUp={handleNodePointerUp}
              onPointerCancel={handleNodePointerUp}
              onMouseEnter={() => setHoveredNode(id)}
              onMouseLeave={() => setHoveredNode((prev) => (prev === id ? null : prev))}
              style={{
                width: nodeWidth,
                minHeight: nodeHeight,
                transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${isDragging ? 1.02 : 1})`,
                zIndex: isDragging ? 30 : isSelected ? 20 : 10,
              }}
              className={`group absolute top-0 left-0 overflow-hidden rounded-[14px] border bg-white p-3.5 transition-[box-shadow,border-color,background-color] duration-200 dark:bg-[#1A1D25] ${
                isDragging
                  ? "cursor-grabbing border-blue-500 shadow-[0_18px_36px_-12px_rgba(15,23,42,0.22)] dark:border-blue-400 dark:shadow-[0_20px_40px_-12px_rgba(0,0,0,0.6)]"
                  : isSelected
                    ? `cursor-grab shadow-[0_8px_22px_-8px_rgba(15,23,42,0.14)] ${item.selectedRing}`
                    : item.highlightDefault
                      ? "cursor-grab border-emerald-500/75 shadow-[0_0_0_3px_rgba(16,185,129,0.12),0_6px_18px_rgba(15,23,42,0.06)] hover:border-emerald-500 dark:border-emerald-400/60 dark:shadow-[0_0_0_3px_rgba(16,185,129,0.14),0_6px_18px_rgba(0,0,0,0.35)]"
                      : "cursor-grab border-slate-200/90 shadow-[0_3px_12px_rgba(15,23,42,0.05)] hover:border-slate-300 hover:shadow-[0_10px_24px_-10px_rgba(15,23,42,0.12)] dark:border-white/[0.09] dark:shadow-[0_4px_16px_-6px_rgba(0,0,0,0.45)] dark:hover:border-white/25"
              }`}
            >
              {/* Semantic Code Badge & Live Dot */}
              <div className="mb-2 flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-[0.04em] ${item.codeBadge}`}
                >
                  {item.code}
                </span>
                <span className="relative flex h-2 w-2 shrink-0">
                  {item.pulse && (
                    <span
                      className={`animate-pulse-ring absolute inline-flex h-full w-full rounded-full ${item.led}`}
                    />
                  )}
                  <span className={`relative inline-flex h-2 w-2 rounded-full ${item.led}`} />
                </span>
              </div>

              <div className="flex min-w-0 items-center gap-2.5">
                <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${item.iconBox}`}>
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold tracking-[-0.015em] text-[#18181B] dark:text-[#F4F4F5]">
                    {item.title}
                  </div>
                  <div className="truncate text-[10.5px] text-[#71717A] dark:text-[#A1A1AA]">{item.subtitle}</div>
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-1.5">
                <Badge variant={item.badgeVariant} className="!px-2 !py-0.5 !text-[10px] tabular-nums">
                  {item.badgeText}
                </Badge>
                <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-blue-600 opacity-0 transition-opacity group-hover:opacity-100 dark:text-blue-400">
                  {t("详情", "Inspect")}
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {/* Floating Glass Inspector (Bottom-Right) */}
      {inspected && (
        <div
          data-canvas-ui="true"
          className="studio-glass animate-modal-spring pointer-events-auto absolute right-3 bottom-3 z-30 w-[296px] max-w-[calc(100%-24px)] rounded-2xl p-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${inspected.iconBox}`}>
                <inspected.icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <span
                  className={`inline-flex rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-[0.04em] ${inspected.codeBadge}`}
                >
                  {inspected.code}
                </span>
                <div className="mt-0.5 truncate text-sm font-semibold tracking-[-0.015em] text-[#18181B] dark:text-[#F4F4F5]">
                  {inspected.title}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedNode(null)}
              className="rounded-lg p-1 text-[#71717A] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
              aria-label="Close inspector"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">{inspected.description}</p>

          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {inspected.metrics.map((metric) => (
              <div
                key={metric.label}
                className="rounded-xl border border-slate-200/80 bg-[#F8F9FB] px-2 py-1.5 dark:border-white/[0.08] dark:bg-[#222631]"
              >
                <div className="truncate text-[10px] text-[#71717A] dark:text-[#A1A1AA]">{metric.label}</div>
                <div className="tabular-nums mt-0.5 truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {metric.value}
                </div>
              </div>
            ))}
          </div>

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate(inspected.actionRoute)}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#22252D] px-3 py-2 text-xs font-semibold text-white shadow-[0_4px_12px_-2px_rgba(15,23,42,0.22)] transition-all hover:bg-[#161920] active:scale-[0.98] dark:bg-[#F4F4F5] dark:text-[#18181B] dark:hover:bg-white"
            >
              <span>{inspected.actionLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Subtle Bottom-Left Telemetry Hint (Full Mode Only) */}
      {!isHero && !inspected && (
        <div
          data-canvas-ui="true"
          className="pointer-events-none absolute bottom-3 left-3 z-10 hidden items-center gap-3 rounded-full border border-slate-200/80 bg-white/90 px-3 py-1 text-[11px] text-[#52525B] backdrop-blur-md sm:flex dark:border-white/[0.08] dark:bg-[#1A1D25]/90 dark:text-[#A1A1AA]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Activity className="h-3 w-3 text-blue-600 dark:text-blue-400" />
            {t("点击任意节点展开实时遥测", "Click any node for live telemetry")}
          </span>
          <span className="h-3 w-px bg-slate-200 dark:bg-white/[0.12]" />
          <span className="inline-flex items-center gap-1">
            <Maximize2 className="h-3 w-3 text-[#71717A]" />
            {t("Ctrl + 滚轮缩放", "Ctrl + Scroll to zoom")}
          </span>
        </div>
      )}
    </div>
  )
}
