import { Check, Copy } from "lucide-react"
import { useCallback, useState } from "react"
import { useToast } from "./Toast"

interface CopyButtonProps {
  text: string
  label?: string
  size?: "sm" | "md"
  className?: string
  toastMessage?: string
}

export function CopyButton({ text, label, size = "sm", className = "", toastMessage }: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const { toast } = useToast()

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const textarea = document.createElement("textarea")
      textarea.value = text
      textarea.style.position = "fixed"
      textarea.style.opacity = "0"
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand("copy")
      document.body.removeChild(textarea)
    }
    setCopied(true)
    if (toastMessage) toast.success(toastMessage)
    window.setTimeout(() => setCopied(false), 1800)
  }, [text, toast, toastMessage])

  const sizeClasses = size === "sm" ? "h-7 px-2 text-xs gap-1.5" : "h-9 px-3 text-xs font-medium gap-1.5"

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center justify-center rounded-lg border border-slate-200/80 bg-white/90 text-slate-600 transition-all duration-150 hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 active:scale-95 dark:border-white/10 dark:bg-[#252B37] dark:text-slate-300 dark:hover:border-blue-400/45 dark:hover:bg-blue-500/15 dark:hover:text-blue-300 ${sizeClasses} ${className}`}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 scale-110 text-sky-600 transition-transform duration-150 dark:text-sky-400" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {label && <span>{copied ? "已复制" : label}</span>}
    </button>
  )
}
