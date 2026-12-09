import { BarChart3 } from "lucide-react"
import type { MouseEvent as ReactMouseEvent } from "react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { formatDuration, formatNumber } from "../../lib/api"
import { useI18n } from "../../lib/i18n"
import { useTheme } from "../../lib/theme"
import type { OverviewResponse } from "../../types/api"

export type TimelinePoint = OverviewResponse["timeline"][number]

export interface TrafficChartProps {
  data: TimelinePoint[]
  loading?: boolean
  height?: number
  className?: string
}

interface CoordPoint {
  x: number
  y: number
}

function buildSmoothPath(points: CoordPoint[]): string {
  if (points.length === 0) return ""
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  }
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`
  }

  const n = points.length
  const dxs: number[] = []
  const dys: number[] = []
  const ms: number[] = []

  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1].x - points[i].x
    const dy = points[i + 1].y - points[i].y
    dxs.push(dx)
    dys.push(dy)
    ms.push(dx === 0 ? 0 : dy / dx)
  }

  const c1s: number[] = [ms[0]]
  for (let i = 0; i < dxs.length - 1; i++) {
    const m = ms[i]
    const mNext = ms[i + 1]
    if (m * mNext <= 0) {
      c1s.push(0)
    } else {
      const dx = dxs[i]
      const dxNext = dxs[i + 1]
      const common = dx + dxNext
      c1s.push((3 * common) / ((common + dxNext) / m + (common + dx) / mNext))
    }
  }
  c1s.push(ms[ms.length - 1])

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const dx = dxs[i] / 3
    const cp1x = p0.x + dx
    const cp1y = p0.y + c1s[i] * dx
    const cp2x = p1.x - dx
    const cp2y = p1.y - c1s[i + 1] * dx
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  return d
}

function buildAreaPath(linePath: string, points: CoordPoint[], baselineY: number): string {
  if (!linePath || points.length === 0) return ""
  const first = points[0]
  const last = points[points.length - 1]
  return `${linePath} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
}

function niceMax(rawMax: number): number {
  if (rawMax <= 4) return 4
  const magnitude = 10 ** Math.floor(Math.log10(rawMax))
  const normalized = rawMax / magnitude
  let ceiling: number
  if (normalized <= 1.2) ceiling = 1.2
  else if (normalized <= 1.5) ceiling = 1.5
  else if (normalized <= 2) ceiling = 2
  else if (normalized <= 3) ceiling = 3
  else if (normalized <= 4) ceiling = 4
  else if (normalized <= 5) ceiling = 5
  else if (normalized <= 8) ceiling = 8
  else ceiling = 10
  return Math.ceil(ceiling * magnitude)
}

