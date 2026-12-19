import { CheckCircle2, ExternalLink, Loader2, XCircle } from 'lucide-react'
import { txUrl } from '@/escrow/config'
import type { TxState } from '@/escrow/hooks'

/** Honest transaction state: only shows what the wallet and the chain actually reported. */
export function TxStatus({ state, onDismiss }: { state: TxState; onDismiss?: () => void }) {
  if (state.phase === 'idle') return null

  const link = 'hash' in state && state.hash ? (
    <a
      href={txUrl(state.hash)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
    >
      View transaction <ExternalLink size={12} aria-hidden />
    </a>
  ) : null

  if (state.phase === 'wallet') {
    return (
      <div role="status" className="flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2.5 text-sm text-ink-2">
        <Loader2 size={16} className="animate-spin" aria-hidden />
        {state.label}: confirm in your wallet
      </div>
    )
  }

  if (state.phase === 'confirming') {
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface-muted px-3 py-2.5 text-sm text-ink-2">
        <span className="inline-flex items-center gap-2">
          <Loader2 size={16} className="animate-spin" aria-hidden />
          {state.label}: waiting for confirmation
        </span>
        {link}
      </div>
    )
  }

  if (state.phase === 'success') {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#e5f4ea] px-3 py-2.5 text-sm text-success">
        <span className="inline-flex items-center gap-2 font-semibold">
          <CheckCircle2 size={16} aria-hidden />
          {state.label}: confirmed
        </span>
        <span className="inline-flex items-center gap-3">
          {link}
          {onDismiss ? (
            <button type="button" onClick={onDismiss} className="font-semibold underline underline-offset-2">
              Dismiss
            </button>
          ) : null}
        </span>
      </div>
    )
  }

  return (
    <div role="alert" className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-[#fbe8ec] px-3 py-2.5 text-sm text-danger">
      <span className="inline-flex items-start gap-2">
        <XCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span>
          <span className="font-semibold">{state.label} failed.</span> {state.message}
        </span>
      </span>
      <span className="inline-flex items-center gap-3">
        {link}
        {onDismiss ? (
          <button type="button" onClick={onDismiss} className="font-semibold underline underline-offset-2">
            Dismiss
          </button>
        ) : null}
      </span>
    </div>
  )
}
