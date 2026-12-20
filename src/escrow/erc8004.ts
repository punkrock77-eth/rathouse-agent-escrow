/**
 * Read-only ERC-8004 (Trustless Agents) identity and reputation lookup for a job's provider.
 *
 * Everything here is informational. It never signs, never sends a transaction, and never gates an
 * escrow action. Reads go straight to Arc Testnet whatever chain the wallet is on, and work with no
 * wallet connected.
 *
 * Facts about the deployed registries that shaped this module (checked against live Arc Testnet reads):
 * - The identity registry is not enumerable, so an address is resolved to agent ids from explorer
 *   transfer history (candidates only) and every candidate is verified with `ownerOf` onchain.
 * - `getSummary` reverts for the whole list if any single client entry reverts, so a large list falls
 *   back to chunked reads that isolate the failing clients instead of showing nothing.
 */
import { useQuery } from '@tanstack/react-query'
import { createPublicClient, formatUnits, http, parseAbi } from 'viem'
import type { Address } from 'viem'
import { arcTestnet } from 'viem/chains'
import { safeHttpUrl } from './format'

export const IDENTITY_REGISTRY: Address = '0x8004A818BFB912233c491871b3d84c89A494BD9e'
export const REPUTATION_REGISTRY: Address = '0x8004B663056A597Dffe9eCcC1965A193B7388713'

const identityAbi = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'function getAgentWallet(uint256 agentId) view returns (address)',
])

const reputationAbi = parseAbi([
  'function getClients(uint256 agentId) view returns (address[])',
  'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
])

/** Transfers are fetched newest first; at most this many agent ids are verified onchain. */
const MAX_CANDIDATES = 10
const EXPLORER_PAGE_SIZE = 50
const EXPLORER_TIMEOUT_MS = 8_000
/** Only the most recent feedback clients are summarized when an agent has more than this. */
export const MAX_FEEDBACK_CLIENTS = 500
const SUMMARY_CHUNK = 25
const MAX_BISECT_ROUNDS = 8
const GATEWAY = 'https://ipfs.io/ipfs/'
const ZERO = /^0x0{40}$/i

const reader = createPublicClient({
  chain: arcTestnet,
  transport: http(undefined, { timeout: 10_000, retryCount: 1 }),
  batch: { multicall: true },
})

export type UriInfo =
  | { kind: 'link'; href: string; label: string; note: string | null }
  | { kind: 'text'; text: string; note: string }

export type Reputation =
  | { kind: 'none' }
  | { kind: 'unavailable' }
  | {
      kind: 'summary'
      /** Number of non-revoked feedback entries counted by the registry. */
      feedbackCount: bigint
      /** The registry's aggregate value, already scaled by its decimals. */
      average: string
      clientsTotal: number
      clientsConsidered: number
      /** Clients whose feedback could not be read (they make the registry call revert). */
      skippedClients: number
      /** True when the figure was combined from several registry calls. */
      approximate: boolean
    }

export interface FoundIdentity {
  /** What `balanceOf` reports for the provider. */
  balance: bigint
  agentId: bigint
  /** Agent ids confirmed onchain as owned by the provider. */
  verifiedCount: number
  uri: UriInfo | null
  /** Set only when the registry's agent wallet differs from the provider. */
  agentWallet: Address | null
  reputation: Reputation
}

export type ProviderIdentity =
  | { status: 'none' }
  | { status: 'partial'; balance: bigint }
  | ({ status: 'found' } & FoundIdentity)

export type ProviderIdentityState = { status: 'loading' } | { status: 'error' } | ProviderIdentity

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? (value as Record<string, unknown>)[key] : undefined
}

