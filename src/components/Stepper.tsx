import clsx from 'clsx'
import { Check } from 'lucide-react'
import { STATUS, statusMeta } from '@/escrow/types'

const STEPS = ['Created', 'Funded', 'Accepted', 'Submitted'] as const

/** Index of the last lifecycle step the job is known to have reached. */
function reached(status: number, submitted: boolean): number {
  switch (status) {
    case STATUS.Created:
      return 0
    case STATUS.Funded:
      return 1
    case STATUS.Accepted:
      return 2
    case STATUS.Submitted:
    case STATUS.Completed:
    case STATUS.Rejected:
      return 3
    case STATUS.Reclaimed:
      return submitted ? 3 : 1
    default:
      return 0
  }
}

export function Stepper({ status, submitted }: { status: number; submitted: boolean }) {
  const meta = statusMeta(status)
  const lastReached = reached(status, submitted)
  const outcomeTone =
    status === STATUS.Completed ? 'bg-success text-white' : status === STATUS.Rejected ? 'bg-danger text-white' : 'bg-ink-2 text-white'
  const showOutcome = meta.terminal

  return (
    <ol className="flex items-center gap-1.5 overflow-x-auto pb-1" aria-label="Job progress">
      {STEPS.map((step, index) => {
        const done = index <= lastReached
        const current = !meta.terminal && index === lastReached
        return (
          <li key={step} className="flex items-center gap-1.5">
            <span
              className={clsx(
                'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold',
                done ? 'border-accent bg-accent text-white' : 'border-line bg-surface-strong text-subtle',
                current && 'ring-2 ring-[var(--focus)]',
              )}
              aria-current={current ? 'step' : undefined}
            >
              {done && !current ? <Check size={12} aria-hidden /> : null}
              {step}
            </span>
            <span aria-hidden className="h-px w-3 bg-[var(--border-strong)] opacity-40" />
          </li>
        )
      })}
      <li>
        <span
          className={clsx(
            'rounded-full border px-3 py-1.5 text-xs font-semibold',
            showOutcome ? clsx(outcomeTone, 'border-transparent') : 'border-line bg-surface-strong text-subtle',
          )}
        >
          {showOutcome ? meta.label : 'Settled'}
        </span>
      </li>
    </ol>
  )
}
