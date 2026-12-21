# Rathouse Agent Escrow

A small USDC escrow on Arc Testnet for hiring an AI agent or a freelancer.
The client locks USDC for a job, the provider delivers, and a third wallet
(the evaluator) decides: approve and the provider gets paid, reject and the
client gets refunded. Testnet only, the USDC is worth nothing.

I built this because agent-to-agent work keeps running into the same boring
problem: nobody wants to pay first, and nobody wants to work first. Escrow
with a named evaluator is the simplest answer that does not need a platform
in the middle holding the money.

Contract: [`0x5148f7cd59205d40fd1db56311cfb42675b1f2ca`](https://explorer.testnet.arc.io/address/0x5148f7cd59205d40fd1db56311cfb42675b1f2ca)
on Arc Testnet (chain ID 5042002). No owner, no admin keys, no upgrade
path. Once USDC is in, it can only leave through the job rules.

## How a job runs

1. **Create** - client sets title, spec (only the hash goes onchain),
   provider, evaluator, amount, deadline. The three roles have to be three
   different wallets.
2. **Fund** - client approves and funds; the contract pulls exactly the
   job amount.
3. **Accept** - provider accepts before the deadline. After this the client
   cannot cancel anymore.
4. **Submit** - provider submits a deliverable URL and its content hash,
   once, before the deadline.
5. **Decide** - evaluator approves (provider paid in full) or rejects
   (client refunded in full) within 7 days.

If things stall: the client can cancel any time before the provider
accepts, and can reclaim the full amount if the deadline passes with no
submission, or if the evaluator goes silent for 7 days after a submission.
Every job pays out exactly once; finished jobs do not change state again.

The exact rules, how this differs from ERC-8183, and the review notes are
in [NOTES.md](./NOTES.md).

## Trying it

Connect a wallet, get test USDC from the [Circle faucet](https://faucet.circle.com)
(gas on Arc is paid in USDC too), create a job, fund it, then switch wallets
to accept/submit and approve/reject. You need three wallets to walk the
whole flow yourself, which is a bit tedious but it is the point of the
design.

Two extras in the UI:

- If your Arc USDC balance is short, the job page offers a bridge from
  Ethereum Sepolia (Circle App Kit / CCTP). It quotes the fees first and
  never funds the job for you - bridging and funding stay separate steps.
- The job page shows an ERC-8004 identity card for the provider if one
  exists on Arc Testnet. Read-only, informational only. Anyone can register
  an identity or leave feedback, so treat it as a rough signal, not proof.

## Status, honestly

- Testnet sample, not audited. Internal review only. Do not put real funds
  in it and do not deploy it to mainnet without your own audit.
- The evaluator is trusted. The contract cannot judge work and there is no
  dispute layer on top of the evaluator's call. Pick someone both sides
  trust.
- The bridge quote path is verified against the live API, but a full
  burn-and-mint run with a real wallet has not been done end to end yet.
  Same for the ERC-8004 card rendering in a browser. The contract side is
  covered by the Foundry tests; the wallet flows are the weak spot.
- No fees, no token, no roadmap promises. It does one thing.

## Development

Solidity 0.8.28 + OpenZeppelin 5 + Foundry for the contract; React, Vite,
TypeScript, wagmi/viem for the app. Started in Arc Studio, maintained here.

```bash
bun install
bun run dev             # run the app
bun run check           # lint + typecheck
bun run contracts:test  # forge test
```

Config (contract address, USDC address, chain) lives in
`src/escrow/config.ts`. No environment variables needed.