function truncate(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Classifies an agent URI for display. The content behind it is never fetched into the page. */
export function describeUri(uri: string): UriInfo | null {
  const value = uri.trim()
  if (!value) return null

  if (/^https?:\/\//i.test(value)) {
    const href = safeHttpUrl(value)
    const url = href ? new URL(href) : null
    if (href && url && !url.username && !url.password) return { kind: 'link', href, label: truncate(value), note: null }
    return { kind: 'text', text: truncate(value), note: 'Not shown as a link because the URL is not safe to open.' }
  }

  const ipfs = /^ipfs:\/\/(.+)$/i.exec(value)
  if (ipfs) {
    const path = ipfs[1]
    if (/^[A-Za-z0-9]{10,128}(\/[A-Za-z0-9._~-]{1,128}){0,4}$/.test(path) && !path.includes('..')) {
      return { kind: 'link', href: `${GATEWAY}${path}`, label: truncate(value), note: 'Opens through the public ipfs.io gateway.' }
    }
    return { kind: 'text', text: truncate(value), note: 'Not shown as a link because the IPFS path is unusual.' }
  }

  if (/^data:/i.test(value)) {
    return { kind: 'text', text: truncate(value, 60), note: 'Data stored onchain in the URI. It is not loaded here.' }
  }

  return { kind: 'text', text: truncate(value), note: 'Unrecognized URI format. It is not loaded here.' }
}

/** Candidate agent ids the provider received, newest first. Null when the explorer is unavailable. */
async function fetchCandidateIds(provider: Address): Promise<bigint[] | null> {
  const query = new URLSearchParams({
    module: 'account',
    action: 'tokennfttx',
    address: provider,
    contractaddress: IDENTITY_REGISTRY,
    page: '1',
    offset: String(EXPLORER_PAGE_SIZE),
    sort: 'desc',
  })
  const apiUrl = arcTestnet.blockExplorers.default.apiUrl
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), EXPLORER_TIMEOUT_MS)
  try {
    const response = await fetch(`${apiUrl}?${query.toString()}`, { signal: controller.signal, headers: { accept: 'application/json' } })
    if (!response.ok) return null
    const body: unknown = await response.json()
    const rows = field(body, 'result')
    if (!Array.isArray(rows)) return null

    const seen = new Set<string>()
    const ids: bigint[] = []
    for (const row of rows as unknown[]) {
      const contract = field(row, 'contractAddress')
      const to = field(row, 'to')
      const tokenId = field(row, 'tokenID')
      if (typeof contract !== 'string' || typeof to !== 'string' || typeof tokenId !== 'string') continue
      if (!same(contract, IDENTITY_REGISTRY) || !same(to, provider) || !/^\d{1,30}$/.test(tokenId)) continue
      if (seen.has(tokenId)) continue
      seen.add(tokenId)
      ids.push(BigInt(tokenId))
      if (ids.length >= MAX_CANDIDATES) break
    }
    return ids
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

/** Keeps only candidates whose onchain owner is the provider. Explorer data is never trusted on its own. */
async function verifyOwned(ids: bigint[], provider: Address): Promise<bigint[]> {
  if (ids.length === 0) return []
  const owners = await reader.multicall({
    allowFailure: true,
    contracts: ids.map((agentId) => ({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'ownerOf' as const, args: [agentId] as const })),
  })
  return ids.filter((_, index) => {
    const entry = owners[index]
    return entry.status === 'success' && same(entry.result, provider)
  })
}

interface SummaryPart {
  count: bigint
  value: bigint
  decimals: number
}

async function readSummaryChunked(agentId: bigint, clients: Address[]) {
  const parts: SummaryPart[] = []
  let skipped = 0
  let pending: Address[][] = []
  for (let i = 0; i < clients.length; i += SUMMARY_CHUNK) pending.push(clients.slice(i, i + SUMMARY_CHUNK))

  for (let round = 0; round < MAX_BISECT_ROUNDS && pending.length > 0; round++) {
    const results = await reader.multicall({
      allowFailure: true,
      contracts: pending.map((list) => ({
        address: REPUTATION_REGISTRY,
        abi: reputationAbi,
        functionName: 'getSummary' as const,
        args: [agentId, list, '', ''] as const,
      })),
    })
    const next: Address[][] = []
    results.forEach((entry, index) => {
      const list = pending[index]
      if (entry.status === 'success') {
        const [count, value, decimals] = entry.result
        parts.push({ count, value, decimals })
      } else if (list.length === 1) {
        skipped += 1
      } else {
        const middle = Math.ceil(list.length / 2)
        next.push(list.slice(0, middle), list.slice(middle))
      }
    })
    pending = next
  }
  // Anything still unresolved after the last round is reported as skipped rather than guessed.
  skipped += pending.reduce((total, list) => total + list.length, 0)
  return { parts, skipped }
}

/** Count-weighted average of several `getSummary` results, after aligning their decimals. */
function combine(parts: SummaryPart[]): { count: bigint; value: bigint; decimals: number } {
  const live = parts.filter((part) => part.count > 0n)
  if (live.length === 0) return { count: 0n, value: 0n, decimals: 0 }
  const decimals = Math.max(...live.map((part) => part.decimals))
  let count = 0n
  let weighted = 0n
  for (const part of live) {
    count += part.count
    weighted += part.count * part.value * 10n ** BigInt(decimals - part.decimals)
  }
  return { count, value: weighted / count, decimals }
}

async function readReputation(agentId: bigint): Promise<Reputation> {
  const clients = [...(await reader.readContract({ address: REPUTATION_REGISTRY, abi: reputationAbi, functionName: 'getClients', args: [agentId] }))]
  if (clients.length === 0) return { kind: 'none' }

  const considered = clients.length > MAX_FEEDBACK_CLIENTS ? clients.slice(-MAX_FEEDBACK_CLIENTS) : clients
  let total: { count: bigint; value: bigint; decimals: number }
  let skippedClients = 0
  let approximate = false

  try {
    const [count, value, decimals] = await reader.readContract({
      address: REPUTATION_REGISTRY,
      abi: reputationAbi,
      functionName: 'getSummary',
      args: [agentId, considered, '', ''],
    })
    total = { count, value, decimals }
  } catch {
    const { parts, skipped } = await readSummaryChunked(agentId, considered)
    if (parts.length === 0) return { kind: 'unavailable' }
    total = combine(parts)
    skippedClients = skipped
    approximate = parts.length > 1
  }

  if (total.count === 0n) return { kind: 'none' }
  return {
    kind: 'summary',
    feedbackCount: total.count,
    average: formatUnits(total.value, total.decimals),
    clientsTotal: clients.length,
    clientsConsidered: considered.length,
    skippedClients,
    approximate,
  }
}

async function readOptional<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch {
    return null
  }
}

