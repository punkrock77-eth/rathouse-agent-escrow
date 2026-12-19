import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAccount } from 'wagmi'
import { X } from 'lucide-react'
import { isAddress, keccak256, parseEventLogs, toBytes } from 'viem'
import type { Address } from 'viem'
import { TxStatus } from './TxStatus'
import { escrowAbi } from '@/escrow/abi'
import { CHAIN_ID, ESCROW_ADDRESS, MAX_TITLE_BYTES } from '@/escrow/config'
import { byteLength, toLocalInputValue } from '@/escrow/format'
import { useEscrowTx } from '@/escrow/hooks'
import { parseUsdc } from '@/onchain-money'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: (id: bigint) => void
}

const MIN_LEAD_SECONDS = 10 * 60
const PRESETS = [
  { label: '1 day', seconds: 86_400 },
  { label: '3 days', seconds: 3 * 86_400 },
  { label: '7 days', seconds: 7 * 86_400 },
]

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  )
}

export function CreateJobDialog({ open, onClose, onCreated }: Props) {
  const { address } = useAccount()
  const tx = useEscrowTx()
  const [title, setTitle] = useState('')
  const [spec, setSpec] = useState('')
  const [provider, setProvider] = useState('')
  const [evaluator, setEvaluator] = useState('')
  const [amount, setAmount] = useState('')
  const [deadline, setDeadline] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !tx.busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, tx.busy])

  const parsed = useMemo(() => {
    const errors: Partial<Record<'title' | 'spec' | 'provider' | 'evaluator' | 'amount' | 'deadline', string>> = {}
    const titleBytes = byteLength(title.trim())
    if (titleBytes === 0) errors.title = 'Enter a short title.'
    else if (titleBytes > MAX_TITLE_BYTES) errors.title = `Keep the title under ${MAX_TITLE_BYTES} bytes (${titleBytes} used).`

    if (spec.trim().length === 0) errors.spec = 'Describe the work. Only its hash is stored onchain.'

    if (!isAddress(provider)) errors.provider = 'Enter a valid provider address.'
    else if (address && same(provider, address)) errors.provider = 'The provider must be a different wallet than yours.'

    if (!isAddress(evaluator)) errors.evaluator = 'Enter a valid evaluator address.'
    else if (address && same(evaluator, address)) errors.evaluator = 'The evaluator must be a different wallet than yours.'
    else if (isAddress(provider) && same(evaluator, provider)) errors.evaluator = 'The evaluator must differ from the provider.'

    let amountRaw = 0n
    try {
      amountRaw = parseUsdc(amount)
      if (amountRaw <= 0n) errors.amount = 'The amount must be greater than zero.'
    } catch {
      errors.amount = 'Enter a USDC amount with at most 6 decimals.'
    }

    const deadlineSeconds = deadline ? Math.floor(new Date(deadline).getTime() / 1000) : 0
    if (!deadlineSeconds) errors.deadline = 'Pick a deadline.'
    else if (deadlineSeconds < Math.floor(Date.now() / 1000) + MIN_LEAD_SECONDS) errors.deadline = 'The deadline must be at least 10 minutes from now.'

    const specHash = spec.trim() ? keccak256(toBytes(spec.trim())) : null
    return { errors, amountRaw, deadlineSeconds, specHash }
  }, [title, spec, provider, evaluator, amount, deadline, address])

  if (!open) return null

  const hasErrors = Object.keys(parsed.errors).length > 0
  const err = (key: keyof typeof parsed.errors) => (touched ? parsed.errors[key] : undefined)

  const submit = async () => {
    setTouched(true)
    if (hasErrors || !parsed.specHash || !address) return
    const receipt = await tx.run('Create job', (write) =>
      write({
        address: ESCROW_ADDRESS,
        abi: escrowAbi,
        functionName: 'createJob',
        args: [title.trim(), parsed.specHash as `0x${string}`, provider as Address, evaluator as Address, parsed.amountRaw, BigInt(parsed.deadlineSeconds)],
        chainId: CHAIN_ID,
      }),
    )
    if (!receipt) return
    const [created] = parseEventLogs({ abi: escrowAbi, eventName: 'JobCreated', logs: receipt.logs })
    setTitle('')
    setSpec('')
    setProvider('')
    setEvaluator('')
    setAmount('')
    setDeadline('')
    setTouched(false)
    tx.reset()
    if (created) onCreated(created.args.jobId)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="create-title">
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 bg-[rgba(18,45,69,0.45)] backdrop-blur-sm"
        onClick={() => (tx.busy ? undefined : onClose())}
      />
      <div className="relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-line bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="create-title" className="display text-2xl font-semibold">
              New escrow job
            </h2>
            <p className="mt-1 text-sm text-muted text-pretty">
              You are the client. Creating a job moves no money; you fund it in a second step.
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={tx.busy} className="btn btn-ghost !min-h-[40px] !w-10 !px-0">
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="space-y-4">
          <Field id="job-title" label="Title" error={err('title')}>
            <input id="job-title" className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Summarize 10 governance proposals" aria-invalid={!!err('title')} aria-describedby={err('title') ? 'job-title-error' : undefined} />
          </Field>

          <Field
            id="job-spec"
            label="Work spec"
            error={err('spec')}
            hint="Only the keccak256 hash of this text is stored onchain. Share the text with the provider so they can verify it."
          >
            <textarea id="job-spec" rows={4} className="field" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="Acceptance criteria, format, links to references…" aria-invalid={!!err('spec')} />
            {parsed.specHash ? <p className="mono mt-1.5 break-all text-[11px] text-subtle">Spec hash: {parsed.specHash}</p> : null}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="job-provider" label="Provider address" error={err('provider')}>
              <input id="job-provider" className="field mono !text-[13px]" value={provider} onChange={(e) => setProvider(e.target.value.trim())} placeholder="0x…" spellCheck={false} aria-invalid={!!err('provider')} />
            </Field>
            <Field id="job-evaluator" label="Evaluator address" error={err('evaluator')} hint="Decides approve or reject. Must be a third wallet.">
              <input id="job-evaluator" className="field mono !text-[13px]" value={evaluator} onChange={(e) => setEvaluator(e.target.value.trim())} placeholder="0x…" spellCheck={false} aria-invalid={!!err('evaluator')} />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="job-amount" label="Amount (USDC)" error={err('amount')}>
              <input id="job-amount" className="field tabular" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5.00" aria-invalid={!!err('amount')} />
            </Field>
            <Field id="job-deadline" label="Deadline" error={err('deadline')}>
              <input id="job-deadline" type="datetime-local" className="field" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-invalid={!!err('deadline')} />
              <div className="mt-2 flex gap-2">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="min-h-[32px] rounded-full border border-line bg-surface-strong px-3 text-xs font-semibold hover:border-[var(--border-strong)]"
                    onClick={() => setDeadline(toLocalInputValue(Math.floor(Date.now() / 1000) + preset.seconds))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </Field>
          </div>

          <TxStatus state={tx.state} onDismiss={tx.reset} />

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={tx.busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={tx.busy || !address}>
              {!address ? 'Connect wallet to continue' : tx.busy ? 'Creating…' : 'Create job'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
