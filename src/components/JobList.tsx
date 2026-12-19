import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { Inbox, Plus } from 'lucide-react'
import type { Address } from 'viem'
import { StatusBadge } from './StatusBadge'
import { fmtRelative, fmtUsdc } from '@/escrow/format'
import { roleOf } from '@/escrow/permissions'
import { statusMeta, type Job } from '@/escrow/types'

interface Props {
  jobs: Job[]
  total: number
  isLoading: boolean
  isError: boolean
  selectedId: bigint | null
  onSelect: (id: bigint) => void
  onNew: () => void
  account?: Address
  now: number
}

type Filter = 'all' | 'mine'

export function JobList({ jobs, total, isLoading, isError, selectedId, onSelect, onNew, account, now }: Props) {
  const [filter, setFilter] = useState<Filter>('all')

  const visible = useMemo(
    () => (filter === 'mine' ? jobs.filter((job) => roleOf(job, account) !== 'observer') : jobs),
    [filter, jobs, account],
  )

  return (
    <section className="card flex min-h-0 flex-col p-4" aria-label="Jobs">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="display text-lg font-semibold">Jobs</h2>
          <p className="text-xs text-muted tabular">{total} onchain</p>
        </div>
        <button type="button" onClick={onNew} className="btn btn-primary">
          <Plus size={16} aria-hidden />
          New job
        </button>
      </div>

      <div role="group" aria-label="Filter jobs" className="mb-3 flex gap-2">
        {(['all', 'mine'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={clsx(
              'min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-colors',
              filter === value ? 'border-accent bg-accent text-white' : 'border-line bg-surface-strong text-ink-2 hover:border-[var(--border-strong)]',
            )}
          >
            {value === 'all' ? 'All jobs' : 'My jobs'}
          </button>
        ))}
      </div>

      {isLoading ? (
        <ul className="space-y-2" aria-busy="true" aria-label="Loading jobs">
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-[76px] animate-pulse rounded-2xl bg-surface-muted" />
          ))}
        </ul>
      ) : isError ? (
        <p role="alert" className="rounded-xl bg-[#fbe8ec] px-3 py-3 text-sm text-danger">
          Could not read jobs from Arc Testnet. The list refreshes automatically; check your connection if this persists.
        </p>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center">
          <Inbox size={28} className="text-subtle" aria-hidden />
          <p className="font-semibold">
            {total === 0 ? 'No jobs onchain yet' : filter === 'mine' ? 'No jobs for this wallet' : 'No jobs to show'}
          </p>
          <p className="max-w-[28ch] text-sm text-muted text-pretty">
            {total === 0
              ? 'Create the first escrowed job. Everything shown here is read live from the contract.'
              : filter === 'mine'
                ? 'Connect a wallet that is a client, provider or evaluator of a job.'
                : ''}
          </p>
        </div>
      ) : (
        <ul className="-mx-1 max-h-[640px] space-y-2 overflow-y-auto px-1 pb-1">
          {visible.map((job) => {
            const role = roleOf(job, account)
            const meta = statusMeta(job.status)
            return (
              <li key={job.id.toString()}>
                <button
                  type="button"
                  onClick={() => onSelect(job.id)}
                  aria-current={selectedId === job.id}
                  className={clsx(
                    'w-full rounded-2xl border p-3.5 text-left transition-colors',
                    selectedId === job.id
                      ? 'border-accent bg-surface-strong shadow-sm'
                      : 'border-line bg-surface-strong/60 hover:border-[var(--border-strong)]',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-subtle tabular">Job #{job.id.toString()}</div>
                      <div className="truncate font-semibold">{job.title}</div>
                    </div>
                    <StatusBadge status={job.status} />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                    <span className="tabular font-semibold text-ink">{fmtUsdc(job.amount)} USDC</span>
                    <span className="flex items-center gap-2">
                      {role !== 'observer' ? (
                        <span className="rounded-full bg-surface-muted px-2 py-0.5 font-semibold capitalize text-ink-2">You: {role}</span>
                      ) : null}
                      {!meta.terminal ? <span>Due {fmtRelative(job.deadline, now)}</span> : null}
                    </span>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
