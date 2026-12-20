import { BadgeCheck, ExternalLink, Loader2 } from 'lucide-react'
import type { Address } from 'viem'
import { addressUrl } from '@/escrow/config'
import {
  IDENTITY_REGISTRY,
  MAX_FEEDBACK_CLIENTS,
  useProviderReputation,
  type FoundIdentity,
  type Reputation,
} from '@/escrow/erc8004'
import { shortAddress } from '@/escrow/format'

function plural(count: bigint | number, one: string, many: string): string {
  return Number(count) === 1 ? one : many
}

function ReputationView({ reputation }: { reputation: Reputation }) {
  if (reputation.kind === 'none') {
    return <p className="text-sm text-ink-2">No feedback yet.</p>
  }
  if (reputation.kind === 'unavailable') {
    return <p className="text-sm text-muted">Feedback could not be read right now.</p>
  }
  const truncated = reputation.clientsConsidered < reputation.clientsTotal
  return (
    <div className="space-y-1.5">
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-surface-muted px-3 py-2">
          <dt className="label-caps !text-[10px]">Feedback entries</dt>
          <dd className="tabular mt-0.5 text-lg font-semibold">{reputation.feedbackCount.toString()}</dd>
        </div>
        <div className="rounded-xl bg-surface-muted px-3 py-2">
          <dt className="label-caps !text-[10px]">Average feedback value</dt>
          <dd className="tabular mt-0.5 text-lg font-semibold">{reputation.average}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted text-pretty">
        The registry's own summary across all feedback tags from {reputation.clientsConsidered} {plural(reputation.clientsConsidered, 'client', 'clients')}. Tags can measure different things, so treat the value as a rough signal, not a rating.
      </p>
      {truncated ? (
        <p className="text-xs text-warn">
          Only the most recent {MAX_FEEDBACK_CLIENTS} of {reputation.clientsTotal} feedback clients are included.
        </p>
      ) : null}
      {reputation.skippedClients > 0 ? (
        <p className="text-xs text-warn">
          {reputation.skippedClients} {plural(reputation.skippedClients, 'client was', 'clients were')} skipped because their feedback could not be read.
        </p>
      ) : null}
      {reputation.approximate ? (
        <p className="text-xs text-muted">Combined from several registry reads, so the average is approximate.</p>
      ) : null}
    </div>
  )
}

function FoundView({ identity, provider }: { identity: FoundIdentity; provider: Address }) {
  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-2.5 py-1 text-xs font-semibold text-ink-2">
          <BadgeCheck size={14} aria-hidden />
          Agent ID {identity.agentId.toString()}
        </span>
        {identity.balance > 1n ? (
          <span className="text-xs text-muted">
            Holds {identity.balance.toString()} identities
            {identity.verifiedCount < Number(identity.balance) ? ` (${identity.verifiedCount} verified; showing the most recent)` : ' (showing the most recent)'}
          </span>
        ) : null}
        <span className="text-xs text-muted">Ownership verified onchain.</span>
      </div>

      <div>
        <div className="label-caps mb-1.5">Reputation</div>
        <ReputationView reputation={identity.reputation} />
      </div>

      {identity.uri ? (
        <div>
          <div className="label-caps mb-1">Agent URI</div>
          {identity.uri.kind === 'link' ? (
            <p className="break-all text-sm">
              <a href={identity.uri.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                {identity.uri.label}
                <ExternalLink size={12} aria-hidden />
              </a>
            </p>
          ) : (
            <p className="mono break-all text-[12px] text-ink-2">{identity.uri.text}</p>
          )}
          {identity.uri.note ? <p className="mt-0.5 text-xs text-muted">{identity.uri.note}</p> : null}
        </div>
      ) : null}

      {identity.agentWallet ? (
        <div>
          <div className="label-caps mb-1">Agent wallet</div>
          <a href={addressUrl(identity.agentWallet)} target="_blank" rel="noopener noreferrer" className="mono inline-flex items-center gap-1 text-[13px] text-ink-2 underline-offset-2 hover:underline" title={identity.agentWallet}>
            {shortAddress(identity.agentWallet)}
            <ExternalLink size={11} aria-hidden />
          </a>
          <p className="mt-0.5 text-xs text-muted">Differs from the provider address.</p>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <a href={addressUrl(IDENTITY_REGISTRY)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
          Identity registry <ExternalLink size={11} aria-hidden />
        </a>
        <a href={addressUrl(provider)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
          Provider on explorer <ExternalLink size={11} aria-hidden />
        </a>
      </div>
    </div>
  )
}

/**
 * Read-only ERC-8004 identity and reputation for the job's provider. Purely informational:
 * it never blocks, enables or disables any escrow action, and its failures stay inside this card.
 */
export function ProviderReputation({ provider }: { provider: Address }) {
  const state = useProviderReputation(provider)

  return (
    <section className="card space-y-3 p-5" aria-label="Provider ERC-8004 identity">
      <h3 className="label-caps">Provider ERC-8004 identity</h3>

      {state.status === 'loading' ? (
        <p role="status" className="inline-flex items-center gap-2 text-sm text-muted">
          <Loader2 size={14} className="animate-spin" aria-hidden />
          Checking ERC-8004 identity...
        </p>
      ) : state.status === 'none' ? (
        <p className="text-sm text-muted">No ERC-8004 identity registered for this provider.</p>
      ) : state.status === 'partial' ? (
        <p className="text-sm text-muted text-pretty">
          This provider holds {state.balance.toString()} ERC-8004 {plural(state.balance, 'identity', 'identities')}; details could not be loaded.
        </p>
      ) : state.status === 'error' ? (
        <p className="text-sm text-muted">ERC-8004 identity check unavailable right now.</p>
      ) : (
        <FoundView identity={state} provider={provider} />
      )}

      <p className="border-t border-line pt-2.5 text-xs text-subtle text-pretty">
        Informational and read-only. Anyone can register an identity or leave feedback, so it does not replace your evaluator, and it never changes what you can do with this job.
      </p>
    </section>
  )
}
