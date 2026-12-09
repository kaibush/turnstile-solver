import { useEffect, useRef, useState } from "react"

interface KineticNumberProps {
  value: number
  decimals?: number
  prefix?: string
  suffix?: string
  className?: string
  durationMs?: number
}

export function KineticNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  className = "",
  durationMs = 680,
}: KineticNumberProps) {
  const [display, setDisplay] = useState(value)
  const prevRef = useRef(value)

  useEffect(() => {
    const startVal = prevRef.current
    const endVal = Number.isFinite(value) ? value : 0
    if (startVal === endVal) {
      setDisplay(endVal)
      return
    }
    let rafId = 0
    const startTime = performance.now()
    const tick = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(1, elapsed / durationMs)
      const eased = progress === 1 ? 1 : 1 - 2 ** (-10 * progress)
      const current = startVal + (endVal - startVal) * eased
      setDisplay(current)
      if (progress < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        prevRef.current = endVal
        setDisplay(endVal)
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      prevRef.current = endVal
    }
  }, [value, durationMs])

  const formatted = Number.isFinite(display)
    ? display.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : "0"

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  )
}
