import type { Address } from 'viem'
import { REVIEW_WINDOW_SECONDS } from './config'
import { fmtDateTime } from './format'
import { STATUS, type ActionId, type Job, type Role } from './types'

export interface ActionState {
  id: ActionId
  label: string
  enabled: boolean
  /** Why the action is unavailable. Null when enabled. */
  reason: string | null
}

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

export function roleOf(job: Job, account?: Address): Role {
  if (same(job.client, account)) return 'client'
  if (same(job.provider, account)) return 'provider'
  if (same(job.evaluator, account)) return 'evaluator'
  return 'observer'
}

export function reviewDeadline(job: Job): number {
  return Number(job.submittedAt) + REVIEW_WINDOW_SECONDS
}

function state(id: ActionId, label: string, reason: string | null): ActionState {
  return { id, label, enabled: reason === null, reason }
}

/**
 * Which actions the connected role may take right now. Mirrors the contract checks,
 * which remain the source of truth: this only decides what the UI offers.
 */
export function actionsFor(job: Job, role: Role, now: number, pendingPayee?: Address): ActionState[] {
  const s = job.status
  const deadline = Number(job.deadline)

  if (role === 'client') {
    const fundReason =
      s !== STATUS.Created
        ? 'Only a job in Created status can be funded.'
        : now >= deadline
          ? 'The deadline has passed. Create a new job instead.'
          : null

    const cancelReason =
      s === STATUS.Created || s === STATUS.Funded
        ? null
        : s === STATUS.Accepted || s === STATUS.Submitted
          ? 'The provider already accepted, so the job can no longer be cancelled.'
          : 'This job is closed.'

    let reclaimReason: string | null
    if (s === STATUS.Funded || s === STATUS.Accepted) {
      reclaimReason = now > deadline ? null : `Available after the deadline (${fmtDateTime(deadline)}).`
    } else if (s === STATUS.Submitted) {
      reclaimReason =
        now > reviewDeadline(job)
          ? null
          : `Available if the evaluator stays silent past ${fmtDateTime(reviewDeadline(job))}.`
    } else if (s === STATUS.Created) {
      reclaimReason = 'Nothing is escrowed yet. Cancel the job instead.'
    } else {
      reclaimReason = 'This job is closed.'
    }

    return [
      state('fund', 'Fund job', fundReason),
      state('cancel', 'Cancel job', cancelReason),
      state('reclaim', 'Reclaim USDC', reclaimReason),
      ...payoutAction(role, job, pendingPayee),
    ]
  }

  if (role === 'provider') {
    const acceptReason =
      s === STATUS.Funded
        ? now > deadline
          ? 'The deadline has passed.'
          : null
        : s === STATUS.Created
          ? 'Waiting for the client to fund the job.'
          : s === STATUS.Accepted || s === STATUS.Submitted
            ? 'You already accepted this job.'
            : 'This job is closed.'

    const submitReason =
      s === STATUS.Accepted
        ? now > deadline
          ? 'The deadline has passed.'
          : null
        : s === STATUS.Funded
          ? 'Accept the job first.'
          : s === STATUS.Created
            ? 'Waiting for the client to fund the job.'
            : s === STATUS.Submitted
              ? 'A deliverable was already submitted. Resubmission is not allowed.'
              : 'This job is closed.'

    return [
      state('accept', 'Accept job', acceptReason),
      state('submit', 'Submit deliverable', submitReason),
      ...payoutAction(role, job, pendingPayee),
    ]
  }

  if (role === 'evaluator') {
    const decideReason =
      s === STATUS.Submitted
        ? now > reviewDeadline(job)
          ? 'The review window has closed. The client can now reclaim.'
          : null
        : s === STATUS.Created || s === STATUS.Funded || s === STATUS.Accepted
          ? 'Waiting for the provider to submit a deliverable.'
          : 'This job is closed.'

    return [state('approve', 'Approve and pay provider', decideReason), state('reject', 'Reject and refund client', decideReason)]
  }

  return []
}

/** Offered only to the wallet that is entitled to a deferred payout. */
function payoutAction(role: Role, job: Job, pendingPayee: Address | undefined): ActionState[] {
  if (!pendingPayee || /^0x0{40}$/i.test(pendingPayee)) return []
  const party = role === 'client' ? job.client : role === 'provider' ? job.provider : undefined
  return same(pendingPayee, party) ? [state('claimPayout', 'Claim payout', null)] : []
}

/** Who must act next, in plain words, for observers and as a hint for everyone. */
export function nextStep(job: Job, now: number): string {
  const deadline = Number(job.deadline)
  switch (job.status) {
    case STATUS.Created:
      return 'Next: the client funds the escrow.'
    case STATUS.Funded:
      return now > deadline ? 'Deadline passed: the client can reclaim the USDC.' : 'Next: the provider accepts the job.'
    case STATUS.Accepted:
      return now > deadline
        ? 'Deadline passed without a submission: the client can reclaim the USDC.'
        : 'Next: the provider submits a deliverable.'
    case STATUS.Submitted:
      return now > reviewDeadline(job)
        ? 'Review window closed: the client can reclaim the USDC.'
        : 'Next: the evaluator approves or rejects.'
    default:
      return 'This job is closed. No further actions are possible.'
  }
}
