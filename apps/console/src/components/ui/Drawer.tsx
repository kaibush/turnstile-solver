import { X } from "lucide-react"
import type { ReactNode } from "react"
import { useEffect } from "react"

interface DrawerProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
}

export function Drawer({ open, onClose, title, subtitle, children, footer }: DrawerProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="animate-fade-in fixed inset-0 z-[70] flex justify-end">
      <div
        className="fixed inset-0 bg-[#17181A]/32 backdrop-blur-xs dark:bg-[#0D0E10]/65"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-drawer-in relative z-10 flex h-full w-full max-w-xl flex-col border-l border-[#17181A]/[0.1] bg-white shadow-[0_0_0_1px_rgba(23,24,26,0.06),-16px_0_48px_-12px_rgba(23,24,26,0.18)] dark:border-white/[0.1] dark:bg-[#1D1F23] dark:shadow-[-20px_0_56px_-12px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#17181A]/[0.08] px-6 py-4.5 dark:border-white/[0.08]">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold tracking-[-0.015em] text-[#17181A] dark:text-[#F3F2EE]">
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 truncate text-xs text-[#73726D] dark:text-[#A8A7A1]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#9A9993] transition-colors hover:bg-[#17181A]/[0.06] hover:text-[#17181A] dark:hover:bg-white/[0.08] dark:hover:text-[#F3F2EE]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[#17181A]/[0.08] bg-[#F7F7F5]/85 px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#191B1F]/90">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
