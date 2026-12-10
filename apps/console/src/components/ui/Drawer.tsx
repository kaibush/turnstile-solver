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
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs dark:bg-black/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-drawer-in relative z-10 flex h-full w-full max-w-xl flex-col border-l border-slate-200/80 bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.05),-16px_0_48px_-12px_rgba(15,23,42,0.16)] dark:border-white/10 dark:bg-[#1A1D25] dark:shadow-[-20px_0_56px_-12px_rgba(0,0,0,0.62)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 px-6 py-4.5 dark:border-white/10">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold tracking-[-0.015em] text-[#18181B] dark:text-[#F4F4F5]">
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 truncate text-xs text-[#52525B] dark:text-[#A1A1AA]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200/80 bg-[#F8F9FB] px-6 py-3.5 dark:border-white/10 dark:bg-[#161920]">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
