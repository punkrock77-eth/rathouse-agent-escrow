/**
 * Crosschain funding for the escrow: bridge test USDC from Ethereum Sepolia to Arc Testnet
 * with Circle App Kit (CCTP under the hood), using the connected browser wallet only.
 *
 * No API key, kit key or Circle Console registration is involved. The SDK is imported lazily,
 * so it is only downloaded when the user asks for a quote.
 *
 * Fees: the quote is requested in source-fee ("receive exact") mode with Circle's Forwarding
 * Service, so the fee is paid on Ethereum Sepolia and the amount minted on Arc is exact.
 * If that quote path fails, the module falls back to bridging the amount plus a fee buffer.
 */
import { numberToHex } from 'viem'
import type { Address, Chain, EIP1193Provider } from 'viem'
import { arcTestnet, sepolia } from 'viem/chains'
import type { AppKit, BridgeResult, BridgeStep, ReceiveExactEstimateResult } from '@circle-fin/app-kit'
import { buildTxExplorerUrl } from '@/onchain-facts'
import { formatUsdc, parseUsdc } from '@/onchain-money'

export const SOURCE_CHAIN = 'Ethereum_Sepolia' as const
export const DEST_CHAIN = 'Arc_Testnet' as const
export const SOURCE_CHAIN_ID = sepolia.id
export const DEST_CHAIN_ID = arcTestnet.id

/** Extra USDC (on Arc) on top of the shortfall for the gas of Approve and Fund (gas on Arc is USDC). */
export const GAS_BUFFER_RAW = 100_000n // 0.10 USDC
/** Added to the estimated fee in fallback mode, to absorb small fee movements. */
const FALLBACK_MARGIN_RAW = 20_000n // 0.02 USDC
/** Used in fallback mode when even the plain fee estimate is unavailable. */
const FALLBACK_UNKNOWN_FEE_RAW = 500_000n // 0.50 USDC
/** A signed quote closer than this to its expiry is treated as expired. */
export const QUOTE_MIN_REMAINING_MS = 20_000
/** Used when the quote carries no usable expiry timestamp. */
const QUOTE_DEFAULT_TTL_MS = 60_000

const SUPPORTED_CHAINS: readonly Chain[] = [arcTestnet, sepolia]

export type StepState = 'pending' | 'success' | 'error' | 'noop'

export interface StepEvent {
  name: string
  state: StepState
  txHash?: string
  explorerUrl?: string
  errorMessage?: string
}

export interface BridgeQuote {
  mode: 'source-fee' | 'fallback'
  fetchedAt: number
  /** Epoch milliseconds, or null for fallback quotes (no signed quote to expire). */
  expiresAt: number | null
  /** USDC the recipient is meant to receive on Arc (exact in source-fee mode, a target in fallback mode). */
  receive: bigint
  /** The `amount` handed to the SDK. */
  sendAmount: string
  /** Total USDC leaving the Sepolia wallet. */
  totalDebit: bigint
  feeTotal: bigint
  feeItems: { label: string; amount: bigint | null }[]
  gas: { name: string; token: string; chain: string; fee: string | null }[]
  /** Opaque signed quote, passed back to the SDK unchanged. Never logged or decoded. */
  signedQuote: string | null
  /** Why the fallback was used, shown to the user. */
  note: string | null
}

export interface BridgeOutcome {
  result: BridgeResult<string> | null
  /** Set when `bridge` threw instead of returning a result. */
  thrown: unknown
}

let kitPromise: Promise<AppKit> | null = null

async function getKit(): Promise<AppKit> {
  kitPromise ??= import('@circle-fin/app-kit').then((mod) => new mod.AppKit())
  return kitPromise
}

const isUnrecognizedChain = (error: unknown) => {
  const e = error as { code?: number; data?: { originalError?: { code?: number } } }
  return e?.code === 4902 || e?.data?.originalError?.code === 4902
}

