// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";
import {HookUSDC, ReentrantActor} from "../test-helpers/MockUSDC.sol";

/// Reentrancy (12): a hook-style (ERC-777-like) token calls back into a party contract whenever it
/// sends or receives, and that party re-enters the escrow. No re-entry may succeed and no double release occurs.
contract RathouseAgentEscrowReentrancyTest is Test {
    bytes4 internal constant REENTRANT = bytes4(keccak256("ReentrancyGuardReentrantCall()"));

    HookUSDC internal token;
    RathouseAgentEscrow internal escrow;
    ReentrantActor internal actor;

    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal evaluator = makeAddr("evaluator");
    address internal victim = makeAddr("victimClient");

    uint256 internal constant AMOUNT = 1_000e6;
    bytes32 internal constant SPEC = keccak256("spec");
    bytes32 internal constant CONTENT = keccak256("content");

    function setUp() public {
        vm.warp(1_000_000);
        token = new HookUSDC();
        escrow = new RathouseAgentEscrow(address(token));
        actor = new ReentrantActor();
        token.setHookTarget(address(actor));
    }

    function _call(bytes memory data) internal returns (bytes memory ret) {
        bool ok;
        (ok, ret) = actor.exec(address(escrow), data);
        assertTrue(ok, "actor call failed");
    }

    function _assertAllBlocked(uint256 expectedCount) internal view {
        assertEq(actor.resultsLength(), expectedCount);
        for (uint256 i; i < expectedCount; ++i) {
            assertFalse(actor.reentryResults(i), "reentrant call succeeded");
            assertEq(bytes4(actor.reentryReturns(i)), REENTRANT, "not blocked by reentrancy guard");
        }
    }

    /// Actor is the PROVIDER: on receiving the approval payout it tries to claim again / re-approve / etc.
    function test_Reentrancy_ProviderReceivingPayoutCannotDoubleRelease() public {
        // a second, independent funded job so escrow holds extra funds that a double release could steal
        token.mint(victim, 5_000e6);
        vm.startPrank(victim);
        token.approve(address(escrow), type(uint256).max);
        uint256 otherId =
            escrow.createJob("other", SPEC, provider, evaluator, 5_000e6, uint64(block.timestamp + 1 days));
        escrow.fundJob(otherId);
        vm.stopPrank();

        token.mint(client, AMOUNT);
        vm.startPrank(client);
        token.approve(address(escrow), type(uint256).max);
        uint256 id =
            escrow.createJob("job", SPEC, address(actor), evaluator, AMOUNT, uint64(block.timestamp + 1 days));
        escrow.fundJob(id);
        vm.stopPrank();

        _call(abi.encodeCall(escrow.acceptJob, (id)));
        _call(abi.encodeCall(escrow.submitDeliverable, (id, "ipfs://x", CONTENT)));

        bytes[] memory calls = new bytes[](6);
        calls[0] = abi.encodeCall(escrow.claimPayout, (id, address(actor)));
        calls[1] = abi.encodeCall(escrow.approveJob, (id));
        calls[2] = abi.encodeCall(escrow.rejectJob, (id));
        calls[3] = abi.encodeCall(escrow.reclaim, (id));
        calls[4] = abi.encodeCall(escrow.cancelJob, (id));
        calls[5] = abi.encodeCall(escrow.claimPayout, (otherId, address(actor)));
        actor.arm(address(escrow), calls);

        vm.prank(evaluator);
        escrow.approveJob(id);

        assertEq(actor.hookCount(), 1);
        _assertAllBlocked(6);
        assertEq(token.balanceOf(address(actor)), AMOUNT, "paid exactly once");
        assertEq(token.balanceOf(address(escrow)), 5_000e6, "other job's funds untouched");
        assertEq(uint8(escrow.getJob(id).status), uint8(RathouseAgentEscrow.Status.Completed));
        assertEq(escrow.pendingPayee(id), address(0));
        assertEq(uint8(escrow.getJob(otherId).status), uint8(RathouseAgentEscrow.Status.Funded));
    }

    /// Actor is the CLIENT: re-enters while funding (token pulls from it) and while being refunded.
    function test_Reentrancy_ClientDuringFundAndRefundCannotDoubleRelease() public {
        token.mint(victim, 5_000e6);
        vm.startPrank(victim);
        token.approve(address(escrow), type(uint256).max);
        uint256 otherId =
            escrow.createJob("other", SPEC, provider, evaluator, 5_000e6, uint64(block.timestamp + 1 days));
        escrow.fundJob(otherId);
        vm.stopPrank();

        token.mint(address(actor), AMOUNT);
        (bool ok,) = actor.exec(address(token), abi.encodeCall(token.approve, (address(escrow), type(uint256).max)));
        assertTrue(ok);
        uint256 id = abi.decode(
            _call(abi.encodeCall(escrow.createJob, ("job", SPEC, provider, evaluator, AMOUNT, uint64(block.timestamp + 1 days)))),
            (uint256)
        );

        // --- re-entry while the token pulls funds from the actor (tokensToSend-style hook) ---
        bytes[] memory fundCalls = new bytes[](3);
        fundCalls[0] = abi.encodeCall(escrow.fundJob, (id));
        fundCalls[1] = abi.encodeCall(escrow.cancelJob, (id));
        fundCalls[2] = abi.encodeCall(escrow.reclaim, (id));
        actor.arm(address(escrow), fundCalls);
        uint256 hooksBefore = actor.hookCount(); // minting to the actor also fired the (unarmed) hook
        _call(abi.encodeCall(escrow.fundJob, (id)));
        assertEq(actor.hookCount(), hooksBefore + 1);
        _assertAllBlocked(3);
        assertEq(token.balanceOf(address(actor)), 0);
        assertEq(token.balanceOf(address(escrow)), 5_000e6 + AMOUNT);
        assertEq(uint8(escrow.getJob(id).status), uint8(RathouseAgentEscrow.Status.Funded));

        // --- re-entry while the actor receives its refund after rejection ---
        vm.startPrank(provider);
        escrow.acceptJob(id);
        escrow.submitDeliverable(id, "ipfs://x", CONTENT);
        vm.stopPrank();

        bytes[] memory refundCalls = new bytes[](4);
        refundCalls[0] = abi.encodeCall(escrow.cancelJob, (id));
        refundCalls[1] = abi.encodeCall(escrow.reclaim, (id));
        refundCalls[2] = abi.encodeCall(escrow.claimPayout, (id, address(actor)));
        refundCalls[3] = abi.encodeCall(escrow.fundJob, (id));
        actor.arm(address(escrow), refundCalls);

        vm.prank(evaluator);
        escrow.rejectJob(id);

        assertEq(actor.hookCount(), hooksBefore + 2);
        _assertAllBlocked(4);
        assertEq(token.balanceOf(address(actor)), AMOUNT, "refunded exactly once");
        assertEq(token.balanceOf(address(escrow)), 5_000e6, "other job's funds untouched");
        assertEq(uint8(escrow.getJob(id).status), uint8(RathouseAgentEscrow.Status.Rejected));
        assertEq(escrow.pendingPayee(id), address(0));
    }
}