export function TrafficChart({ data, loading = false, height = 256, className = "" }: TrafficChartProps) {
  const { t } = useI18n()
  const { theme } = useTheme()
  const isDark = theme === "dark"
  const uid = useId().replace(/:/g, "")
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [visibleSeries, setVisibleSeries] = useState({
    total: true,
    success: true,
    failed: true,
  })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0) setWidth(Math.floor(rect.width))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const padding = { top: 18, right: 16, bottom: 30, left: 42 }
  const plotW = Math.max(80, width - padding.left - padding.right)
  const plotH = Math.max(80, height - padding.top - padding.bottom)
  const baselineY = padding.top + plotH

  const chart = useMemo(() => {
    if (data.length === 0) return null

    const maxVal = data.reduce((acc, pt) => {
      const failedTotal = pt.error + pt.authDenied
      return Math.max(acc, pt.total, pt.success, failedTotal)
    }, 0)
    const yMax = niceMax(maxVal)

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      value: Math.round(yMax * ratio),
      y: baselineY - plotH * ratio,
    }))

    const xAt = (idx: number) => {
      if (data.length === 1) return padding.left + plotW / 2
      return padding.left + (idx / (data.length - 1)) * plotW
    }

    const yAt = (val: number) => baselineY - (Math.max(0, val) / yMax) * plotH

    const totalPts: CoordPoint[] = data.map((pt, idx) => ({ x: xAt(idx), y: yAt(pt.total) }))
    const successPts: CoordPoint[] = data.map((pt, idx) => ({ x: xAt(idx), y: yAt(pt.success) }))
    const failedPts: CoordPoint[] = data.map((pt, idx) => ({ x: xAt(idx), y: yAt(pt.error + pt.authDenied) }))

    const totalLine = buildSmoothPath(totalPts)
    const successLine = buildSmoothPath(successPts)
    const failedLine = buildSmoothPath(failedPts)

    const maxLabels = Math.max(2, Math.floor(plotW / 86))
    const step = Math.max(1, Math.ceil((data.length - 1) / Math.max(1, maxLabels - 1)))
    const xTicks: Array<{ idx: number; x: number; label: string }> = []
    for (let i = 0; i < data.length; i += step) {
      xTicks.push({ idx: i, x: xAt(i), label: data[i].label })
    }
    if (data.length > 1 && xTicks[xTicks.length - 1]?.idx !== data.length - 1) {
      const lastIdx = data.length - 1
      const lastX = xAt(lastIdx)
      if (lastX - xTicks[xTicks.length - 1].x >= 52) {
        xTicks.push({ idx: lastIdx, x: lastX, label: data[lastIdx].label })
      }
    }

    return {
      yTicks,
      xTicks,
      totalPts,
      successPts,
      failedPts,
      totalLine,
      totalArea: buildAreaPath(totalLine, totalPts, baselineY),
      successLine,
      successArea: buildAreaPath(successLine, successPts, baselineY),
      failedLine,
      failedArea: buildAreaPath(failedLine, failedPts, baselineY),
    }
  }, [baselineY, data, padding.left, plotH, plotW])

  const handleMouseMove = useCallback(
    (event: ReactMouseEvent<SVGSVGElement>) => {
      if (data.length === 0) return
      const rect = event.currentTarget.getBoundingClientRect()
      const relX = event.clientX - rect.left - padding.left
      if (relX < -12 || relX > plotW + 12) {
        setHoverIndex(null)
        return
      }
      if (data.length === 1) {
        setHoverIndex(0)
        return
      }
      const ratio = Math.max(0, Math.min(1, relX / plotW))
      const idx = Math.round(ratio * (data.length - 1))
      setHoverIndex(idx)
    },
    [data.length, padding.left, plotW],
  )

  const toggleSeries = useCallback((key: keyof typeof visibleSeries) => {
    setVisibleSeries((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      if (!next.total && !next.success && !next.failed) return prev
      return next
    })
  }, [])

  const activePoint = hoverIndex !== null ? data[hoverIndex] : null
  const activeX = hoverIndex !== null && chart ? chart.totalPts[hoverIndex]?.x : null
  const tooltipOnLeft = activeX !== null && activeX > width * 0.62

  const totalStroke = isDark ? "#F3F2EE" : "#17181A"
  const successStroke = isDark ? "#A8A7A1" : "#73726D"
  const failedStroke = isDark ? "#F08A8A" : "#B83B3B"
  const pointHaloStroke = isDark ? "#1D1F23" : "#FFFFFF"

  return (
    <div className={`flex flex-col ${className}`}>
      {/* Editorial Print Legend Pills */}
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => toggleSeries("total")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
            visibleSeries.total
              ? "border-[#17181A]/20 bg-[#17181A]/[0.05] text-[#17181A] dark:border-white/20 dark:bg-white/[0.08] dark:text-[#F3F2EE]"
              : "border-[#17181A]/[0.08] bg-transparent text-[#9A9993] line-through dark:border-white/[0.08] dark:text-[#5C5B56]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#17181A] dark:bg-[#F3F2EE]" />
          {t("总请求", "Total")}
        </button>

        <button
          type="button"
          onClick={() => toggleSeries("success")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
            visibleSeries.success
              ? "border-[#17181A]/[0.12] bg-[#F7F7F5] text-[#52524E] dark:border-white/[0.12] dark:bg-[#25272C] dark:text-[#A8A7A1]"
              : "border-[#17181A]/[0.08] bg-transparent text-[#9A9993] line-through dark:border-white/[0.08] dark:text-[#5C5B56]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#73726D] dark:bg-[#A8A7A1]" />
          {t("解码成功", "Success")}
        </button>

        <button
          type="button"
          onClick={() => toggleSeries("failed")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all ${
            visibleSeries.failed
              ? "border-[#F2D0D0] bg-[#FDF2F2] text-[#B83B3B] dark:border-[#5A2D30] dark:bg-[#2F1D1E] dark:text-[#F09292]"
              : "border-[#17181A]/[0.08] bg-transparent text-[#9A9993] line-through dark:border-white/[0.08] dark:text-[#5C5B56]"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#B83B3B] dark:bg-[#F08A8A]" />
          {t("失败 / 拦截", "Failed / Blocked")}
        </button>
      </div>

      {/* Responsive SVG Canvas */}
      <div ref={containerRef} className="relative w-full" style={{ height }}>
        {loading ? (
          <div className="flex h-full w-full flex-col justify-between rounded-xl border border-dashed border-[#17181A]/[0.1] bg-[#F7F7F5]/60 p-4 dark:border-white/[0.1] dark:bg-[#191B1F]/70">
            <div className="h-3 w-24 animate-pulse rounded bg-[#17181A]/[0.08] dark:bg-white/[0.08]" />
            <div className="flex h-32 items-end gap-3">
              {[42, 68, 52, 85, 60, 74, 90, 56, 64, 78].map((h, i) => (
                <div
                  key={i}
                  className="flex-1 animate-pulse rounded-t-md bg-[#17181A]/[0.07] dark:bg-white/[0.08]"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
            <div className="h-2.5 w-full animate-pulse rounded bg-[#17181A]/[0.06] dark:bg-white/[0.06]" />
          </div>
        ) : !chart ? (
          <div className="flex h-full w-full flex-col items-center justify-center rounded-xl border border-dashed border-[#17181A]/[0.1] bg-[#F7F7F5]/60 text-center dark:border-white/[0.1] dark:bg-[#191B1F]/60">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#17181A]/[0.06] text-[#17181A] dark:bg-white/[0.08] dark:text-[#F3F2EE]">
              <BarChart3 className="h-5 w-5" />
            </div>
            <p className="mt-2.5 text-sm font-medium text-[#17181A] dark:text-[#F3F2EE]">
              {t("该时间段暂无调用流量", "No traffic recorded in this window")}
            </p>
            <p className="mt-1 text-xs text-[#73726D] dark:text-[#8E8D87]">
              {t(
                "通过 API 密钥或解码实验室发起请求后，趋势曲线将实时绘制。",
                "Traffic curves appear automatically after your first API call.",
              )}
            </p>
          </div>
        ) : (
          <>
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverIndex(null)}
              className="block overflow-visible select-none"
            >
              <defs>
                <linearGradient id={`${uid}-total`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={totalStroke} stopOpacity={isDark ? "0.14" : "0.09"} />
                  <stop offset="100%" stopColor={totalStroke} stopOpacity="0" />
                </linearGradient>
                <linearGradient id={`${uid}-success`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={successStroke} stopOpacity={isDark ? "0.08" : "0.06"} />
                  <stop offset="100%" stopColor={successStroke} stopOpacity="0" />
                </linearGradient>
                <linearGradient id={`${uid}-failed`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={failedStroke} stopOpacity="0.1" />
                  <stop offset="100%" stopColor={failedStroke} stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Horizontal Hairline Gridlines + Y-Axis Labels */}
              {chart.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={padding.left}
                    x2={width - padding.right}
                    y1={tick.y}
                    y2={tick.y}
                    stroke="currentColor"
                    strokeOpacity={idx === 0 ? 0.14 : 0.08}
                    strokeDasharray={idx === 0 ? undefined : "3 4"}
                    className="text-[#73726D] dark:text-[#8E8D87]"
                  />
                  <text
                    x={padding.left - 8}
                    y={tick.y + 3.5}
                    textAnchor="end"
                    className="tabular-nums fill-[#9A9993] font-mono text-[10px] font-medium dark:fill-[#777670]"
                  >
                    {tick.value >= 1000 ? `${(tick.value / 1000).toFixed(1)}k` : tick.value}
                  </text>
                </g>
              ))}

              {/* X-Axis Time Labels */}
              {chart.xTicks.map((tick) => (
                <text
                  key={tick.idx}
                  x={tick.x}
                  y={height - 8}
                  textAnchor="middle"
                  className="tabular-nums fill-[#9A9993] font-mono text-[10px] font-medium dark:fill-[#777670]"
                >
                  {tick.label}
                </text>
              ))}

              {/* Series Areas & Editorial Strokes */}
              {visibleSeries.total && (
                <g>
                  <path d={chart.totalArea} fill={`url(#${uid}-total)`} />
                  <path
                    d={chart.totalLine}
                    fill="none"
                    stroke={totalStroke}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}

              {visibleSeries.success && (
                <g>
                  <path d={chart.successArea} fill={`url(#${uid}-success)`} />
                  <path
                    d={chart.successLine}
                    fill="none"
                    stroke={successStroke}
                    strokeWidth={1.65}
                    strokeDasharray="5 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}

              {visibleSeries.failed && (
                <g>
                  <path d={chart.failedArea} fill={`url(#${uid}-failed)`} />
                  <path
                    d={chart.failedLine}
                    fill="none"
                    stroke={failedStroke}
                    strokeWidth={1.65}
                    strokeDasharray="2.5 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}

              {/* Interactive Crosshair & Active Ink Data Points */}
              {hoverIndex !== null && activeX !== null && (
                <g className="pointer-events-none">
                  <line
                    x1={activeX}
                    x2={activeX}
                    y1={padding.top}
                    y2={baselineY}
                    stroke={totalStroke}
                    strokeWidth={1}
                    strokeOpacity={0.28}
                    strokeDasharray="3 3"
                  />
                  {visibleSeries.total && (
                    <>
                      <circle
                        cx={chart.totalPts[hoverIndex].x}
                        cy={chart.totalPts[hoverIndex].y}
                        r={6.5}
                        fill={totalStroke}
                        fillOpacity={0.14}
                      />
                      <circle
                        cx={chart.totalPts[hoverIndex].x}
                        cy={chart.totalPts[hoverIndex].y}
                        r={3.6}
                        fill={totalStroke}
                        stroke={pointHaloStroke}
                        strokeWidth={1.8}
                      />
                    </>
                  )}
                  {visibleSeries.success && (
                    <>
                      <circle
                        cx={chart.successPts[hoverIndex].x}
                        cy={chart.successPts[hoverIndex].y}
                        r={5.5}
                        fill={successStroke}
                        fillOpacity={0.16}
                      />
                      <circle
                        cx={chart.successPts[hoverIndex].x}
                        cy={chart.successPts[hoverIndex].y}
                        r={3.2}
                        fill={successStroke}
                        stroke={pointHaloStroke}
                        strokeWidth={1.6}
                      />
                    </>
                  )}
                  {visibleSeries.failed && (
                    <>
                      <circle
                        cx={chart.failedPts[hoverIndex].x}
                        cy={chart.failedPts[hoverIndex].y}
                        r={5.5}
                        fill={failedStroke}
                        fillOpacity={0.18}
                      />
                      <circle
                        cx={chart.failedPts[hoverIndex].x}
                        cy={chart.failedPts[hoverIndex].y}
                        r={3.1}
                        fill={failedStroke}
                        stroke={pointHaloStroke}
                        strokeWidth={1.6}
                      />
                    </>
                  )}
                </g>
              )}
            </svg>

            {/* Floating Editorial Tooltip */}
            {activePoint && activeX !== null && (
              <div
                className="studio-glass pointer-events-none absolute top-2 z-20 w-[208px] rounded-xl p-3 text-xs transition-all duration-100"
                style={{
                  left: tooltipOnLeft ? Math.max(8, activeX - 220) : Math.min(width - 216, activeX + 14),
                }}
              >
                <div className="mb-2 flex items-center justify-between border-b border-[#17181A]/[0.08] pb-1.5 dark:border-white/[0.08]">
                  <span className="tabular-nums font-mono font-semibold text-[#17181A] dark:text-[#F3F2EE]">
                    {activePoint.label}
                  </span>
                  <span className="tabular-nums text-[10.5px] font-medium text-[#73726D] dark:text-[#8E8D87]">
                    {formatDuration(activePoint.avgDurationMs)}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#52524E] dark:text-[#A8A7A1]">
                      <span className="h-2 w-2 rounded-full bg-[#17181A] dark:bg-[#F3F2EE]" />
                      {t("总调用", "Total")}
                    </span>
                    <span className="tabular-nums font-semibold text-[#17181A] dark:text-[#F3F2EE]">
                      {formatNumber(activePoint.total)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#52524E] dark:text-[#A8A7A1]">
                      <span className="h-2 w-2 rounded-full bg-[#73726D] dark:bg-[#A8A7A1]" />
                      {t("解码成功", "Success")}
                    </span>
                    <span className="tabular-nums font-semibold text-[#17181A] dark:text-[#F3F2EE]">
                      {formatNumber(activePoint.success)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#52524E] dark:text-[#A8A7A1]">
                      <span className="h-2 w-2 rounded-full bg-[#B83B3B] dark:bg-[#F08A8A]" />
                      {t("解码失败", "Failed")}
                    </span>
                    <span className="tabular-nums font-semibold text-[#B83B3B] dark:text-[#F09292]">
                      {formatNumber(activePoint.error)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#52524E] dark:text-[#A8A7A1]">
                      <span className="h-2 w-2 rounded-full bg-[#7A7265] dark:bg-[#B0A696]" />
                      {t("鉴权拦截", "Auth Denied")}
                    </span>
                    <span className="tabular-nums font-semibold text-[#5C564C] dark:text-[#C5BEB2]">
                      {formatNumber(activePoint.authDenied)}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
