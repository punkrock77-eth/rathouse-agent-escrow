# Rathouse Agent Escrow: engineering notes

Arc Testnet only. Test USDC has no value. Nothing here targets mainnet.

## Deployment facts

| Item | Value |
| --- | --- |
| Network | Arc Testnet (chain ID 5042002) |
| Contract | `RathouseAgentEscrow` at `0x5148f7cd59205d40fd1db56311cfb42675b1f2ca` |
| Explorer | https://explorer.testnet.arc.io/address/0x5148f7cd59205d40fd1db56311cfb42675b1f2ca |
| Deployment tx | `0x4dba026946daf7b0b1bc78e55512e584352a186f370bafd7e4ac4975bd145152` |
| USDC token (constructor argument) | `0x3600000000000000000000000000000000000000` (6 decimals) |
| Deployed from | Shared platform deployer wallet. The contract has no owner, so this wallet has no power over it. |

The USDC address is Arc's fixed USDC predeploy. On Arc, USDC is also the native gas asset: the ERC-20 interface (6 decimals) and
the native balance (18 decimals) are one pool of funds. The escrow only ever uses the 6-decimal ERC-20 interface. After
deployment, `usdc()` and `REVIEW_WINDOW()` were read back from the live contract and returned the expected values
(`0x3600...0000` and `604800`).

The constructor also checks that the token has code and reports exactly 6 decimals, so a wrong address fails at deploy time.

## State machine

```
None -> Created -> Funded -> Accepted -> Submitted -> Completed   (approve: USDC to provider)
                                                   -> Rejected    (reject: USDC to client)
Created  -> Cancelled                                (no funds moved)
Funded   -> Cancelled                                (client cancels before provider accepts: refund)
Funded   -> Reclaimed   (after deadline)             (refund)
Accepted -> Reclaimed   (after deadline)             (refund)
Submitted -> Reclaimed  (evaluator silent for 7 days after submission)  (refund)
```

Terminal states: Completed, Rejected, Cancelled, Reclaimed. Every function checks the current status first, so there is no
transition out of a terminal state. Each money-moving function flips the status before the token transfer, and a job's amount
leaves the contract exactly once.

Rules per function:

| Function | Caller | Allowed when |
| --- | --- | --- |
| `createJob` | anyone (becomes client) | valid inputs; no funds move |
| `fundJob` | client | status Created and `now < deadline`; pulls exactly `amount` |
| `cancelJob` | client | status Created, or Funded (refund); never after Accepted |
| `acceptJob` | provider | status Funded and `now <= deadline` |
| `submitDeliverable` | provider | status Accepted and `now <= deadline`; once only, no resubmission |
| `approveJob` | evaluator | status Submitted and within 7 days of submission |
| `rejectJob` | evaluator | status Submitted and within 7 days of submission |
| `reclaim` | client | Funded/Accepted and `now > deadline`, or Submitted and review window over |
| `claimPayout` | the payee | only after a payout transfer failed (see below) |

Input validation on `createJob`: title 1 to 80 bytes, non-zero `specHash`, non-zero provider and evaluator, provider and
evaluator both different from the client, evaluator different from the provider, amount greater than zero, deadline strictly in
the future. `submitDeliverable` requires a 1 to 256 byte URL and a non-zero content hash.

Funding verifies the received amount (balance before and after must differ by exactly `amount`), so a fee-on-transfer token
cannot under-fund a job.

## ERC-8183 fit and deviations

The contract follows the ERC-8183 (Agentic Commerce, currently a Draft) model of a client, a provider and an evaluator, an
escrowed budget, and an evaluator who alone decides. It is an ERC-8183-style state machine. It does not implement the
ERC-8183 function interface and makes no claim of interface compatibility: function names, events and the job struct differ.

| ERC-8183 | This contract | Why |
| --- | --- | --- |
| Evaluator may be the client | Evaluator must differ from client and provider | Required by this project. A separate judge is the point of the product. |
| No acceptance step (Funded -> Submitted) | Extra `Accepted` state | The provider explicitly commits, and from that point the client can no longer cancel. This protects a provider who started work. |
| Client or provider may set the budget; fund takes an expected budget | Amount fixed at creation | Fewer moving parts and no price-change race. |
| Evaluator may reject while Funded | Evaluator can only decide after a submission | Required by this project. Before a submission the client's exits are cancel (until acceptance) and reclaim (after deadline). |
| Client may reject while Open | Client calls `cancelJob` | Same effect, clearer name. |
| Anyone may trigger the refund after expiry | Only the client may call `reclaim` | Required by this project. The refund always goes to the client either way. |
| Expiry also covers Submitted jobs at the same deadline | A submitted job gets a separate 7-day review window | A provider who submits on time should not lose the review to the original deadline. If the evaluator stays silent past the window, the client can reclaim, so funds can never be locked forever. |
| Optional hooks, platform and evaluator fees | None | No admin, no fee recipient, no external calls. |
| `bytes32` deliverable | URL string plus `bytes32` content hash | Required by this project. |
| `description` string | Short `title` string plus `bytes32 specHash` | Required by this project. The full spec text stays offchain. |

