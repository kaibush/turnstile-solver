import type { ReactNode } from "react"

export type BadgeVariant = "neutral" | "indigo" | "emerald" | "amber" | "rose" | "sky"

interface BadgeProps {
  children: ReactNode
  variant?: BadgeVariant
  dot?: boolean
  className?: string
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-[#F1F1EE] text-[#52524E] ring-[#17181A]/10 dark:bg-[#25272C] dark:text-[#B5B4AE] dark:ring-white/10",
  indigo: "bg-[#17181A] text-white ring-[#17181A] dark:bg-[#F3F2EE] dark:text-[#17181A] dark:ring-[#F3F2EE]",
  emerald: "bg-white text-[#17181A] ring-[#17181A]/18 dark:bg-[#25272C] dark:text-[#F3F2EE] dark:ring-white/18",
  amber: "bg-[#EFECE6] text-[#5C564C] ring-[#DCD6CA] dark:bg-[#2A2824] dark:text-[#C5BEB2] dark:ring-[#3E3B34]",
  rose: "bg-[#FDF2F2] text-[#B83B3B] ring-[#F2D0D0] dark:bg-[#2F1D1E] dark:text-[#F09292] dark:ring-[#5A2D30]",
  sky: "bg-[#F1F1EE] text-[#52524E] ring-[#17181A]/10 dark:bg-[#25272C] dark:text-[#B5B4AE] dark:ring-white/10",
}

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-[#73726D] dark:bg-[#A8A7A1]",
  indigo: "bg-white dark:bg-[#17181A]",
  emerald: "bg-[#17181A] dark:bg-[#F3F2EE]",
  amber: "bg-[#7A7265] dark:bg-[#B0A696]",
  rose: "bg-[#B83B3B] dark:bg-[#F09292]",
  sky: "bg-[#73726D] dark:bg-[#A8A7A1]",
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
