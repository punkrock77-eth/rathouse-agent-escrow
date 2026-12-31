# Rathouse Agent Escrow

A USDC escrow on Arc Testnet for hiring AI agents and freelancers. A client locks USDC for a job, a provider delivers, and an independent evaluator approves (the provider is paid) or rejects (the client is refunded). Testnet only: test USDC has no value.

Built with [Arc Studio](https://studio.arc.io)

## Live deployment (Arc Testnet)

| Item | Value |
| --- | --- |
| Network | Arc Testnet, chain ID 5042002 |
| Escrow contract | [`0x5148f7cd59205d40fd1db56311cfb42675b1f2ca`](https://explorer.testnet.arc.io/address/0x5148f7cd59205d40fd1db56311cfb42675b1f2ca) |
| Deployment transaction | [`0x4dba0269…bd145152`](https://explorer.testnet.arc.io/tx/0x4dba026946daf7b0b1bc78e55512e584352a186f370bafd7e4ac4975bd145152) |
| USDC token | [`0x3600000000000000000000000000000000000000`](https://explorer.testnet.arc.io/address/0x3600000000000000000000000000000000000000) (6 decimals) |

The contract has no owner, no admin and no upgrade path. Nobody can move escrowed funds except through the job rules below.

## How a job works

1. **Create.** The client sets a title, a spec (only its hash is stored onchain), the provider, the evaluator, the USDC amount and a deadline. The three roles must be three different wallets. No money moves yet.
2. **Fund.** The client approves the USDC amount and funds the job. The contract pulls exactly that amount.
3. **Accept.** The provider accepts before the deadline. After this the client can no longer cancel.
4. **Submit.** The provider submits a deliverable URL and its content hash, once, before the deadline.
5. **Decide.** The evaluator approves (the full amount goes to the provider) or rejects (the full amount goes back to the client) within 7 days.

Other exits:

- **Cancel:** the client can cancel before funding, or after funding until the provider accepts. Any escrow is refunded.
- **Reclaim:** the client can take the full amount back after the deadline if nothing was submitted, or if the evaluator stays silent for 7 days after a submission.

Each job's funds leave the contract exactly once. Finished jobs (Completed, Rejected, Cancelled, Reclaimed) cannot change again.

See [NOTES.md](./NOTES.md) for the exact rules, how this differs from ERC-8183, the review summary, test results and known limitations.

## Status, honestly

- Testnet only, not externally audited. The evaluator is a trusted wallet, not a dispute-resolution system.
- **Do not send USDC directly to the contract.** Only `fundJob` credits a job. A direct transfer is surplus the contract cannot return: there is no owner, sweep or rescue function, so it stays locked. It cannot be taken by any job either — every payout is exactly a funded job's amount.
- Deadline boundaries are asymmetric by design: funding needs `now < deadline`, accepting/submitting are allowed up to and including the deadline, reclaiming needs `now > deadline`.
- If a payout transfer fails (for example the payee is blocklisted by the token issuer), the amount becomes a credit only that payee can collect with `claimPayout`. The job is already final at that point; the credit can be claimed once, to any address the payee chooses.

## Using the app

1. Open the app and connect a wallet. It switches you to Arc Testnet if needed.
2. Get test USDC from the [Circle faucet](https://faucet.circle.com). Gas on Arc is paid in USDC too.
3. Click **New job** and fill in the form. You become the client.
4. Select the job, then **Approve** and **Fund** it.
5. Switch to the provider wallet to **Accept** and **Submit**, then to the evaluator wallet to **Approve** or **Reject**.

The job detail only shows the actions your connected wallet can take, and disabled actions explain why. You can also verify a spec text or a downloaded file against the hashes stored onchain; hashing happens locally in your browser.

### Not enough USDC on Arc? Bridge from Ethereum Sepolia

When you are the client and your Arc Testnet USDC balance is below the job amount, the job shows a **Bridge USDC from Ethereum Sepolia** panel:

1. It shows the job amount, your Arc balance, the shortfall and your live Ethereum Sepolia USDC balance. The bridge amount defaults to the shortfall plus a small buffer for Arc gas (gas on Arc is paid in USDC). You can edit it.
2. Click **Get quote** to see the exact amount you will receive on Arc, the itemized fees (paid on Ethereum Sepolia) and the total that leaves your Sepolia wallet.
3. Click **Bridge**. Your wallet switches to Ethereum Sepolia and asks you to confirm an approval and a burn. Circle then attests the burn and mints on Arc for you. Each step shows its status and a link to the transaction.
4. When it finishes, your wallet switches back to Arc and your balance refreshes. Bridging never funds the job: click **Approve** and **Fund** yourself afterwards.

You need test USDC and a little test ETH (for gas) on Ethereum Sepolia. If a bridge fails after the burn, the panel tells you the funds are in transit and offers to resume instead of burning again. This is testnet only.

### Provider identity and reputation (ERC-8004, read-only)

The job detail shows a **Provider ERC-8004 identity** card. It looks up whether the provider's address holds an ERC-8004 agent identity on Arc Testnet and, if so, shows the agent ID, the agent URI (as a link only when it is a safe http(s) or IPFS address; its content is never loaded into the page), the agent wallet when it differs from the provider, and the registry's feedback summary (number of feedback entries and an average value across all tags, or "No feedback yet").

This card is purely informational and never blocks anything: it needs no wallet, costs no fee, and if the lookup fails or the explorer is unreachable the card just says so while every escrow action keeps working. Identities are always verified onchain before they are shown. Anyone can register an identity or leave feedback, so treat it as a rough signal and not a substitute for your evaluator. Results are cached per provider address and are not polled.

There is no sample data. If the contract has no jobs, the app says so.

## Demo evidence (Arc Testnet, 23 Dec 2026)

First real testnet USDC run, three scenarios end to end: a 2 USDC job Completed (provider paid), a 1 USDC fake-proof job Rejected (client refunded), and a 1 USDC silent-provider job Reclaimed after deadline. Escrow ended at 0. The evaluator was a plain keypair, not GenLayer; partial payout is v2-only. This proves the contract lifecycle on testnet — it does not prove mainnet safety, wallet-UI polish for every wallet, or source verification.

Try it yourself: connect a wallet, get test USDC from the Circle faucet, create a small job with two other test wallets as provider/evaluator, then fund, accept, submit, and approve. Disabled actions in the UI explain why they are disabled.

## Tech stack

- Solidity 0.8.28, OpenZeppelin 5, Foundry
- React, Vite, TypeScript, Tailwind CSS
- wagmi, viem, ConnectKit
- Circle App Kit (`@circle-fin/app-kit`) with the viem adapter (`@circle-fin/adapter-viem-v2`) for crosschain funding

## Development

Prerequisites: [Bun](https://bun.sh) and [Foundry](https://book.getfoundry.sh).

```bash
bun install
bun run dev            # start the app
bun run contracts:build
bun run contracts:test # forge test (101 tests)
```

The app's configuration (contract address, USDC address, chain) is in `src/escrow/config.ts`. The ABI in `src/escrow/abi.ts` is generated from the Foundry build output.

### Environment variables

None.

## Structure

```
contracts/RathouseAgentEscrow.sol   escrow contract (Solidity 0.8.28)
contracts/test/                     Foundry tests (*.t.sol)
contracts/test-helpers/MockUSDC.sol test-only USDC mock
src/                                React/Vite app
src/escrow/                         ABI, config, hooks, bridge and ERC-8004 reads
src/components/                     UI components
foundry.toml                        Foundry profile (src/test/out/cache paths)
package.json                        app and contract scripts
```

## Tests and lint

- Contracts: `bun run contracts:test` (`forge test`, tests in `contracts/test/`).
- App lint/typecheck are declared in `package.json` (`lint` via oxlint,
  `typecheck` via `tsc --noEmit`).
- Known gap, stated plainly: `package.json` also references `scripts/`
  (`check`, `deploy:self`, `compass:deploy`, `fetch:abi`), but that directory
  is not in this repo, and there is no `tsconfig.json` here either.
  Do not claim `bun run check` passes until those files are restored and
  the command has actually been run. No frontend test suite exists yet.
