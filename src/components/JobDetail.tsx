import { useAccount } from 'wagmi'
import { ExternalLink, Info } from 'lucide-react'
import { TokenUSDC } from '@web3icons/react'
import type { Address } from 'viem'
import { ActionPanel } from './ActionPanel'
import { ProviderReputation } from './ProviderReputation'
import { StatusBadge } from './StatusBadge'
import { Stepper } from './Stepper'
import { VerifyBox } from './VerifyBox'
import { addressUrl } from '@/escrow/config'
import { fmtDateTime, fmtRelative, fmtUsdc, safeHttpUrl, shortAddress } from '@/escrow/format'
import { usePendingPayee } from '@/escrow/hooks'
import type { useBridgeFunding } from '@/escrow/useBridgeFunding'
import { reviewDeadline, roleOf } from '@/escrow/permissions'
import { STATUS, statusMeta, type Job } from '@/escrow/types'

function Party({ label, address, isYou }: { label: string; address: Address; isYou: boolean }) {
  return (
    <div className="rounded-2xl bg-surface-muted p-3.5">
      <div className="label-caps">{label}</div>
      <div className="mt-1 flex items-center gap-2">
        <a
          href={addressUrl(address)}
          target="_blank"
          rel="noopener noreferrer"
          className="mono inline-flex items-center gap-1 text-[13px] text-ink-2 underline-offset-2 hover:underline"
          title={address}
        >
          {shortAddress(address)}
          <ExternalLink size={11} aria-hidden />
        </a>
        {isYou ? <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">You</span> : null}
      </div>
    </div>
  )
}

function PayoutNotice({ job }: { job: Job }) {
  const payee = usePendingPayee(job.id)
  const pending = payee.data
  if (!pending || /^0x0{40}$/i.test(pending)) return null
  return (
    <div role="status" className="flex gap-2.5 rounded-2xl border border-[#c5d9f3] bg-[#e8f0fb] p-3.5 text-sm text-[#0f4f8a]">
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
      <p className="text-pretty">
        {fmtUsdc(job.amount)} USDC is held in escrow for {shortAddress(pending)} because the direct transfer failed. Only that address can claim it, to any recipient.
      </p>
    </div>
  )
}

export function JobDetail({ job, now, bridge }: { job: Job; now: number; bridge: ReturnType<typeof useBridgeFunding> }) {
  const { address } = useAccount()
  const role = roleOf(job, address)
  const meta = statusMeta(job.status)
  const submitted = job.submittedAt > 0n
  const link = job.deliverableUrl ? safeHttpUrl(job.deliverableUrl) : null
  const terminal = meta.terminal

  return (
    <div className="space-y-4">
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="label-caps">Job #{job.id.toString()}</div>
            <h2 className="display mt-1 text-2xl font-semibold text-balance sm:text-3xl">{job.title}</h2>
          </div>
          <StatusBadge status={job.status} className="!text-sm" />
        </div>
        <p className="mt-2 max-w-[60ch] text-sm text-muted text-pretty">{meta.summary}</p>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-line pt-5">
          <div>
            <div className="label-caps">Escrow amount</div>
            <div className="display tabular mt-1 flex items-center gap-2 text-4xl font-semibold">
              <TokenUSDC variant="branded" size={30} />
              {fmtUsdc(job.amount)}
              <span className="text-lg font-medium text-muted">USDC</span>
            </div>
          </div>
          <div className="text-right text-sm">
            <div className="label-caps">Deadline</div>
            <div className="mt-1 font-semibold tabular">{fmtDateTime(job.deadline)}</div>
            {!terminal ? <div className="text-xs text-muted">{fmtRelative(job.deadline, now)}</div> : null}
            {job.status === STATUS.Submitted ? (
              <div className="mt-2 text-xs text-muted">
                Review window ends {fmtDateTime(reviewDeadline(job))} ({fmtRelative(reviewDeadline(job), now)})
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <ActionPanel key={job.id.toString()} job={job} now={now} bridge={bridge} />
      {terminal ? <PayoutNotice job={job} /> : null}

      <section className="card space-y-4 p-5">
        <h3 className="label-caps">Progress</h3>
        <Stepper status={job.status} submitted={submitted} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Party label="Client (funds)" address={job.client} isYou={role === 'client'} />
          <Party label="Provider (works)" address={job.provider} isYou={role === 'provider'} />
          <Party label="Evaluator (decides)" address={job.evaluator} isYou={role === 'evaluator'} />
        </div>
      </section>

      <ProviderReputation provider={job.provider} />

      <section className="card space-y-4 p-5">
        <h3 className="label-caps">Spec and deliverable</h3>
        <div>
          <div className="text-sm font-semibold">Spec hash</div>
          <p className="mono mt-1 break-all text-[12px] text-ink-2">{job.specHash}</p>
        </div>
        <VerifyBox
          title="Verify the spec text"
          description="Only the hash is stored onchain. Paste the spec text the client shared with you to confirm it is the same text."
          expected={job.specHash}
          mode="text"
        />

        {submitted ? (
          <>
            <div className="border-t border-line pt-4">
              <div className="text-sm font-semibold">Deliverable</div>
              <p className="mt-1 break-all text-sm text-ink-2">
                {link ? (
                  <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                    {job.deliverableUrl}
                  </a>
                ) : (
                  job.deliverableUrl
                )}
              </p>
              <p className="mt-1 text-xs text-muted">
                Submitted {fmtDateTime(job.submittedAt)}. This link is provided by the provider and is untrusted; review it carefully before opening.
              </p>
              <div className="label-caps mt-3">Content hash</div>
              <p className="mono mt-1 break-all text-[12px] text-ink-2">{job.deliverableHash}</p>
            </div>
            <VerifyBox
              title="Verify a downloaded file"
              description="Choose the file you received. It is hashed in your browser and compared to the hash the provider committed onchain."
              expected={job.deliverableHash}
              mode="file"
            />
          </>
        ) : (
          <p className="text-sm text-muted">No deliverable has been submitted yet.</p>
        )}
      </section>
    </div>
  )
}
