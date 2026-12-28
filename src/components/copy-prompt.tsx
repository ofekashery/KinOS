import { type ReactNode, useEffect, useState } from 'react'

export function CopyPrompt({
  text,
  className = 'font-medium text-foreground underline underline-offset-4',
  children,
}: {
  text: string
  className?: string
  children: ReactNode
}) {
  const [copied, setCopied] = useState<string>()
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(undefined), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setCopied('Copied'),
          () => setCopied('Could not copy'),
        )
      }
    >
      <span aria-live="polite">{copied ?? children}</span>
    </button>
  )
}