ERC-8004 identity and reputation are intentionally not integrated into the escrow contract. Registry dependencies and an
identity step would not make the escrow safer. The frontend does show a read-only ERC-8004 provider card (see the
ERC-8004 section below); no ERC-8004 call is ever signed or sent, and it never affects an escrow action.

## Design decisions worth knowing

- **No owner, no admin, no upgradeability, no pausing, no fees.** There is no function that lets anyone but the job parties move
  escrowed funds. The contract makes one external call type: calls to the immutable USDC token.
- **Review window (7 days, constant).** After a submission the evaluator can act until `submittedAt + 7 days`. After that only
  the client can act, by reclaiming. The two windows never overlap, so there is no race between them.
- **Deadline boundaries.** Funding needs `now < deadline`. Accepting and submitting are allowed up to and including the
  deadline. Reclaiming from Funded/Accepted needs `now > deadline`. This asymmetry is deliberate, not an off-by-one:
  funding at the deadline would lock money for a job that can no longer be worked, while a provider who accepts or
  submits in the deadline second still gets the full review window, and the client cannot reclaim in that same second.
  The evaluator window has the same shape: approve/reject up to and including `submittedAt + 7 days`, reclaim only
  after it, so the two never overlap.
- **Direct transfers are locked surplus.** Only `fundJob` credits a job, and it verifies the exact received amount.
  USDC sent straight to the contract address belongs to no job: there is no owner, sweep or rescue function, so it can
  never leave. It also cannot be drained by any job, because every payout is exactly a funded job's `amount`
  (solvency holds; only the conservation equality `balance == live jobs + pending credits` gains a surplus term).
  Found by invariant fuzzing 23 Dec 2026 (1 USDC donation asserted locked). A `rescueSurplus` limited to the surplus
  is a possible v2 addition; v1 documents it instead of adding an admin-shaped function.
- **Deferred payouts (blocklist protection).** USDC issuers can block addresses, which makes a transfer to that address revert.
  Without protection, a blocked provider could stop an approval from completing, or a blocked client could stop a rejection.
  Every terminal transition therefore sets the final status first and then tries the transfer. If the token refuses it, the
  amount stays in the contract as a credit for that one payee (`pendingPayee[jobId]`) and an event is emitted. Only that payee
  can call `claimPayout(jobId, to)`, to any recipient, once. The other party can never take it. Invariant, stated
  explicitly because `claimPayout` itself checks no job status: `pendingPayee[jobId] != 0` implies the job is already
  in a terminal status and has paid out 0 so far. That holds because `_release` is only called after the terminal
  status is set, and `claimPayout` zeroes the credit before transferring (a failed claim reverts and restores it).
  Verified by invariant fuzzing 23 Dec 2026; a future version may add a status assert to make it self-evident.
- **Title and URL size limits** keep gas and event sizes bounded.

## Security review summary

This is an internal review, not an external audit or certification.

Process: two independent review passes (a rule-corpus review and a functional/adversary review), a Slither run, and a Foundry
test suite.

| # | Finding | Severity (as rated) | Resolution |
| --- | --- | --- | --- |
| 1 | `createJob` hit "stack too deep" when emitting its event (build failure) | Build | Moved title storage and event emission into small private helpers. No behaviour change. |
| 2 | A provider blocked by the USDC issuer would make `approveJob` revert, and the client could then reclaim after the review window even though the evaluator wanted to approve | High | Approval is now final before any transfer. A failed transfer becomes a claimable credit for the provider (`claimPayout`, to any address). The client cannot reclaim it. |
| 3 | Round two: the same problem applied to a blocked client on `rejectJob`, and to refunds in general | High | One internal `_release` is now used by approve, reject, reclaim and the Funded-cancel refund. All of them finalize first and defer a failed transfer to a claimable credit. |

Notes on the review itself:

- Round one of the rule-corpus review and round two both returned no material findings. The functional review found items 2
  and 3 above.
- The fix for item 3 was applied after the second review round, which is the review cap for the chosen depth. It was covered by
  new tests (blocked client on reject, reclaim and cancel; double-claim; non-payee claims) and a manual re-read, but it did not get
  a third independent review pass.

