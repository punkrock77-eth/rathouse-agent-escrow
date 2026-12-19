import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAccount, usePublicClient, useReadContract, useReadContracts, useSwitchChain, useWriteContract } from 'wagmi'
import { useQueryClient } from '@tanstack/react-query'
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, erc20Abi } from 'viem'
import type { Address, Hash, TransactionReceipt } from 'viem'
import { toast } from 'sonner'
import { escrowAbi } from './abi'
import { CHAIN_ID, ESCROW_ADDRESS, USDC_ADDRESS } from './config'
import type { Job } from './types'

const REFRESH_MS = 10_000
/** Only the newest jobs are loaded in the list to keep one multicall per refresh. */
const MAX_JOBS = 100

/** Current unix time in seconds, refreshed on an interval. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

export interface JobsResult {
  jobs: Job[]
  total: number
  isLoading: boolean
  isError: boolean
}

/** Reads the newest jobs straight from the deployed contract, newest first. */
export function useJobs(): JobsResult {
  const count = useReadContract({
    address: ESCROW_ADDRESS,
    abi: escrowAbi,
    functionName: 'jobCount',
    chainId: CHAIN_ID,
    query: { refetchInterval: REFRESH_MS },
  })
  const total = count.data !== undefined ? Number(count.data) : 0

  const ids = useMemo(() => {
    const first = Math.max(1, total - MAX_JOBS + 1)
    const out: bigint[] = []
    for (let i = total; i >= first; i--) out.push(BigInt(i))
    return out
  }, [total])

  const jobsQuery = useReadContracts({
    contracts: ids.map((id) => ({
      address: ESCROW_ADDRESS,
      abi: escrowAbi,
      functionName: 'getJob' as const,
      args: [id] as const,
      chainId: CHAIN_ID,
    })),
    query: { enabled: ids.length > 0, refetchInterval: REFRESH_MS },
  })

  const jobs = useMemo<Job[]>(() => {
    const results = jobsQuery.data ?? []
    return results.flatMap((entry, index) => {
      if (entry.status !== 'success') return []
      const j = entry.result
      return [
        {
          id: ids[index],
          client: j.client,
          provider: j.provider,
          evaluator: j.evaluator,
          deadline: BigInt(j.deadline),
          submittedAt: BigInt(j.submittedAt),
          status: Number(j.status),
          amount: j.amount,
          specHash: j.specHash,
          deliverableHash: j.deliverableHash,
          title: j.title,
          deliverableUrl: j.deliverableUrl,
        },
      ]
    })
  }, [jobsQuery.data, ids])

  return {
    jobs,
    total,
    isLoading: count.isLoading || (ids.length > 0 && jobsQuery.isLoading),
    isError: count.isError || jobsQuery.isError,
  }
}

/** The connected wallet's USDC balance and its allowance to the escrow (ERC-20 view, 6 decimals). */
export function useUsdcAccount(account?: Address) {
  const balance = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: account ? [account] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!account, refetchInterval: REFRESH_MS },
  })
  const allowance = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'allowance',
    args: account ? [account, ESCROW_ADDRESS] : undefined,
    chainId: CHAIN_ID,
    query: { enabled: !!account, refetchInterval: REFRESH_MS },
  })
  return { balance: balance.data, allowance: allowance.data, isLoading: balance.isLoading || allowance.isLoading }
}

/** Address entitled to claim a deferred payout for this job (zero address when none). */
export function usePendingPayee(jobId: bigint) {
  return useReadContract({
    address: ESCROW_ADDRESS,
    abi: escrowAbi,
    functionName: 'pendingPayee',
    args: [jobId],
    chainId: CHAIN_ID,
    query: { refetchInterval: REFRESH_MS },
  })
}

const REVERT_TEXT: Record<string, string> = {
  NotClient: 'Only the client of this job can do that.',
  NotProvider: 'Only the provider of this job can do that.',
  NotEvaluator: 'Only the evaluator of this job can do that.',
  InvalidStatus: 'The job is not in a status that allows this action.',
  DeadlinePassed: 'The job deadline has passed.',
  ReviewWindowClosed: 'The evaluator review window has closed.',
  NotReclaimable: 'This job cannot be reclaimed yet.',
  ReceivedAmountMismatch: 'The escrow did not receive the exact USDC amount.',
  InvalidTitle: 'The title must be 1 to 80 bytes.',
  InvalidSpecHash: 'The spec hash cannot be empty.',
  InvalidProvider: 'The provider must be a non-zero address different from the client.',
  InvalidEvaluator: 'The evaluator must be a non-zero address different from the client and provider.',
  InvalidAmount: 'The amount must be greater than zero.',
  InvalidDeadline: 'The deadline must be in the future.',
  InvalidUrl: 'The deliverable URL must be 1 to 256 bytes.',
  InvalidContentHash: 'The deliverable content hash cannot be empty.',
  NoPendingPayout: 'There is no pending payout for this wallet.',
  InvalidRecipient: 'The recipient cannot be the zero address.',
  JobNotFound: 'That job does not exist.',
}

/** Returns user-facing text for a failed transaction, or null when the user simply cancelled. */
export function describeError(error: unknown): string | null {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return null
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName
      if (name && REVERT_TEXT[name]) return REVERT_TEXT[name]
    }
    if (/user rejected|user denied/i.test(error.shortMessage)) return null
    return error.shortMessage
  }
  if (error instanceof Error) return /user rejected|user denied/i.test(error.message) ? null : error.message
  return 'Something went wrong. Please try again.'
}

export type TxState =
  | { phase: 'idle' }
  | { phase: 'wallet'; label: string }
  | { phase: 'confirming'; label: string; hash: Hash }
  | { phase: 'success'; label: string; hash: Hash }
  | { phase: 'error'; label: string; message: string; hash?: Hash }

/** Sends one wallet transaction, waits for its receipt, and refreshes all onchain reads. */
export function useEscrowTx() {
  const { address, chainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const { writeContractAsync } = useWriteContract()
  const publicClient = usePublicClient({ chainId: CHAIN_ID })
  const queryClient = useQueryClient()
  const [state, setState] = useState<TxState>({ phase: 'idle' })

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  const run = useCallback(
    async (
      label: string,
      send: (write: typeof writeContractAsync) => Promise<Hash>,
    ): Promise<TransactionReceipt | undefined> => {
      if (!address) {
        setState({ phase: 'error', label, message: 'Connect your wallet first.' })
        return undefined
      }
      if (!publicClient) {
        setState({ phase: 'error', label, message: 'The Arc Testnet RPC is unavailable. Try again shortly.' })
        return undefined
      }
      let hash: Hash | undefined
      try {
        setState({ phase: 'wallet', label })
        if (chainId !== CHAIN_ID) await switchChainAsync({ chainId: CHAIN_ID })
        hash = await send(writeContractAsync)
        setState({ phase: 'confirming', label, hash })
        const receipt = await publicClient.waitForTransactionReceipt({ hash })
        if (receipt.status !== 'success') throw new Error('The transaction reverted onchain.')
        await queryClient.invalidateQueries()
        setState({ phase: 'success', label, hash })
        toast.success(`${label}: confirmed`)
        return receipt
      } catch (error) {
        const message = describeError(error)
        if (message === null) setState({ phase: 'idle' })
        else setState({ phase: 'error', label, message, hash })
        return undefined
      }
    },
    [address, chainId, publicClient, queryClient, switchChainAsync, writeContractAsync],
  )

  const busy = state.phase === 'wallet' || state.phase === 'confirming'
  return { state, run, reset, busy }
}
