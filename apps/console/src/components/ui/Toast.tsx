import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react"
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react"

type ToastVariant = "success" | "error" | "info" | "warning"

interface ToastItem {
  id: number
  variant: ToastVariant
  title: string
  description?: string
  durationMs: number
}

interface ToastContextValue {
  toast: {
    success: (title: string, description?: string) => void
    error: (title: string, description?: string) => void
    info: (title: string, description?: string) => void
    warning: (title: string, description?: string) => void
  }
}

const ToastContext = createContext<ToastContextValue | null>(null)

const VARIANT_STYLES: Record<
  ToastVariant,
  { icon: typeof CheckCircle2; iconClass: string; barClass: string; borderClass: string }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: "text-[#17181A] dark:text-[#F3F2EE]",
    barClass: "bg-[#17181A] dark:bg-[#F3F2EE]",
    borderClass: "border-[#17181A]/12 dark:border-white/12",
  },
  error: {
    icon: XCircle,
    iconClass: "text-[#B83B3B] dark:text-[#F09292]",
    barClass: "bg-[#B83B3B] dark:bg-[#F09292]",
    borderClass: "border-[#F2D0D0] dark:border-[#5A2D30]",
  },
  warning: {
    icon: AlertTriangle,
    iconClass: "text-[#6E675C] dark:text-[#C5BEB2]",
    barClass: "bg-[#7A7265] dark:bg-[#A89F91]",
    borderClass: "border-[#DCD6CA] dark:border-[#3E3B34]",
  },
  info: {
    icon: Info,
    iconClass: "text-[#52524E] dark:text-[#A8A7A1]",
    barClass: "bg-[#73726D] dark:bg-[#A8A7A1]",
    borderClass: "border-[#17181A]/10 dark:border-white/10",
  },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const idRef = useRef(1)

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const push = useCallback(
    (variant: ToastVariant, title: string, description?: string, durationMs = 3800) => {
      const id = idRef.current++
      setItems((prev) => [...prev.slice(-4), { id, variant, title, description, durationMs }])
      window.setTimeout(() => dismiss(id), durationMs)
    },
    [dismiss],
  )

  const value = useMemo<ToastContextValue>(
    () => ({
      toast: {
        success: (title, desc) => push("success", title, desc, 3400),
        error: (title, desc) => push("error", title, desc, 5000),
        info: (title, desc) => push("info", title, desc, 3600),
        warning: (title, desc) => push("warning", title, desc, 4400),
      },
    }),
    [push],
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-[90] flex w-full max-w-sm flex-col gap-2.5 sm:right-5 sm:bottom-5"
      >
        {items.map((item) => {
          const style = VARIANT_STYLES[item.variant]
          const Icon = style.icon
          return (
            <div
              key={item.id}
              className={`animate-toast-in pointer-events-auto relative overflow-hidden rounded-xl border bg-white/95 p-3.5 shadow-[0_0_0_1px_rgba(23,24,26,0.05),0_12px_28px_-8px_rgba(23,24,26,0.14)] backdrop-blur-xl dark:bg-[#1D1F23]/95 dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_16px_36px_-10px_rgba(0,0,0,0.55)] ${style.borderClass}`}
            >
              <div className="flex items-start gap-3">
                <Icon className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${style.iconClass}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold tracking-[-0.01em] text-[#17181A] dark:text-[#F3F2EE]">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[#73726D] dark:text-[#A8A7A1]">
                      {item.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  className="rounded-lg p-1 text-[#9A9993] transition-colors hover:bg-[#17181A]/[0.06] hover:text-[#17181A] dark:hover:bg-white/[0.08] dark:hover:text-[#F3F2EE]"
                  aria-label="Close"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div
                className={`absolute right-0 bottom-0 left-0 h-0.5 origin-left opacity-70 ${style.barClass}`}
                style={{ animation: `toastProgress ${item.durationMs}ms linear forwards` }}
              />
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error("useToast must be used within ToastProvider")
  return ctx
}
