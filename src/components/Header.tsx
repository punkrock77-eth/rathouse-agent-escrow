import { ConnectKitButton } from 'connectkit'
import { useAccount, useSwitchChain } from 'wagmi'
import { AlertTriangle, ShieldCheck, Wallet } from 'lucide-react'
import { TokenUSDC } from '@web3icons/react'
import { CHAIN_ID, CHAIN_NAME, FAUCET_URL } from '@/escrow/config'
import { fmtUsdc } from '@/escrow/format'
import { useUsdcAccount } from '@/escrow/hooks'

export function Header() {
  const { address, chainId, isConnected } = useAccount()
  const { switchChain, isPending } = useSwitchChain()
  const { balance } = useUsdcAccount(address)
  const wrongChain = isConnected && chainId !== CHAIN_ID

  return (
    <header className="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white">
            <ShieldCheck size={20} aria-hidden />
          </div>
          <div>
            <h1 className="display text-xl font-semibold leading-tight text-balance">Rathouse Agent Escrow</h1>
            <p className="text-xs text-muted">USDC escrow for hiring AI agents and freelancers</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-line bg-surface-strong px-3 py-1.5 text-xs font-semibold text-ink-2">
            {CHAIN_NAME} · testnet only
          </span>
          {isConnected && balance !== undefined ? (
            <span className="tabular inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-strong px-3 py-1.5 text-xs font-semibold text-ink-2">
              <TokenUSDC variant="branded" size={14} />
              {fmtUsdc(balance)} USDC
            </span>
          ) : null}
          <ConnectKitButton.Custom>
            {({ isConnected: connected, show, truncatedAddress }) => (
              <button type="button" onClick={show} className="btn btn-primary">
                <Wallet size={16} aria-hidden />
                {connected ? truncatedAddress : 'Connect wallet'}
              </button>
            )}
          </ConnectKitButton.Custom>
        </div>
      </div>

      {wrongChain ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0d6a4] bg-[#fdf1dc] px-4 py-3 text-sm text-warn"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertTriangle size={16} aria-hidden />
            Your wallet is on the wrong network. This app only works on {CHAIN_NAME}.
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isPending}
            onClick={() => switchChain({ chainId: CHAIN_ID })}
          >
            {isPending ? 'Switching…' : `Switch to ${CHAIN_NAME}`}
          </button>
        </div>
      ) : null}

      {isConnected && balance !== undefined && balance === 0n ? (
        <p className="mt-3 text-sm text-muted">
          Your wallet has no test USDC.{' '}
          <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
            Get Arc Testnet USDC from the Circle faucet
          </a>
          . Gas on Arc is paid in USDC too.
        </p>
      ) : null}
    </header>
  )
}