/**
 * Resolves a provider's ERC-8004 identity. Throws only when the `balanceOf` read itself fails, so
 * every other problem degrades to a partial or reduced result instead of an error.
 */
export async function fetchProviderIdentity(provider: Address): Promise<ProviderIdentity> {
  const balance = await reader.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'balanceOf', args: [provider] })
  if (balance === 0n) return { status: 'none' }

  const candidates = await fetchCandidateIds(provider)
  const verified = candidates ? await readOptional(() => verifyOwned(candidates, provider)) : null
  if (!verified || verified.length === 0) return { status: 'partial', balance }

  const agentId = verified[0]
  const [uriRaw, walletRaw, reputation] = await Promise.all([
    readOptional(() => reader.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'tokenURI', args: [agentId] })),
    readOptional(() => reader.readContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: 'getAgentWallet', args: [agentId] })),
    readOptional(() => readReputation(agentId)),
  ])

  return {
    status: 'found',
    balance,
    agentId,
    verifiedCount: verified.length,
    uri: uriRaw ? describeUri(uriRaw) : null,
    agentWallet: walletRaw && !ZERO.test(walletRaw) && !same(walletRaw, provider) ? walletRaw : null,
    reputation: reputation ?? { kind: 'unavailable' },
  }
}

/**
 * Cached per provider address and read once: no polling, five minute freshness, no refetch on focus.
 * Never throws into the UI. Failures surface as the `error` state.
 */
export function useProviderReputation(provider: Address): ProviderIdentityState {
  const query = useQuery({
    queryKey: ['erc8004', 'provider', provider.toLowerCase()],
    queryFn: () => fetchProviderIdentity(provider),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  if (query.data) return query.data
  if (query.isError) return { status: 'error' }
  return { status: 'loading' }
}
