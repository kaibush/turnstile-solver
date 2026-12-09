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
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs dark:bg-slate-950/55"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="animate-drawer-in relative z-10 flex h-full w-full max-w-xl flex-col border-l border-slate-200/85 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1F242E]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/75 px-6 py-4.5 dark:border-white/8">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/8 dark:hover:text-slate-200"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200/75 bg-slate-50/80 px-6 py-3.5 dark:border-white/8 dark:bg-[#1B2029]/80">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
