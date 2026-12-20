import { useMemo, useState } from 'react'
import { useBalance, useReadContract } from 'wagmi'
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { erc20Abi } from 'viem'
import type { Address } from 'viem'
import { BridgeSteps } from './BridgeSteps'
import { QUOTE_MIN_REMAINING_MS, GAS_BUFFER_RAW, SOURCE_CHAIN_ID, type BridgeQuote } from '@/escrow/bridge'
import { FAUCET_URL } from '@/escrow/config'
import { fmtUsdc } from '@/escrow/format'
import { useNow } from '@/escrow/hooks'
import type { useBridgeFunding } from '@/escrow/useBridgeFunding'
import { getUsdc } from '@/onchain-facts'
import { formatUsdc, parseUsdc } from '@/onchain-money'

type Funding = ReturnType<typeof useBridgeFunding>

interface Props {
  account: Address
  jobAmount: bigint
  arcBalance: bigint
  bridge: Funding
}

const sepoliaUsdc = getUsdc(SOURCE_CHAIN_ID)

function trimFee(value: string): string {
  const [whole, fraction = ''] = value.split('.')
  return fraction ? `${whole}.${fraction.slice(0, 6)}` : whole
}

function QuoteCard({ quote, sepoliaBalance, ethBalance }: { quote: BridgeQuote; sepoliaBalance: bigint | undefined; ethBalance: bigint | undefined }) {
  return (
    <div className="space-y-2.5 rounded-2xl bg-surface-muted p-3.5 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted">{quote.mode === 'source-fee' ? 'You receive on Arc Testnet (exact)' : 'Target to receive on Arc Testnet'}</span>
        <span className="tabular font-semibold">{fmtUsdc(quote.receive)} USDC</span>
      </div>
      {quote.feeItems.map((item) => (
        <div key={item.label} className="flex items-center justify-between gap-3 text-muted">
          <span>{item.label}</span>
          <span className="tabular">{item.amount === null ? 'unavailable' : `${fmtUsdc(item.amount)} USDC`}</span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 text-muted">
        <span>Fees, paid on Ethereum Sepolia{quote.mode === 'fallback' ? ' (estimated)' : ''}</span>
        <span className="tabular">{fmtUsdc(quote.feeTotal)} USDC</span>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
        <span className="font-semibold">Total leaving your Sepolia wallet</span>
        <span className="tabular font-semibold">{fmtUsdc(quote.totalDebit)} USDC</span>
      </div>
      {quote.gas.some((entry) => entry.fee) ? (
        <div className="space-y-1 border-t border-line pt-2.5 text-xs text-muted">
          <div className="font-semibold">Estimated network gas (paid separately)</div>
          {quote.gas
            .filter((entry) => entry.fee)
            .map((entry) => (
              <div key={`${entry.name}-${entry.chain}`} className="flex justify-between gap-3">
                <span>{entry.name} on {entry.chain.replace('_', ' ')}</span>
                <span className="tabular">~{trimFee(entry.fee ?? '')} {entry.token}</span>
              </div>
            ))}
        </div>
      ) : null}
      {sepoliaBalance !== undefined && quote.totalDebit > sepoliaBalance ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          Your Sepolia USDC balance ({fmtUsdc(sepoliaBalance)}) is below the total. Lower the amount or get more test USDC.
        </p>
      ) : null}
      {ethBalance !== undefined && ethBalance === 0n ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          You have no Sepolia ETH. The approve and burn transactions on Ethereum Sepolia need ETH for gas.
        </p>
      ) : null}
      {quote.note ? (
        <p role="status" className="flex gap-2 rounded-xl bg-[#fdf1dc] px-3 py-2 text-xs text-warn">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span className="text-pretty">{quote.note}</span>
        </p>
      ) : null}
    </div>
  )
}

export function BridgePanel({ account, jobAmount, arcBalance, bridge }: Props) {
  const now = useNow(1000)
  const shortfall = jobAmount > arcBalance ? jobAmount - arcBalance : 0n
  const defaultAmount = formatUsdc(shortfall + GAS_BUFFER_RAW)
  const [input, setInput] = useState<string | null>(null)
  const amountText = input ?? defaultAmount

  const sepoliaBalance = useReadContract({
    address: sepoliaUsdc?.address as Address | undefined,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [account],
    chainId: SOURCE_CHAIN_ID,
    query: { enabled: !!sepoliaUsdc, refetchInterval: 10_000 },
  })
  const ethBalance = useBalance({ address: account, chainId: SOURCE_CHAIN_ID, query: { refetchInterval: 15_000 } })

  const parsed = useMemo(() => {
    try {
      const raw = parseUsdc(amountText)
      return raw > 0n ? { raw, error: null } : { raw: 0n, error: 'Enter an amount greater than zero.' }
    } catch {
      return { raw: 0n, error: 'Enter a USDC amount with at most 6 decimals.' }
    }
  }, [amountText])

  const { phase, quote, steps, failure } = bridge
  const working = phase === 'switching' || phase === 'bridging'
  const quoteExpired = quote?.expiresAt != null && now * 1000 >= quote.expiresAt - QUOTE_MIN_REMAINING_MS
  const remainingSeconds = quote?.expiresAt != null ? Math.max(0, Math.floor((quote.expiresAt - now * 1000) / 1000)) : null
  const insufficient = quote && sepoliaBalance.data !== undefined && quote.totalDebit > sepoliaBalance.data
  const belowShortfall = parsed.raw > 0n && parsed.raw < shortfall

  const bridgeBlocked = !quote
    ? 'Get a quote first.'
    : quoteExpired
      ? 'This quote expired. Get a fresh quote.'
      : insufficient
        ? 'Not enough USDC on Ethereum Sepolia for this amount.'
        : null

  return (
    <div className="space-y-3.5 rounded-2xl border border-[#c5d9f3] bg-[#f3f7fd] p-4" aria-label="Bridge USDC from Ethereum Sepolia">
      <div className="flex items-start gap-2.5">
        <ArrowRightLeft size={18} className="mt-0.5 shrink-0 text-[#0f4f8a]" aria-hidden />
        <div>
          <div className="font-semibold">Bridge USDC from Ethereum Sepolia</div>
          <p className="mt-0.5 text-xs text-muted text-pretty">
            Circle App Kit (CCTP) moves test USDC from Ethereum Sepolia to your Arc Testnet wallet. Bridging is a separate step: when it finishes, you still approve and fund the job yourself.
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        {[
          ['Job amount', `${fmtUsdc(jobAmount)} USDC`],
          ['Arc balance', `${fmtUsdc(arcBalance)} USDC`],
          ['Shortfall', `${fmtUsdc(shortfall)} USDC`],
          ['Sepolia USDC', sepoliaBalance.data === undefined ? '…' : `${fmtUsdc(sepoliaBalance.data)} USDC`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl bg-white/70 px-2.5 py-2">
            <dt className="label-caps !text-[10px]">{label}</dt>
            <dd className="tabular mt-0.5 font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {sepoliaBalance.data === 0n ? (
        <p className="text-xs text-muted">
          You have no USDC on Ethereum Sepolia.{' '}
          <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
            Get Sepolia test USDC from the Circle faucet
          </a>
          , and make sure you also hold a little Sepolia ETH for gas.
        </p>
      ) : null}

      {phase === 'success' ? (
        <div className="space-y-3">
          <div role="status" className="flex items-start gap-2 rounded-xl bg-[#e5f4ea] px-3 py-2.5 text-sm text-success">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span className="text-pretty">
              <span className="font-semibold">USDC arrived on Arc Testnet.</span> Your wallet is back on Arc and balances were refreshed. Use Approve and Fund below to continue.
            </span>
          </div>
          <BridgeSteps steps={steps} />
          <button type="button" className="btn btn-ghost" onClick={bridge.startOver}>
            Bridge more
          </button>
        </div>
      ) : phase === 'failed' && failure ? (
        <div className="space-y-3">
          <BridgeSteps steps={steps} />
          <div role="alert" className="space-y-2 rounded-xl bg-[#fbe8ec] px-3 py-2.5 text-sm text-danger">
            <p className="text-pretty">
              <span className="font-semibold">
                {failure.failedStep ? `Step failed: ${failure.failedStep.name}. ` : 'The bridge did not start. '}
              </span>
              {failure.message}
            </p>
            {failure.burnConfirmed ? (
              <p className="text-pretty font-semibold">
                Your USDC was already burned on Ethereum Sepolia and is in transit. Do not start a new bridge. {failure.result ? 'Resume the transfer below.' : 'Circle forwards the mint to Arc automatically; refresh your balance in a minute.'}
              </p>
            ) : (
              <p className="text-pretty">No USDC was burned, so it is safe to try again with a fresh quote.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {failure.burnConfirmed ? (
              <>
                {failure.result ? (
                  <button type="button" className="btn btn-primary" onClick={() => void bridge.resume()}>
                    <RefreshCw size={15} aria-hidden /> Resume transfer
                  </button>
                ) : null}
                <button type="button" className="btn btn-ghost" onClick={() => void bridge.refreshBalances()}>
                  Refresh balances
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" onClick={bridge.startOver}>
                <RefreshCw size={15} aria-hidden /> Retry with a fresh quote
              </button>
            )}
          </div>
        </div>
      ) : working ? (
        <div className="space-y-3">
          <div role="status" className="flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2.5 text-sm text-ink-2">
            <Loader2 size={16} className="animate-spin" aria-hidden />
            {phase === 'switching' ? 'Switching your wallet to Ethereum Sepolia…' : 'Bridging: confirm each wallet prompt, then wait for Circle. Keep this tab open.'}
          </div>
          <BridgeSteps steps={steps} />
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label htmlFor="bridge-amount" className="mb-1 block text-xs font-semibold text-muted">
              Amount to receive on Arc Testnet (USDC)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="bridge-amount"
                className="field tabular !w-40"
                inputMode="decimal"
                value={amountText}
                onChange={(event) => {
                  setInput(event.target.value)
                  bridge.clearQuote()
                }}
                aria-invalid={parsed.error !== null}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={parsed.error !== null || phase === 'quoting'}
                onClick={() => void bridge.requestQuote(parsed.raw)}
              >
                {phase === 'quoting' ? (
                  <>
                    <Loader2 size={15} className="animate-spin" aria-hidden /> Getting quote…
                  </>
                ) : quote ? (
                  'Refresh quote'
                ) : (
                  'Get quote'
                )}
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              Default is the shortfall plus {fmtUsdc(GAS_BUFFER_RAW)} USDC for Arc gas (gas on Arc is paid in USDC).
            </p>
            {parsed.error ? <p className="mt-1 text-xs text-danger">{parsed.error}</p> : null}
            {belowShortfall ? (
              <p className="mt-1 text-xs text-warn">This is less than the shortfall, so you would still be short of the job amount after bridging.</p>
            ) : null}
            {bridge.quoteError ? (
              <p role="alert" className="mt-1 text-xs text-danger">
                Could not get a quote: {bridge.quoteError}
              </p>
            ) : null}
          </div>

          {quote ? <QuoteCard quote={quote} sepoliaBalance={sepoliaBalance.data} ethBalance={ethBalance.data?.value} /> : null}
          {quote && remainingSeconds !== null ? (
            <p className="text-xs text-muted tabular">{quoteExpired ? 'Quote expired.' : `Quote valid for about ${remainingSeconds}s.`}</p>
          ) : null}

          <div>
            <button type="button" className="btn btn-primary w-full sm:w-auto" disabled={bridgeBlocked !== null} onClick={() => void bridge.bridge()}>
              <ArrowRightLeft size={16} aria-hidden />
              {quote ? `Bridge ${fmtUsdc(quote.totalDebit)} USDC to Arc Testnet` : 'Bridge to Arc Testnet'}
            </button>
            {bridgeBlocked ? <p className="mt-1.5 text-xs text-muted">{bridgeBlocked}</p> : null}
            <p className="mt-1.5 text-xs text-muted text-pretty">
              Clicking Bridge switches your wallet to Ethereum Sepolia and asks you to confirm an approval and a burn. It never funds the job.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
