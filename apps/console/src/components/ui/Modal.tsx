import { X } from "lucide-react"
import type { ReactNode } from "react"
import { useEffect } from "react"

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  size?: "sm" | "md" | "lg" | "xl"
  children: ReactNode
  footer?: ReactNode
}

const SIZE_CLASSES: Record<NonNullable<ModalProps["size"]>, string> = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
}

export function Modal({ open, onClose, title, description, size = "md", children, footer }: ModalProps) {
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
    <div className="animate-fade-in fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6">
      <div
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs dark:bg-black/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-modal-spring relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.05),0_24px_56px_-12px_rgba(15,23,42,0.2)] dark:border-white/10 dark:bg-[#1A1D25] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_28px_64px_-14px_rgba(0,0,0,0.62)] ${SIZE_CLASSES[size]}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 px-6 py-4 dark:border-white/10">
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-[-0.015em] text-[#18181B] dark:text-[#F4F4F5]">{title}</h3>
            {description && <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
            aria-label="Close modal"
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