Slither (run on the final source):

- `arbitrary-send-erc20` (High, flagged on `fundJob`): false positive. The `from` address is `job.client`, and the function
  requires `msg.sender == job.client`, so tokens can only be pulled from the caller who approved the escrow.
- `reentrancy-benign` in `_release`: accepted. The state write after the token call only runs in the failure branch, every
  external entry point is `nonReentrant`, and the terminal status is already set.
- `timestamp` (Low, several): intended. Deadlines and the review window use `block.timestamp` by design.

## Test results

`forge test` result on the final source: **101 passed, 0 failed, 0 skipped** across 8 suites.

| Suite | Tests | Covers |
| --- | --- | --- |
| Core | 13 | happy path, reject refund, deadline reclaim, cancel (Created and Funded), job fields, events |
| Auth | 25 | wrong-role callers on every function, double release, every terminal state against every action |
| Inputs | 26 | zero amount, past deadline, evaluator equal to provider or client, zero addresses, size limits, constructor checks, fee-on-transfer token |
| Timing | 18 | exact boundaries for fund, accept, submit, approve, reject, reclaim, review window |
| Blocklist | 11 | deferred payouts for provider and client, claim to another address, claim once, non-payee claims |
| Reentrancy | 2 | hook-style token re-entering every function, paid exactly once |
| Fuzz | 4 | amounts 1..1e12 conserve balances on approve, reject, cancel and reclaim paths (256 runs each) |
| Invariant | 2 | escrow balance equals live job amounts plus deferred credits; no tokens created or lost |

The invariant handler produced a modest number of successful calls per run (it caught reverts rather than counting them), so
that coverage is real but not exhaustive.

Run them with `bun run contracts:test` (or `forge test`).

## Frontend

- Reads real state from the deployed contract (job count, then each job) and refreshes every 10 seconds.
- Create, fund (with the USDC approve step), accept, submit, approve, reject, reclaim, cancel and claim-payout are wired to the contract.
- Actions are shown per role (client, provider, evaluator) and disabled with a short reason when invalid.
- There is no demo or sample data. An empty contract shows an honest empty state.
- Configuration (contract address, USDC address, chain) lives in `src/escrow/config.ts`. The ABI is generated from the compiled
  artifact into `src/escrow/abi.ts`.

## Crosschain funding (Ethereum Sepolia to Arc Testnet)

The escrow contract is unchanged. This is frontend-only. When a client's Arc USDC balance is below the job amount, the job
shows a bridge panel built on Circle App Kit (`@circle-fin/app-kit` 1.23.1) and the viem browser-wallet adapter
(`@circle-fin/adapter-viem-v2` 1.20.4). Both are above the Arc Testnet floor (App Kit 1.18.0, adapter 1.19.2). No API key, kit
key or Circle Console setup is used.

- Code: `src/escrow/bridge.ts` (quote, bridge, resume; SDK imported lazily), `src/escrow/useBridgeFunding.ts` (state machine),
  `src/components/BridgePanel.tsx` and `BridgeSteps.tsx` (UI). Ethereum Sepolia was added to `src/config.ts`; Arc stays the default chain.
- The adapter is built from the connected wagmi connector's own EIP-1193 provider, so the bridging account is the connected wallet.
- Quote: `estimateBridge` from `Ethereum_Sepolia` to `Arc_Testnet` with `useForwarder: true` and `feePayment: 'source'`. Fees are paid
  on Sepolia and the amount minted on Arc is exact. The signed quote is passed unchanged to `bridge`. Signed quotes expire; the UI
  disables Bridge when one is within 20 seconds of expiry.
- Fallback: if the source-fee quote fails, the UI says so and bridges the amount plus the estimated fee and a 0.02 USDC margin (or a
  0.50 USDC buffer if no fee estimate is available). The amount arriving on Arc can then differ slightly from the target.
- Recovery: if the burn already succeeded, the UI never offers a new bridge. It offers `retryBridge` (resume) when the SDK returned a
  result, or tells the user the funds are in transit when it did not. If nothing was burned, the user can retry with a fresh quote.
- Bridging never calls the escrow. The user still clicks Approve and Fund separately.

Verification done here: typecheck, lint and a production build pass. The quote calls (`estimateBridge`, source-fee and plain) were run
against Circle's live services with a throwaway unfunded key and returned valid quotes. **No bridge was executed**: there is no wallet
in this environment, so approve, burn, attestation and mint, the wallet chain switches and the resume path are untested end to end.

## ERC-8004 provider identity (read-only)

