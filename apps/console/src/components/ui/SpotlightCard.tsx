import type { MouseEvent, ReactNode } from "react"
import { useCallback, useRef } from "react"

interface SpotlightCardProps {
  children: ReactNode
  className?: string
  onClick?: () => void
}

export function SpotlightCard({ children, className = "", onClick }: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null)

  const handleMouseMove = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty("--spot-x", `${event.clientX - rect.left}px`)
    el.style.setProperty("--spot-y", `${event.clientY - rect.top}px`)
    el.style.setProperty("--spot-opacity", "1")
  }, [])

  const handleMouseLeave = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.setProperty("--spot-opacity", "0")
  }, [])

  return (
    <div
      ref={ref}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault()
                onClick()
              }
            }
          : undefined
      }
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`spotlight-surface studio-card rounded-2xl transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_1px_3px_rgba(15,23,42,0.04),0_14px_30px_-14px_rgba(15,23,42,0.13)] dark:hover:shadow-[0_0_0_1px_rgba(255,255,255,0.12),0_16px_36px_-12px_rgba(0,0,0,0.55)] ${onClick ? "cursor-pointer" : ""} ${className}`}
    >
      <div className="relative z-[1] h-full">{children}</div>
    </div>
  )
}
