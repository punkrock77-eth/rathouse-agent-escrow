import clsx from 'clsx'
import { statusMeta, type Tone } from '@/escrow/types'

const TONE_CLASS: Record<Tone, string> = {
  neutral: 'bg-surface-muted text-ink-2 border-line',
  info: 'bg-[#e8f0fb] text-[#0f4f8a] border-[#c5d9f3]',
  warn: 'bg-[#fdf1dc] text-warn border-[#f0d6a4]',
  success: 'bg-[#e5f4ea] text-success border-[#bfe0ca]',
  danger: 'bg-[#fbe8ec] text-danger border-[#f0c3cd]',
}

export function StatusBadge({ status, className }: { status: number; className?: string }) {
  const meta = statusMeta(status)
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold',
        TONE_CLASS[meta.tone],
        className,
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {meta.label}
    </span>
  )
}
