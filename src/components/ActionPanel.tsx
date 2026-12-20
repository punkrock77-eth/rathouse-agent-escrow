import { useState } from 'react'
import clsx from 'clsx'
import { useAccount } from 'wagmi'
import { erc20Abi, isAddress } from 'viem'
import type { Address, Hex } from 'viem'
import { BridgePanel } from './BridgePanel'
import { TxStatus } from './TxStatus'
import { FileHashButton } from './VerifyBox'
import { escrowAbi } from '@/escrow/abi'
import { CHAIN_ID, ESCROW_ADDRESS, FAUCET_URL, MAX_URL_BYTES, USDC_ADDRESS } from '@/escrow/config'
import { byteLength, fmtUsdc } from '@/escrow/format'
import { useEscrowTx, usePendingPayee, useUsdcAccount } from '@/escrow/hooks'
import { actionsFor, nextStep, roleOf, type ActionState } from '@/escrow/permissions'
import type { ActionId, Job } from '@/escrow/types'
import type { useBridgeFunding } from '@/escrow/useBridgeFunding'

type BridgeFunding = ReturnType<typeof useBridgeFunding>

const VARIANT: Record<ActionId, 'primary' | 'ghost' | 'danger'> = {
  fund: 'primary',
  cancel: 'ghost',
  accept: 'primary',
  submit: 'primary',
  approve: 'primary',
  reject: 'danger',
  reclaim: 'primary',
  claimPayout: 'primary',
}

const HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/

