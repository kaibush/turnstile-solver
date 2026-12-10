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
        className="fixed inset-0 bg-[#333330]/25 backdrop-blur-xs dark:bg-[#1E1F22]/55"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-modal-spring relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-[#4D4D4A]/[0.11] bg-white shadow-[0_0_0_1px_rgba(77,77,74,0.07),0_24px_56px_-12px_rgba(77,77,74,0.2)] dark:border-white/[0.1] dark:bg-[#303135] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.09),0_28px_64px_-14px_rgba(24,25,28,0.52)] ${SIZE_CLASSES[size]}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#4D4D4A]/[0.11] px-6 py-4 dark:border-white/[0.1]">
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-[-0.015em] text-[#333330] dark:text-[#ECEBE7]">{title}</h3>
            {description && <p className="mt-0.5 text-xs text-[#62625D] dark:text-[#B4B3AD]">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8B8A84] transition-colors hover:bg-[#4D4D4A]/[0.065] hover:text-[#333330] dark:hover:bg-white/[0.08] dark:hover:text-[#ECEBE7]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[#4D4D4A]/[0.11] bg-[#ECECE9]/75 px-6 py-3.5 dark:border-white/[0.1] dark:bg-[#2B2C30]/90">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
