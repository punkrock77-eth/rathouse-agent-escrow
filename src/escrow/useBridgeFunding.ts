import { useCallback, useRef, useState } from 'react'
import { useAccount, useSwitchChain } from 'wagmi'
import { useQueryClient } from '@tanstack/react-query'
import type { EIP1193Provider } from 'viem'
import type { BridgeResult } from '@circle-fin/app-kit'
import { toast } from 'sonner'
import {
  DEST_CHAIN_ID,
  SOURCE_CHAIN_ID,
  describeBridgeError,
  getBridgeQuote,
  isUserCancellation,
  resumeBridge,
  runBridge,
  stepFromSdk,
  type BridgeOutcome,
  type BridgeQuote,
  type StepEvent,
} from './bridge'

export type BridgePhase = 'idle' | 'quoting' | 'ready' | 'switching' | 'bridging' | 'success' | 'failed'

export interface BridgeFailure {
  message: string
  failedStep: StepEvent | null
  /** True once the burn confirmed on Sepolia. The funds are in transit and must never be burned twice. */
  burnConfirmed: boolean
  /** The SDK result, needed to resume without re-burning. Null when the SDK threw before returning one. */
  result: BridgeResult<string> | null
}

function mergeStep(steps: StepEvent[], next: StepEvent): StepEvent[] {
  const index = steps.findIndex((step) => step.name === next.name)
  if (index === -1) return [...steps, next]
  const merged = [...steps]
  merged[index] = { ...merged[index], ...next, txHash: next.txHash ?? merged[index].txHash, explorerUrl: next.explorerUrl ?? merged[index].explorerUrl }
  return merged
}

/**
 * Drives crosschain funding. Every fund-moving call (`bridge`, `resume`) is triggered by an explicit
 * user click on the caller's button. Nothing here approves or funds the escrow.
 */
export function useBridgeFunding() {
  const { address, chainId, connector } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const queryClient = useQueryClient()

  const [phase, setPhase] = useState<BridgePhase>('idle')
  const [quote, setQuote] = useState<BridgeQuote | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [steps, setSteps] = useState<StepEvent[]>([])
  const [failure, setFailure] = useState<BridgeFailure | null>(null)
  const stepsRef = useRef<StepEvent[]>([])

  const pushStep = useCallback((step: StepEvent) => {
    stepsRef.current = mergeStep(stepsRef.current, step)
    setSteps(stepsRef.current)
  }, [])

  const getProvider = useCallback(async (): Promise<EIP1193Provider> => {
    if (!connector) throw new Error('Connect your wallet first.')
    // The adapter signs with the same account the user connected, through its own EIP-1193 provider.
    return (await connector.getProvider()) as EIP1193Provider
  }, [connector])

  const clearQuote = useCallback(() => {
    setQuote(null)
    setQuoteError(null)
    setPhase((current) => (current === 'ready' || current === 'idle' ? 'idle' : current))
  }, [])

  const requestQuote = useCallback(
    async (receive: bigint) => {
      if (!address) {
        setQuoteError('Connect your wallet first.')
        return
      }
      setPhase('quoting')
      setQuote(null)
      setQuoteError(null)
      try {
        const provider = await getProvider()
        const next = await getBridgeQuote(provider, address, receive)
        setQuote(next)
        setPhase('ready')
      } catch (error) {
        setQuoteError(describeBridgeError(error))
        setPhase('idle')
      }
    },
    [address, getProvider],
  )

  const finish = useCallback(
    async (outcome: BridgeOutcome) => {
      const { result, thrown } = outcome
      if (result) {
        for (const step of result.steps) pushStep(stepFromSdk(step))
      }

      // Hand the wallet back to Arc Testnet whatever happened, so the escrow flow continues there.
      try {
        await switchChainAsync({ chainId: DEST_CHAIN_ID })
      } catch {
        // The header offers a switch button if this fails.
      }
      await queryClient.invalidateQueries()

      if (result && result.state === 'success') {
        setPhase('success')
        setFailure(null)
        toast.success('USDC arrived on Arc Testnet')
        return
      }

      const all = stepsRef.current
      const failedStep = all.find((step) => step.state === 'error') ?? null
      const burnConfirmed = all.some((step) => step.name === 'burn' && step.state === 'success')

      if (thrown && !burnConfirmed && (await isUserCancellation(thrown))) {
        // Cancelled in the wallet before anything was burned: nothing to recover.
        setFailure(null)
        setSteps([])
        stepsRef.current = []
        setPhase('ready')
        return
      }

      setFailure({
        message: failedStep?.errorMessage ?? (thrown ? describeBridgeError(thrown) : 'The bridge did not complete.'),
        failedStep,
        burnConfirmed,
        result,
      })
      setPhase('failed')
    },
    [pushStep, queryClient, switchChainAsync],
  )

  /** Starts the transfer. Must be called from the user's click on the Bridge button. */
  const bridge = useCallback(async () => {
    if (!address || !quote) return
    stepsRef.current = []
    setSteps([])
    setFailure(null)
    try {
      const provider = await getProvider()
      setPhase('switching')
      if (chainId !== SOURCE_CHAIN_ID) await switchChainAsync({ chainId: SOURCE_CHAIN_ID })
      setPhase('bridging')
      await finish(await runBridge(provider, address, quote, pushStep))
    } catch (error) {
      // Wallet refused to switch to Sepolia, or the provider was unavailable. No transaction was sent.
      setFailure({ message: describeBridgeError(error), failedStep: null, burnConfirmed: false, result: null })
      setPhase('failed')
    }
  }, [address, chainId, finish, getProvider, pushStep, quote, switchChainAsync])

  /** Resumes after a burn that already succeeded. Never starts a new burn. */
  const resume = useCallback(async () => {
    if (!failure?.result || !failure.burnConfirmed) return
    const previous = failure.result
    setFailure(null)
    try {
      const provider = await getProvider()
      setPhase('switching')
      if (chainId !== SOURCE_CHAIN_ID) await switchChainAsync({ chainId: SOURCE_CHAIN_ID })
      setPhase('bridging')
      await finish(await resumeBridge(provider, previous, pushStep))
    } catch (error) {
      setFailure({ message: describeBridgeError(error), failedStep: null, burnConfirmed: true, result: previous })
      setPhase('failed')
    }
  }, [chainId, failure, finish, getProvider, pushStep, switchChainAsync])

  /** Drops the failed attempt and returns to the quote step. Only safe when no burn was confirmed. */
  const startOver = useCallback(() => {
    stepsRef.current = []
    setSteps([])
    setFailure(null)
    setQuote(null)
    setQuoteError(null)
    setPhase('idle')
  }, [])

  const refreshBalances = useCallback(() => queryClient.invalidateQueries(), [queryClient])

  const busy = phase === 'quoting' || phase === 'switching' || phase === 'bridging'
  return { phase, busy, quote, quoteError, steps, failure, requestQuote, clearQuote, bridge, resume, startOver, refreshBalances }
}
