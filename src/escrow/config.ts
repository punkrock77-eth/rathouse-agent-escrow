/**
 * Single place for deployment configuration of Rathouse Agent Escrow.
 * Arc Testnet only. Never point this at mainnet.
 */
import type { Address, Hex } from 'viem'
import { buildAddressExplorerUrl, buildTxExplorerUrl, getUsdc, requireChain } from '@/onchain-facts'
import { usdcDecimalsFor } from '@/onchain-money'

/** Arc Testnet chain id. */
export const CHAIN_ID = 5042002 as const

/** Deployed RathouseAgentEscrow contract on Arc Testnet. */
export const ESCROW_ADDRESS: Address = '0x5148f7cd59205d40fd1db56311cfb42675b1f2ca'

/** Transaction that deployed the escrow contract. */
export const ESCROW_DEPLOY_TX: Hex = '0x4dba026946daf7b0b1bc78e55512e584352a186f370bafd7e4ac4975bd145152'

const usdcFact = getUsdc(CHAIN_ID)
if (!usdcFact) {
  throw new Error('USDC is not registered for Arc Testnet')
}

/** USDC token used by the escrow (the escrow reads the same address as an immutable). */
export const USDC_ADDRESS: Address = usdcFact.address as Address
export const USDC_DECIMALS = usdcDecimalsFor(CHAIN_ID)

export const CHAIN_NAME = requireChain(CHAIN_ID).name

/** Seconds the evaluator has to decide after a submission (mirrors the contract constant). */
export const REVIEW_WINDOW_SECONDS = 7 * 24 * 60 * 60

export const MAX_TITLE_BYTES = 80
export const MAX_URL_BYTES = 256

export const FAUCET_URL = 'https://faucet.circle.com'

export const escrowExplorerUrl = buildAddressExplorerUrl(CHAIN_ID, ESCROW_ADDRESS)
export const usdcExplorerUrl = buildAddressExplorerUrl(CHAIN_ID, USDC_ADDRESS)
export const deployTxExplorerUrl = buildTxExplorerUrl(CHAIN_ID, ESCROW_DEPLOY_TX)
export const addressUrl = (address: string) => buildAddressExplorerUrl(CHAIN_ID, address)
export const txUrl = (hash: string) => buildTxExplorerUrl(CHAIN_ID, hash)
