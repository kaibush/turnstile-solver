import type { ReactNode } from "react"

export type BadgeVariant = "neutral" | "indigo" | "emerald" | "amber" | "rose" | "sky"

interface BadgeProps {
  children: ReactNode
  variant?: BadgeVariant
  dot?: boolean
  className?: string
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-slate-100 text-slate-700 ring-slate-200/80 dark:bg-white/[0.07] dark:text-slate-300 dark:ring-white/10",
  indigo:
    "bg-violet-50 text-violet-700 ring-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-400/25",
  emerald:
    "bg-emerald-50 text-emerald-700 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25",
  amber: "bg-amber-50 text-amber-700 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25",
  rose: "bg-rose-50 text-rose-700 ring-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25",
  sky: "bg-blue-50 text-blue-700 ring-blue-200/80 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/25",
}

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-slate-400 dark:bg-slate-400",
  indigo: "bg-violet-500 dark:bg-violet-400",
  emerald: "bg-emerald-500 dark:bg-emerald-400",
  amber: "bg-amber-500 dark:bg-amber-400",
  rose: "bg-rose-500 dark:bg-rose-400",
  sky: "bg-blue-500 dark:bg-blue-400",
}

export function Badge({ children, variant = "neutral", dot = false, className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-[-0.01em] ring-1 ring-inset ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[variant]}`} />}
      {children}
    </span>
  )
}
