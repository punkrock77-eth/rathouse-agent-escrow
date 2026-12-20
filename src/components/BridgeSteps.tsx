import clsx from 'clsx'
import { Check, ExternalLink, Loader2, MinusCircle, X } from 'lucide-react'
import { stepExplorerUrl, type StepEvent } from '@/escrow/bridge'

const STEP_ORDER = ['approve', 'burn', 'fetchAttestation', 'mint'] as const

const STEP_LABELS: Record<string, string> = {
  approve: 'Approve USDC on Ethereum Sepolia',
  burn: 'Burn USDC on Ethereum Sepolia',
  fetchAttestation: 'Wait for Circle attestation',
  mint: 'Mint USDC on Arc Testnet (forwarded by Circle)',
  reAttest: 'Refresh Circle attestation',
  forward: 'Forward to Arc Testnet',
}

function StepIcon({ state }: { state: StepEvent['state'] | 'waiting' }) {
  const base = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full'
  switch (state) {
    case 'success':
      return (
        <span className={clsx(base, 'bg-success text-white')}>
          <Check size={13} aria-hidden />
        </span>
      )
    case 'error':
      return (
        <span className={clsx(base, 'bg-danger text-white')}>
          <X size={13} aria-hidden />
        </span>
      )
    case 'pending':
      return (
        <span className={clsx(base, 'bg-surface-strong text-ink-2')}>
          <Loader2 size={14} className="animate-spin" aria-hidden />
        </span>
      )
    case 'noop':
      return (
        <span className={clsx(base, 'bg-surface-strong text-subtle')}>
          <MinusCircle size={14} aria-hidden />
        </span>
      )
    default:
      return <span className={clsx(base, 'border border-line bg-surface-strong')} aria-hidden />
  }
}

const STATE_TEXT: Record<StepEvent['state'] | 'waiting', string> = {
  waiting: 'Waiting',
  pending: 'In progress',
  success: 'Done',
  error: 'Failed',
  noop: 'Skipped (not needed)',
}

/** Live step progress for the bridge. Shows only what the SDK and the chains have reported. */
export function BridgeSteps({ steps }: { steps: StepEvent[] }) {
  const byName = new Map(steps.map((step) => [step.name, step]))
  const extra = steps.filter((step) => !(STEP_ORDER as readonly string[]).includes(step.name)).map((step) => step.name)
  const names = [...STEP_ORDER, ...extra]

  return (
    <ol className="space-y-2" aria-label="Bridge progress">
      {names.map((name) => {
        const step = byName.get(name)
        const state = step?.state ?? 'waiting'
        const url = step ? stepExplorerUrl(step) : null
        return (
          <li
            key={name}
            className={clsx(
              'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl px-3 py-2.5 text-sm',
              state === 'success' && 'bg-[#e5f4ea] text-success',
              state === 'error' && 'bg-[#fbe8ec] text-danger',
              state !== 'success' && state !== 'error' && 'bg-surface-muted text-ink-2',
            )}
          >
            <span className="inline-flex items-center gap-2.5">
              <StepIcon state={state} />
              <span>
                <span className="font-semibold">{STEP_LABELS[name] ?? name}</span>
                <span className="ml-2 text-xs opacity-80">{STATE_TEXT[state]}</span>
              </span>
            </span>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold underline underline-offset-2">
                View transaction <ExternalLink size={12} aria-hidden />
              </a>
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
