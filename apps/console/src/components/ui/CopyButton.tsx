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
      className={`inline-flex items-center justify-center rounded-lg border border-[#4D4D4A]/[0.11] bg-white text-[#62625D] transition-all duration-150 hover:border-[#4D4D4A]/25 hover:bg-[#4D4D4A]/[0.065] hover:text-[#333330] active:scale-[0.97] dark:border-white/[0.1] dark:bg-[#393A3F] dark:text-[#B4B3AD] dark:hover:border-white/25 dark:hover:bg-white/[0.1] dark:hover:text-[#ECEBE7] ${sizeClasses} ${className}`}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 scale-110 text-[#4D4D4A] transition-transform duration-150 dark:text-[#D9D8D3]" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {label && <span>{copied ? "已复制" : label}</span>}
    </button>
  )
}
