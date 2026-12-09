import type { ReactNode } from "react"

export type BadgeVariant = "neutral" | "indigo" | "emerald" | "amber" | "rose" | "sky"

interface BadgeProps {
  children: ReactNode
  variant?: BadgeVariant
  dot?: boolean
  className?: string
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral:
    "bg-slate-100 text-slate-700 ring-slate-200/80 dark:bg-slate-700/40 dark:text-slate-300 dark:ring-slate-600/50",
  indigo: "bg-blue-50 text-blue-700 ring-blue-200/80 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-400/25",
  emerald: "bg-sky-50 text-sky-700 ring-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25",
  amber:
    "bg-stone-100 text-stone-700 ring-stone-300/80 dark:bg-stone-700/40 dark:text-stone-300 dark:ring-stone-600/50",
  rose: "bg-rose-50 text-rose-700 ring-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25",
  sky: "bg-slate-100 text-slate-700 ring-slate-200/90 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700/80",
}

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-slate-400 dark:bg-slate-400",
  indigo: "bg-blue-600 dark:bg-blue-400",
  emerald: "bg-sky-600 dark:bg-sky-400",
  amber: "bg-stone-500 dark:bg-stone-400",
  rose: "bg-rose-600 dark:bg-rose-400",
  sky: "bg-slate-500 dark:bg-slate-400",
}

export function Badge({ children, variant = "neutral", dot = false, className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[variant]}`} />}
      {children}
    </span>
  )
}