Frontend only; the escrow contract is unchanged and no ERC-8004 call is ever signed or sent. `src/escrow/erc8004.ts` reads the
Arc Testnet registries (identity `0x8004A818BFB912233c491871b3d84c89A494BD9e`, reputation `0x8004B663056A597Dffe9eCcC1965A193B7388713`)
with its own public client on chain 5042002, so it works with no wallet and on any wallet network. `src/components/ProviderReputation.tsx`
renders it in the job detail. States: loading, none, found, partial (holds an identity but the id could not be resolved or verified),
error (the `balanceOf` read failed). None of them affects an escrow action.

- The identity registry is not enumerable. Candidate agent ids come from the explorer's NFT transfer history for the provider
  (newest first, filtered to the registry, at most 10 checked) and each one is verified with `ownerOf` before it is trusted.
- Agent URIs are display only. http(s) and well-formed `ipfs://` values are links (IPFS through the public ipfs.io gateway), `data:`
  and anything else is shown as truncated text. Nothing behind a URI is fetched into the page.
- Reputation reads `getClients` and then `getSummary` with all clients and empty tags. Observed on live Arc Testnet data, the
  summary value behaves as a count-weighted average of feedback values across tags, so the UI labels it "Average feedback value" and
  "Feedback entries" and says tags may measure different things. ERC-8004 itself does not define the aggregation, so this is the
  registry's behaviour, not a guarantee.
- `getSummary` reverts for the whole list when any single client entry reverts (seen live on agent 1). A single call is tried first;
  on revert the list is read in chunks of 25 and failing chunks are bisected so bad clients are skipped and counted. A figure combined
  from several reads is flagged approximate. Agents with more than 500 feedback clients are summarized over the most recent 500, and the UI says so.
- The job list shows no ERC-8004 badge. A badge per row would trigger one explorer request plus several registry reads per visible job,
  and the explorer API is rate limited. Detail-only keeps it to one cached lookup per provider.
- Results are cached per provider (5 minute freshness, no polling, no refetch on focus). A completed escrow transaction refreshes
  all queries, which also refreshes this card once.

## Known limitations and assumptions

- **Not externally audited.** Internal review only. Do not use with real funds, and do not deploy to mainnet without an
  independent audit and your own review.
- **Evaluator is trusted.** The contract cannot judge work. The evaluator decides alone, and there is no dispute layer. Pick an
  evaluator both sides trust.
- **Deliverables are offchain.** Only a URL and a content hash are stored. The contract cannot tell whether the URL works or the
  content is good. The UI can hash a file locally and compare it with the committed hash.
- **The spec is a hash.** The spec text must be shared offchain. The UI offers a local check that pasted text matches the hash.
- **Evaluator silence costs the provider.** If the evaluator does not act within 7 days of a submission, the client can reclaim the
  full amount even though the work was delivered.
- **Late evaluator.** An evaluator transaction mined after the review window fails, and the provider can lose a pending approval.
- **Issuer blocklists.** If a payee is blocked for good, their credit stays locked in the contract. This never lets the other party
  take it. A blocked client's own refund can only be claimed by that client.
- **Failed `claimPayout` recipient.** If the chosen recipient is blocked, the claim reverts and the credit stays claimable.
- **Clock.** The UI decides which buttons to enable from the browser clock; the contract uses block time and has the final say.
- **Job list size.** The UI loads the newest 100 jobs. There is no indexer and no pagination beyond that.
- **Shared deployer.** The contract was deployed by a shared platform wallet. It has no special rights, and the contract is not
  upgradeable, so a redeploy is the only way to change behaviour.
- **Bridge flow untested end to end.** See the crosschain funding section: quotes were verified, the bridge itself was not executed.
- **Bridge progress is not persisted.** Reloading the page during a bridge loses the on-screen progress and the resume handle. The burn
  transaction stays on the explorer, and Circle's forwarder still mints on Arc, so check your Arc balance before bridging again.
- **ERC-8004 data is untrusted social signal.** Anyone can register an identity or post feedback, and the explorer API used to find
  agent ids can be rate limited or unreachable (the card then shows the partial state).
- **Not verified in a real browser wallet.** The app compiles, lints and builds for production, but it has not been opened in a browser session with a wallet here, so neither its live reads nor the write flows (create, fund,
  and so on) have been exercised end to end. The contract logic itself is covered by
  the Foundry suite, and the deployed contract's constants were read back from Arc Testnet.
- **No post-deploy integration run.** Tests ran against mocks locally, not against the real Arc USDC contract on a fork or live.
  Real USDC behaviours (such as its blocklist) are modelled by a mock.
- **Unverified source on the explorer.** Contract source verification on the Arc explorer was not performed.
