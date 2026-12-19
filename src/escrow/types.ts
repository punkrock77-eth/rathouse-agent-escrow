import type { Address, Hex } from 'viem'

/** Mirrors the Solidity `Status` enum, in order. */
export const STATUS = {
  None: 0,
  Created: 1,
  Funded: 2,
  Accepted: 3,
  Submitted: 4,
  Completed: 5,
  Rejected: 6,
  Cancelled: 7,
  Reclaimed: 8,
} as const

export type Tone = 'neutral' | 'info' | 'warn' | 'success' | 'danger'

export interface StatusMeta {
  label: string
  tone: Tone
  terminal: boolean
  /** One-line meaning shown in the job detail. */
  summary: string
}

export const STATUS_META: Record<number, StatusMeta> = {
  [STATUS.Created]: {
    label: 'Created',
    tone: 'neutral',
    terminal: false,
    summary: 'Waiting for the client to fund the escrow with USDC.',
  },
  [STATUS.Funded]: {
    label: 'Funded',
    tone: 'info',
    terminal: false,
    summary: 'USDC is locked in escrow. Waiting for the provider to accept.',
  },
  [STATUS.Accepted]: {
    label: 'Accepted',
    tone: 'info',
    terminal: false,
    summary: 'The provider accepted the job and is working on it.',
  },
  [STATUS.Submitted]: {
    label: 'Submitted',
    tone: 'warn',
    terminal: false,
    summary: 'Deliverable submitted. Waiting for the evaluator to approve or reject.',
  },
  [STATUS.Completed]: {
    label: 'Completed',
    tone: 'success',
    terminal: true,
    summary: 'Approved by the evaluator. The USDC was released to the provider.',
  },
  [STATUS.Rejected]: {
    label: 'Rejected',
    tone: 'danger',
    terminal: true,
    summary: 'Rejected by the evaluator. The USDC was refunded to the client.',
  },
  [STATUS.Cancelled]: {
    label: 'Cancelled',
    tone: 'neutral',
    terminal: true,
    summary: 'Cancelled by the client before the provider accepted. Any escrow was refunded.',
  },
  [STATUS.Reclaimed]: {
    label: 'Reclaimed',
    tone: 'warn',
    terminal: true,
    summary: 'The client reclaimed the USDC after a missed deadline or an unanswered review.',
  },
}

export const FALLBACK_META: StatusMeta = {
  label: 'Unknown',
  tone: 'neutral',
  terminal: false,
  summary: 'Unknown status.',
}

export function statusMeta(status: number): StatusMeta {
  return STATUS_META[status] ?? FALLBACK_META
}

export interface Job {
  id: bigint
  client: Address
  provider: Address
  evaluator: Address
  deadline: bigint
  submittedAt: bigint
  status: number
  amount: bigint
  specHash: Hex
  deliverableHash: Hex
  title: string
  deliverableUrl: string
}

export type Role = 'client' | 'provider' | 'evaluator' | 'observer'

export type ActionId = 'fund' | 'cancel' | 'accept' | 'submit' | 'approve' | 'reject' | 'reclaim' | 'claimPayout'
