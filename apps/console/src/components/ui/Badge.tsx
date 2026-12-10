import type { ReactNode } from "react"

export type BadgeVariant = "neutral" | "indigo" | "emerald" | "amber" | "rose" | "sky"

interface BadgeProps {
  children: ReactNode
  variant?: BadgeVariant
  dot?: boolean
  className?: string
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-[#ECECE9] text-[#5E5E59] ring-[#4D4D4A]/[0.11] dark:bg-[#393A3F] dark:text-[#C5C4BE] dark:ring-white/10",
  indigo: "bg-[#4D4D4A] text-white ring-[#4D4D4A] dark:bg-[#D9D8D3] dark:text-[#2D2D2A] dark:ring-[#D9D8D3]",
  emerald: "bg-white text-[#333330] ring-[#4D4D4A]/20 dark:bg-[#393A3F] dark:text-[#ECEBE7] dark:ring-white/18",
  amber: "bg-[#EAE7E0] text-[#615B51] ring-[#D8D3C7] dark:bg-[#3A3833] dark:text-[#C7C0B4] dark:ring-[#4F4B43]",
  rose: "bg-[#F9EFEF] text-[#A65050] ring-[#E8CACA] dark:bg-[#3D2E30] dark:text-[#E5A0A0] dark:ring-[#5E4347]",
  sky: "bg-[#ECECE9] text-[#5E5E59] ring-[#4D4D4A]/[0.11] dark:bg-[#393A3F] dark:text-[#C5C4BE] dark:ring-white/10",
}

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-[#8B8A84] dark:bg-[#B4B3AD]",
  indigo: "bg-white dark:bg-[#2D2D2A]",
  emerald: "bg-[#4D4D4A] dark:bg-[#D9D8D3]",
  amber: "bg-[#7D7568] dark:bg-[#B4AA9A]",
  rose: "bg-[#A65050] dark:bg-[#E5A0A0]",
  sky: "bg-[#8B8A84] dark:bg-[#B4B3AD]",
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