export function ActionPanel({ job, now, bridge }: { job: Job; now: number; bridge: BridgeFunding }) {
  const { address, isConnected } = useAccount()
  const role = roleOf(job, address)
  const tx = useEscrowTx()
  const { balance, allowance } = useUsdcAccount(address)
  const payee = usePendingPayee(job.id)

  const [url, setUrl] = useState('')
  const [contentHash, setContentHash] = useState('')
  const [hashedFile, setHashedFile] = useState<string | null>(null)
  const [recipient, setRecipient] = useState('')

  const actions = actionsFor(job, role, now, payee.data)
  const needsApproval = allowance !== undefined && allowance < job.amount
  const lowBalance = balance !== undefined && balance < job.amount

  const urlBytes = byteLength(url.trim())
  const submitInputError =
    urlBytes === 0 || urlBytes > MAX_URL_BYTES
      ? `Enter a deliverable URL (1 to ${MAX_URL_BYTES} bytes).`
      : !HASH_PATTERN.test(contentHash) || /^0x0{64}$/.test(contentHash)
        ? 'Enter the 32-byte content hash (0x…) or hash the file below.'
        : null

  const claimTo = recipient.trim() || address || ''

  const perform = (id: ActionId) => {
    switch (id) {
      case 'fund':
        return tx.run('Fund job', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'fundJob', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'cancel':
        return tx.run('Cancel job', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'cancelJob', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'accept':
        return tx.run('Accept job', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'acceptJob', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'submit':
        return tx.run('Submit deliverable', (w) =>
          w({
            address: ESCROW_ADDRESS,
            abi: escrowAbi,
            functionName: 'submitDeliverable',
            args: [job.id, url.trim(), contentHash as Hex],
            chainId: CHAIN_ID,
          }),
        )
      case 'approve':
        return tx.run('Approve job', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'approveJob', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'reject':
        return tx.run('Reject job', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'rejectJob', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'reclaim':
        return tx.run('Reclaim USDC', (w) =>
          w({ address: ESCROW_ADDRESS, abi: escrowAbi, functionName: 'reclaim', args: [job.id], chainId: CHAIN_ID }),
        )
      case 'claimPayout':
        return tx.run('Claim payout', (w) =>
          w({
            address: ESCROW_ADDRESS,
            abi: escrowAbi,
            functionName: 'claimPayout',
            args: [job.id, claimTo as Address],
            chainId: CHAIN_ID,
          }),
        )
    }
  }

  const approveUsdc = () =>
    tx.run('Approve USDC', (w) =>
      w({ address: USDC_ADDRESS, abi: erc20Abi, functionName: 'approve', args: [ESCROW_ADDRESS, job.amount], chainId: CHAIN_ID }),
    )

  const reasonFor = (action: ActionState): string | null => {
    if (action.reason) return action.reason
    if (action.id === 'fund' && lowBalance) return `Your USDC balance (${fmtUsdc(balance ?? 0n)}) is below the job amount.`
    if (action.id === 'submit' && submitInputError) return submitInputError
    if (action.id === 'claimPayout' && !isAddress(claimTo)) return 'Enter a valid recipient address.'
    return null
  }

  const button = (action: ActionState, label: string, onClick: () => void, disabledReason: string | null) => (
    <div key={`${action.id}-${label}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabledReason !== null || tx.busy || bridge.busy}
        className={clsx('btn w-full sm:w-auto', `btn-${VARIANT[action.id]}`)}
      >
        {label}
      </button>
      {disabledReason ? <p className="mt-1.5 text-xs text-muted text-pretty">{disabledReason}</p> : null}
    </div>
  )

  return (
    <section className="card space-y-4 p-5" aria-label="Actions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="label-caps">Your actions</h3>
        {role !== 'observer' ? (
          <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold capitalize text-ink-2">You are the {role}</span>
        ) : null}
      </div>

      <p className="text-sm text-ink-2 text-pretty">{nextStep(job, now)}</p>

      {!isConnected ? (
        <p className="rounded-xl bg-surface-muted px-3 py-2.5 text-sm text-muted">
          Connect a wallet that is the client, provider or evaluator of this job to take action.
        </p>
      ) : role === 'observer' ? (
        <p className="rounded-xl bg-surface-muted px-3 py-2.5 text-sm text-muted">
          The connected wallet is not part of this job, so no actions are available. Switch to the client, provider or evaluator wallet.
        </p>
      ) : (
        <div className="space-y-4">
          {actions.map((action) => {
            const reason = reasonFor(action)
            if (action.id === 'fund') {
              const fundBlocked = action.reason ?? (lowBalance ? reason : null)
              // The bridge panel stays visible while a bridge runs or after it ends, so progress is never lost
              // when the refreshed balance clears the low-balance state.
              const bridgeVisible = !action.reason && !!address && balance !== undefined && (lowBalance || bridge.phase !== 'idle')
              return (
                <div key="fund" className="space-y-3">
                  <div className="flex flex-wrap gap-3">
                    {needsApproval
                      ? button(action, `1. Approve ${fmtUsdc(job.amount)} USDC`, () => void approveUsdc(), fundBlocked)
                      : null}
                    {button(
                      action,
                      needsApproval ? '2. Fund job' : `Fund job with ${fmtUsdc(job.amount)} USDC`,
                      () => void perform('fund'),
                      fundBlocked ?? (needsApproval ? 'Approve the USDC allowance first.' : null),
                    )}
                  </div>
                  {lowBalance ? (
                    <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold underline underline-offset-2">
                      Get test USDC from the Circle faucet
                    </a>
                  ) : null}
                  {bridgeVisible && address && balance !== undefined ? (
                    <BridgePanel account={address} jobAmount={job.amount} arcBalance={balance} bridge={bridge} />
                  ) : null}
                </div>
              )
            }
            if (action.id === 'submit') {
              return (
                <div key="submit" className="space-y-3 rounded-2xl bg-surface-muted p-3.5">
                  <div className="text-sm font-semibold">Deliverable</div>
                  <div>
                    <label htmlFor="deliverable-url" className="mb-1 block text-xs font-semibold text-muted">
                      URL (IPFS gateway, repository, document…)
                    </label>
                    <input
                      id="deliverable-url"
                      className="field"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://…"
                      disabled={!action.enabled}
                    />
                  </div>
                  <div>
                    <label htmlFor="deliverable-hash" className="mb-1 block text-xs font-semibold text-muted">
                      Content hash (keccak256, 32 bytes)
                    </label>
                    <input
                      id="deliverable-hash"
                      className="field mono !text-[12px]"
                      value={contentHash}
                      onChange={(e) => setContentHash(e.target.value.trim())}
                      placeholder="0x…"
                      spellCheck={false}
                      disabled={!action.enabled}
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <FileHashButton
                        onHash={(hash, name) => {
                          setContentHash(hash)
                          setHashedFile(name)
                        }}
                      />
                      {hashedFile ? <span className="text-xs text-muted">Hashed locally: {hashedFile}</span> : null}
                    </div>
                  </div>
                  {button(action, action.label, () => void perform('submit'), reasonFor(action))}
                </div>
              )
            }
            if (action.id === 'claimPayout') {
              return (
                <div key="claim" className="space-y-3 rounded-2xl bg-surface-muted p-3.5">
                  <div className="text-sm font-semibold">A payout is held in escrow for you</div>
                  <p className="text-xs text-muted text-pretty">
                    The direct USDC transfer to your address failed (for example, an issuer restriction). You can claim it to any address.
                  </p>
                  <input
                    className="field mono !text-[12px]"
                    aria-label="Recipient address"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    placeholder={address}
                    spellCheck={false}
                  />
                  {button(action, `Claim ${fmtUsdc(job.amount)} USDC`, () => void perform('claimPayout'), reasonFor(action))}
                </div>
              )
            }
            return button(action, action.label, () => void perform(action.id), reason)
          })}
        </div>
      )}

      <TxStatus state={tx.state} onDismiss={tx.reset} />
    </section>
  )
}
