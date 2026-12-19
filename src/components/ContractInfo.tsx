import { useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import {
  CHAIN_ID,
  CHAIN_NAME,
  ESCROW_ADDRESS,
  ESCROW_DEPLOY_TX,
  USDC_ADDRESS,
  deployTxExplorerUrl,
  escrowExplorerUrl,
  usdcExplorerUrl,
} from '@/escrow/config'
import { shortAddress, shortHash } from '@/escrow/format'

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
    </button>
  )
}

function Row({ label, text, value, href }: { label: string; text: string; value: string; href: string }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5">
      <div className="min-w-0">
        <div className="label-caps">{label}</div>
        <div className="mono truncate text-[13px] text-ink-2">{text}</div>
      </div>
      <div className="flex shrink-0 items-center">
        <CopyButton value={value} label={label} />
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${label} in the explorer`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink"
        >
          <ExternalLink size={14} aria-hidden />
        </a>
      </div>
    </div>
  )
}

export function ContractInfo() {
  return (
    <section className="card p-4" aria-label="Contract details">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="label-caps">Deployment</h2>
        <span className="text-xs text-muted">
          {CHAIN_NAME} · chain {CHAIN_ID}
        </span>
      </div>
      <div className="divide-y divide-line">
        <Row label="Escrow contract" text={shortAddress(ESCROW_ADDRESS)} value={ESCROW_ADDRESS} href={escrowExplorerUrl} />
        <Row label="USDC token" text={shortAddress(USDC_ADDRESS)} value={USDC_ADDRESS} href={usdcExplorerUrl} />
        <Row label="Deployment tx" text={shortHash(ESCROW_DEPLOY_TX)} value={ESCROW_DEPLOY_TX} href={deployTxExplorerUrl} />
      </div>
    </section>
  )
}
