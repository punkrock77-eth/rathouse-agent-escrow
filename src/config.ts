/**
 * wagmi configuration
 * Built with Arc Studio — https://studio.arc.io
 */

import { http, createConfig } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import { arcTestnet, sepolia } from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { getChain } from './onchain-facts'
import { registerChain } from './tracing'

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arcTestnet.id, arcTestnet.rpcUrls.default.http[0])

// Ethereum Sepolia is only used as the source chain when bridging test USDC to Arc Testnet.
const sepoliaRpc = getChain(sepolia.id)?.rpcUrls[0] ?? sepolia.rpcUrls.default.http[0]
registerChain(sepolia.id, sepoliaRpc)

export const config = createConfig({
  // Arc Testnet stays first, so it remains the default chain.
  chains: [arcTestnet, sepolia, mainnet], // mainnet needed for ENS resolution
  connectors: [injected()],
  transports: {
    [arcTestnet.id]: http(),
    [sepolia.id]: http(sepoliaRpc),
    [mainnet.id]: http(), // ENS resolution uses mainnet
  },
})
