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
    iconClass: "text-emerald-500 dark:text-emerald-400",
    barClass: "bg-emerald-500 dark:bg-emerald-400",
    borderClass: "border-emerald-200/80 dark:border-emerald-500/25",
  },
  error: {
    icon: XCircle,
    iconClass: "text-rose-500 dark:text-rose-400",
    barClass: "bg-rose-500 dark:bg-rose-400",
    borderClass: "border-rose-200/80 dark:border-rose-500/25",
  },
  warning: {
    icon: AlertTriangle,
    iconClass: "text-amber-500 dark:text-amber-400",
    barClass: "bg-amber-500 dark:bg-amber-400",
    borderClass: "border-amber-200/80 dark:border-amber-500/25",
  },
  info: {
    icon: Info,
    iconClass: "text-blue-500 dark:text-blue-400",
    barClass: "bg-blue-500 dark:bg-blue-400",
    borderClass: "border-blue-200/80 dark:border-blue-500/25",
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
              className={`animate-toast-in pointer-events-auto relative overflow-hidden rounded-xl border bg-white/95 p-3.5 shadow-[0_0_0_1px_rgba(15,23,42,0.04),0_12px_28px_-8px_rgba(15,23,42,0.14)] backdrop-blur-xl dark:bg-[#1A1D25]/95 dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_16px_36px_-10px_rgba(0,0,0,0.52)] ${style.borderClass}`}
            >
              <div className="flex items-start gap-3">
                <Icon className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${style.iconClass}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold tracking-[-0.01em] text-[#18181B] dark:text-[#F4F4F5]">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[#52525B] dark:text-[#A1A1AA]">
                      {item.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  className="rounded-lg p-1 text-[#71717A] transition-colors hover:bg-slate-100 hover:text-[#18181B] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F5]"
                  aria-label="Close"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div
                className={`absolute right-0 bottom-0 left-0 h-0.5 origin-left opacity-80 ${style.barClass}`}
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
