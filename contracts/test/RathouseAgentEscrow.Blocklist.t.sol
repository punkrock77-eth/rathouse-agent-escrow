// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";

/// Blocklist deferral (10): a payee blocked by the token must never block finalization nor lose funds.
contract RathouseAgentEscrowBlocklistTest is EscrowTestBase {
    bytes internal NO_PENDING = abi.encodePacked(RathouseAgentEscrow.NoPendingPayout.selector);

    // ---------- blocklisted provider on approve ----------

    function test_BlockedProvider_ApproveDefers() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit JobCompleted(id, evaluator, provider, AMOUNT);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayoutDeferred(id, provider, AMOUNT);
        _approve(id);

        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Completed));
        assertEq(escrow.pendingPayee(id), provider);
        assertEq(_bal(address(escrow)), AMOUNT);
        assertEq(_bal(provider), 0);
    }

    function test_BlockedProvider_ClientCannotReclaimOrCancelOrClaim() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);

        vm.warp(block.timestamp + 365 days);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(RathouseAgentEscrow.InvalidStatus.selector, RathouseAgentEscrow.Status.Completed)
        );
        escrow.cancelJob(id);
        vm.prank(client);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, client);

        assertEq(_bal(address(escrow)), AMOUNT);
        assertEq(escrow.pendingPayee(id), provider);
    }

    function test_BlockedProvider_ClaimToOtherAddressPaysExactlyOnce() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit PayoutClaimed(id, provider, other, AMOUNT);
        vm.prank(provider);
        escrow.claimPayout(id, other);

        assertEq(_bal(other), AMOUNT);
        assertEq(_bal(provider), 0);
        assertEq(_bal(address(escrow)), 0);
        assertEq(escrow.pendingPayee(id), address(0));

        vm.prank(provider);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), AMOUNT);
    }

    function test_BlockedProvider_ClaimToSelfStillBlocked_ThenWorksAfterUnblock() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);

        vm.prank(provider);
        vm.expectRevert(bytes("blocked to"));
        escrow.claimPayout(id, provider);
        assertEq(escrow.pendingPayee(id), provider); // credit preserved after failed claim
        assertEq(_bal(address(escrow)), AMOUNT);

        usdc.setBlocked(provider, false);
        vm.prank(provider);
        escrow.claimPayout(id, provider);
        assertEq(_bal(provider), AMOUNT);
        assertEq(_bal(address(escrow)), 0);
    }

    function test_ClaimPayout_ZeroRecipientReverts() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.InvalidRecipient.selector);
        escrow.claimPayout(id, address(0));
        assertEq(escrow.pendingPayee(id), provider);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_ClaimPayout_NonPayeeReverts() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);
        vm.prank(evaluator);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, evaluator);
        vm.prank(random);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, random);
        vm.prank(client);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, client);
    }

    // ---------- blocklisted client on reject / reclaim / cancel ----------

    function test_BlockedClient_RejectDefersAndOnlyClientClaims() public {
        uint256 id = _submitted();
        uint256 clientBefore = _bal(client);
        usdc.setBlocked(client, true);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit JobRejected(id, evaluator, client, AMOUNT);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayoutDeferred(id, client, AMOUNT);
        _reject(id);

        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Rejected));
        assertEq(escrow.pendingPayee(id), client);
        assertEq(_bal(address(escrow)), AMOUNT);
        assertEq(_bal(client), clientBefore);

        // provider cannot steal the refund
        vm.prank(provider);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, provider);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit PayoutClaimed(id, client, other, AMOUNT);
        vm.prank(client);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), AMOUNT);
        assertEq(_bal(address(escrow)), 0);

        vm.prank(client);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, other);
    }

    function test_BlockedClient_ReclaimDefersAndClaimsOnce() public {
        uint256 id = _funded();
        usdc.setBlocked(client, true);
        vm.warp(deadline + 1);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobReclaimed(id, client, AMOUNT);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayoutDeferred(id, client, AMOUNT);
        _reclaim(id);

        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Reclaimed));
        assertEq(escrow.pendingPayee(id), client);
        assertEq(_bal(address(escrow)), AMOUNT);

        // reclaim itself is final: cannot be repeated to extract again
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);

        vm.prank(client);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), AMOUNT);
        assertEq(_bal(address(escrow)), 0);
        vm.prank(client);
        vm.expectRevert(NO_PENDING);
        escrow.claimPayout(id, other);
    }

    function test_BlockedClient_ReclaimFromSubmittedDefers() public {
        uint256 id = _submitted();
        usdc.setBlocked(client, true);
        vm.warp(block.timestamp + WINDOW + 1);
        _reclaim(id);
        assertEq(escrow.pendingPayee(id), client);
        assertEq(_bal(address(escrow)), AMOUNT);
        vm.prank(client);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), AMOUNT);
    }

    function test_BlockedClient_CancelFundedDefers() public {
        uint256 id = _funded();
        usdc.setBlocked(client, true);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobCancelled(id, client, AMOUNT);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit PayoutDeferred(id, client, AMOUNT);
        _cancel(id);

        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Cancelled));
        assertEq(escrow.pendingPayee(id), client);
        assertEq(_bal(address(escrow)), AMOUNT);

        vm.prank(client);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), AMOUNT);
        assertEq(_bal(address(escrow)), 0);
    }

    function test_DeferredPayoutOfOneJobDoesNotAffectAnother() public {
        uint256 a = _submitted();
        uint256 b = _submitted();
        usdc.setBlocked(provider, true);
        _approve(a);
        usdc.setBlocked(provider, false);
        _approve(b);
        assertEq(_bal(provider), AMOUNT);
        assertEq(_bal(address(escrow)), AMOUNT);
        assertEq(escrow.pendingPayee(a), provider);
        assertEq(escrow.pendingPayee(b), address(0));
    }
}
