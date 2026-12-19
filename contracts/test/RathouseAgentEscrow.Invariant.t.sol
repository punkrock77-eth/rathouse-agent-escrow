// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console2} from "forge-std/Test.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";
import {MockUSDC} from "../test-helpers/MockUSDC.sol";

/// Handler: drives bounded, realistic random sequences of every escrow action by the right actors.
contract EscrowHandler is Test {
    RathouseAgentEscrow public escrow;
    MockUSDC public usdc;

    address public client = makeAddr("hClient");
    address public provider = makeAddr("hProvider");
    address public evaluator = makeAddr("hEvaluator");
    address public sink = makeAddr("hSink");

    uint256 public totalMinted;
    uint256 public successes;

    constructor(RathouseAgentEscrow e, MockUSDC u) {
        escrow = e;
        usdc = u;
        vm.prank(client);
        u.approve(address(e), type(uint256).max);
    }

    function _id(uint256 seed) internal view returns (uint256) {
        uint256 n = escrow.jobCount();
        if (n == 0) return 0;
        return bound(seed, 1, n);
    }

    function create(uint256 amount, uint256 dlOffset) external {
        amount = bound(amount, 1, 1e12);
        dlOffset = bound(dlOffset, 1, 5 days);
        bool wasBlocked = usdc.blocked(client);
        usdc.setBlocked(client, false);
        usdc.mint(client, amount);
        usdc.setBlocked(client, wasBlocked);
        totalMinted += amount;
        vm.prank(client);
        escrow.createJob("job", keccak256("s"), provider, evaluator, amount, uint64(block.timestamp + dlOffset));
        successes++;
    }

    function fund(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(client);
        try escrow.fundJob(id) {successes++;} catch {}
    }

    function accept(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(provider);
        try escrow.acceptJob(id) {successes++;} catch {}
    }

    function submit(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(provider);
        try escrow.submitDeliverable(id, "ipfs://x", keccak256("c")) {successes++;} catch {}
    }

    function approve(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(evaluator);
        try escrow.approveJob(id) {successes++;} catch {}
    }

    function reject(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(evaluator);
        try escrow.rejectJob(id) {successes++;} catch {}
    }

    function cancel(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(client);
        try escrow.cancelJob(id) {successes++;} catch {}
    }

    function reclaim(uint256 seed) external {
        uint256 id = _id(seed);
        vm.prank(client);
        try escrow.reclaim(id) {successes++;} catch {}
    }

    function claim(uint256 seed, bool useProvider) external {
        uint256 id = _id(seed);
        address payee = escrow.pendingPayee(id);
        if (payee == address(0)) payee = useProvider ? provider : client;
        vm.prank(payee);
        try escrow.claimPayout(id, sink) {successes++;} catch {}
    }

    function toggleBlock(bool forProvider, bool blockIt) external {
        usdc.setBlocked(forProvider ? provider : client, blockIt);
    }

    function warp(uint256 secs) external {
        secs = bound(secs, 0, 10 days);
        vm.warp(block.timestamp + secs);
    }

    /// @dev Sum of everything the escrow is obliged to hold.
    function owedByEscrow() external view returns (uint256 owed) {
        uint256 n = escrow.jobCount();
        for (uint256 i = 1; i <= n; ++i) {
            RathouseAgentEscrow.Job memory j = escrow.getJob(i);
            RathouseAgentEscrow.Status s = j.status;
            if (
                s == RathouseAgentEscrow.Status.Funded || s == RathouseAgentEscrow.Status.Accepted
                    || s == RathouseAgentEscrow.Status.Submitted
            ) {
                owed += j.amount;
            }
            if (escrow.pendingPayee(i) != address(0)) owed += j.amount;
        }
    }
}

/// Invariant (14): escrow USDC balance == sum(amount of Funded/Accepted/Submitted jobs) + deferred payouts.
contract RathouseAgentEscrowInvariantTest is Test {
    RathouseAgentEscrow internal escrow;
    MockUSDC internal usdc;
    EscrowHandler internal handler;

    function setUp() public {
        vm.warp(1_000_000);
        usdc = new MockUSDC();
        escrow = new RathouseAgentEscrow(address(usdc));
        handler = new EscrowHandler(escrow, usdc);
        targetContract(address(handler));
        bytes4[] memory sels = new bytes4[](11);
        sels[0] = handler.create.selector;
        sels[1] = handler.fund.selector;
        sels[2] = handler.accept.selector;
        sels[3] = handler.submit.selector;
        sels[4] = handler.approve.selector;
        sels[5] = handler.reject.selector;
        sels[6] = handler.cancel.selector;
        sels[7] = handler.reclaim.selector;
        sels[8] = handler.claim.selector;
        sels[9] = handler.toggleBlock.selector;
        sels[10] = handler.warp.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sels}));
    }

    function afterInvariant() public view {
        console2.log("handler successful calls", handler.successes());
        console2.log("jobs created", escrow.jobCount());
    }

    function invariant_EscrowBalanceEqualsLiveJobsPlusDeferredPayouts() public view {
        assertEq(usdc.balanceOf(address(escrow)), handler.owedByEscrow());
    }

    function invariant_NoTokensCreatedOrLost() public view {
        assertEq(usdc.totalSupply(), handler.totalMinted());
        uint256 held = usdc.balanceOf(address(escrow)) + usdc.balanceOf(handler.client())
            + usdc.balanceOf(handler.provider()) + usdc.balanceOf(handler.sink());
        assertEq(held, handler.totalMinted());
    }
}