/** Adds the chain to the wallet and retries when a switch fails with 4902 (unknown chain). */
function withAddChainFallback(provider: EIP1193Provider, chains: readonly Chain[]): EIP1193Provider {
  const send = provider.request.bind(provider) as (args: { method: string; params?: unknown }) => Promise<unknown>
  const request = (async (args: { method: string; params?: unknown }) => {
    try {
      return await send(args)
    } catch (error) {
      if (args.method !== 'wallet_switchEthereumChain' || !isUnrecognizedChain(error)) throw error
      const [{ chainId }] = args.params as [{ chainId: string }]
      const chain = chains.find((c) => c.id === Number(chainId))
      if (!chain) throw error
      await send({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: numberToHex(chain.id),
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
            blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : undefined,
          },
        ],
      })
      return send(args)
    }
  }) as EIP1193Provider['request']

  // A Proxy, not a spread: wallet providers are class instances.
  return new Proxy(provider, {
    get(target, prop) {
      if (prop === 'request') return request
      const value: unknown = Reflect.get(target, prop, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

/** Builds the SDK adapter from the connected wallet's own EIP-1193 provider. */
async function makeAdapter(provider: EIP1193Provider) {
  const { createViemAdapterFromProvider } = await import('@circle-fin/adapter-viem-v2')
  return createViemAdapterFromProvider({ provider: withAddChainFallback(provider, SUPPORTED_CHAINS) })
}

/** Parses a human-readable USDC string to 6-decimal raw units, rounding extra digits up. */
function toRaw(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined) return null
  try {
    return parseUsdc(value)
  } catch {
    const match = /^(\d+)(?:\.(\d*))?$/.exec(value.trim())
    if (!match) return null
    const fraction = match[2] ?? ''
    const base = parseUsdc(`${match[1]}.${fraction.slice(0, 6)}`)
    return /[1-9]/.test(fraction.slice(6)) ? base + 1n : base
  }
}

const FEE_LABELS: Record<string, string> = {
  FORWARD: 'Circle forwarding (mint on Arc)',
  PRE_FINALITY: 'Fast transfer fee',
  PROVIDER: 'CCTP protocol fee',
  FORWARDER: 'Circle forwarding (mint on Arc)',
}

function feeLabel(type: string): string {
  return FEE_LABELS[type.toUpperCase()] ?? type
}

function quoteExpiry(result: ReceiveExactEstimateResult, fetchedAt: number): number {
  const expiry = result.quoteExpiry
  if (expiry.mode === 'TIMESTAMP') return expiry.expiresAt * 1000
  if (expiry.blockEstimatedAt) return expiry.blockEstimatedAt * 1000
  return fetchedAt + QUOTE_DEFAULT_TTL_MS
}

function mapGas(gasFees: ReceiveExactEstimateResult['gasFees']): BridgeQuote['gas'] {
  return gasFees.map((entry) => ({
    name: entry.name,
    token: entry.token,
    chain: entry.blockchain,
    fee: entry.fees?.fee ?? null,
  }))
}

/**
 * Quotes bridging so that `receive` USDC arrives on Arc Testnet. Tries the source-fee quote
 * first. Any failure there falls back to bridging `receive` plus an estimated fee and margin.
 */
export async function getBridgeQuote(provider: EIP1193Provider, account: Address, receive: bigint): Promise<BridgeQuote> {
  const kit = await getKit()
  const adapter = await makeAdapter(provider)
  const amount = formatUsdc(receive)
  const to = { chain: DEST_CHAIN, recipientAddress: account, useForwarder: true } as const
  const from = { adapter, chain: SOURCE_CHAIN } as const

  let sourceFeeFailure = 'unknown error'
  try {
    const fetchedAt = Date.now()
    const estimate = await kit.estimateBridge({ from, to, amount, config: { feePayment: 'source' } })
    const feeTotal = toRaw(estimate.feeTotal)
    const totalDebit = toRaw(estimate.totalDebit)
    const received = toRaw(estimate.amountReceived)
    if (feeTotal === null || totalDebit === null || received === null) throw new Error('Incomplete source-fee quote')
    return {
      mode: 'source-fee',
      fetchedAt,
      expiresAt: quoteExpiry(estimate, fetchedAt),
      receive: received,
      sendAmount: amount,
      totalDebit,
      feeTotal,
      feeItems: estimate.feeItems.map((item) => ({ label: feeLabel(item.type), amount: toRaw(item.amount) })),
      gas: mapGas(estimate.gasFees),
      signedQuote: estimate.quote,
      note: null,
    }
  } catch (error) {
    sourceFeeFailure = error instanceof Error ? error.message : 'unknown error'
  }

  // Fallback: plain estimate, then bridge amount + fee + margin so the minted amount still covers `receive`.
  const fetchedAt = Date.now()
  let feeTotal = FALLBACK_UNKNOWN_FEE_RAW
  let feeItems: BridgeQuote['feeItems'] = [{ label: 'Estimated fees (fee estimate unavailable, using a safety buffer)', amount: feeTotal }]
  let gas: BridgeQuote['gas'] = []
  let feeKnown = false
  try {
    const plain = await kit.estimateBridge({ from, to, amount })
    const parts = plain.fees.map((fee) => ({ label: feeLabel(fee.type), amount: toRaw(fee.amount) }))
    gas = mapGas(plain.gasFees)
    if (parts.length > 0 && parts.every((part) => part.amount !== null)) {
      feeTotal = parts.reduce((sum, part) => sum + (part.amount ?? 0n), 0n) + FALLBACK_MARGIN_RAW
      feeItems = [...parts, { label: 'Safety margin', amount: FALLBACK_MARGIN_RAW }]
      feeKnown = true
    }
  } catch {
    // keep the safety buffer
  }

  const totalDebit = receive + feeTotal
  return {
    mode: 'fallback',
    fetchedAt,
    expiresAt: null,
    receive,
    sendAmount: formatUsdc(totalDebit),
    totalDebit,
    feeTotal,
    feeItems,
    gas,
    signedQuote: null,
    note:
      `The exact-amount quote was unavailable (${sourceFeeFailure}). ` +
      (feeKnown
        ? 'Bridging the amount plus the estimated fee and a small margin instead, so the amount arriving on Arc may differ slightly from the target.'
        : 'The fee estimate was unavailable too, so a safety buffer is added. The amount arriving on Arc may differ from the target.'),
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? (value as Record<string, unknown>)[key] : undefined
}

/** Reads a bridge step out of an SDK event payload without trusting its static type. */
export function readStepEvent(payload: unknown): StepEvent | null {
  const method = field(payload, 'method')
  if (typeof method !== 'string') return null
  if (method.includes('.') && !method.startsWith('bridge.')) return null
  const values = field(payload, 'values')
  const state = field(values, 'state')
  if (state !== 'pending' && state !== 'success' && state !== 'error' && state !== 'noop') return null
  const txHash = field(values, 'txHash')
  const explorerUrl = field(values, 'explorerUrl')
  const errorMessage = field(values, 'errorMessage')
  return {
    name: method.replace(/^bridge\./, ''),
    state,
    txHash: typeof txHash === 'string' ? txHash : undefined,
    explorerUrl: typeof explorerUrl === 'string' ? explorerUrl : undefined,
    errorMessage: typeof errorMessage === 'string' ? errorMessage : undefined,
  }
}

export function stepFromSdk(step: BridgeStep): StepEvent {
  return {
    name: step.name,
    state: step.state,
    txHash: step.txHash,
    explorerUrl: step.explorerUrl,
    errorMessage: step.errorMessage,
  }
}

/** Explorer link for a step: the SDK's own link, else one built from the chain the step runs on. */
export function stepExplorerUrl(step: StepEvent): string | null {
  if (step.explorerUrl) return step.explorerUrl
  if (!step.txHash) return null
  const chainId = step.name === 'mint' || step.name === 'forward' ? DEST_CHAIN_ID : SOURCE_CHAIN_ID
  return buildTxExplorerUrl(chainId, step.txHash)
}

async function withEvents<T>(kit: AppKit, onStep: (step: StepEvent) => void, run: () => Promise<T>): Promise<T> {
  const handler = (payload: unknown) => {
    const step = readStepEvent(payload)
    if (step) onStep(step)
  }
  // The SDK types the wildcard payload as a large union; the handler validates it at runtime instead.
  kit.on('*', handler)
  try {
    return await run()
  } finally {
    kit.off('*', handler)
  }
}

/**
 * Runs the bridge. Call this only from an explicit user click, with the wallet already on Sepolia.
 * Never throws: a thrown SDK error is returned in `thrown` so the caller keeps the step progress.
 */
export async function runBridge(
  provider: EIP1193Provider,
  account: Address,
  quote: BridgeQuote,
  onStep: (step: StepEvent) => void,
): Promise<BridgeOutcome> {
  const kit = await getKit()
  const adapter = await makeAdapter(provider)
  const from = { adapter, chain: SOURCE_CHAIN } as const
  const to = { chain: DEST_CHAIN, recipientAddress: account, useForwarder: true } as const
  try {
    const result = await withEvents(kit, onStep, () =>
      quote.mode === 'source-fee' && quote.signedQuote
        ? kit.bridge({ from, to, amount: quote.sendAmount, config: { feePayment: 'source' }, quote: quote.signedQuote })
        : kit.bridge({ from, to, amount: quote.sendAmount }),
    )
    return { result, thrown: null }
  } catch (error) {
    return { result: null, thrown: error }
  }
}

/** Resumes a bridge that failed after the burn, from the failed step. Never re-burns. */
export async function resumeBridge(
  provider: EIP1193Provider,
  previous: BridgeResult<string>,
  onStep: (step: StepEvent) => void,
): Promise<BridgeOutcome> {
  const kit = await getKit()
  const adapter = await makeAdapter(provider)
  try {
    const result = await withEvents(kit, onStep, () => kit.retryBridge(previous, { from: adapter }))
    return { result, thrown: null }
  } catch (error) {
    return { result: null, thrown: error }
  }
}

/** True when the error means the user dismissed the wallet prompt. */
export async function isUserCancellation(error: unknown): Promise<boolean> {
  const mod = await import('@circle-fin/app-kit')
  return mod.isUserCancellationError(error) || /user rejected|user denied/i.test(error instanceof Error ? error.message : '')
}

export function describeBridgeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message.length > 240 ? `${error.message.slice(0, 240)}…` : error.message
  return 'The bridge failed. Please try again.'
}
