// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";

/// Access control (5), repeated/invalid transitions (6) and terminal-state finality.
contract RathouseAgentEscrowAuthTest is EscrowTestBase {
    RathouseAgentEscrow.Status internal constant S_COMPLETED = RathouseAgentEscrow.Status.Completed;
    RathouseAgentEscrow.Status internal constant S_REJECTED = RathouseAgentEscrow.Status.Rejected;
    RathouseAgentEscrow.Status internal constant S_CANCELLED = RathouseAgentEscrow.Status.Cancelled;
    RathouseAgentEscrow.Status internal constant S_RECLAIMED = RathouseAgentEscrow.Status.Reclaimed;

    function _invalid(RathouseAgentEscrow.Status s) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(RathouseAgentEscrow.InvalidStatus.selector, s);
    }

    /// @dev Calls escrow with `data` from `caller`, expecting revert `err`.
    function _expectFail(address caller, bytes memory data, bytes memory err) internal {
        vm.prank(caller);
        vm.expectRevert(err);
        (bool ok,) = address(escrow).call(data);
        ok;
    }

    /// @dev Every one of the four parties other than `right` must fail with `err`.
    function _eachWrongRole(address right, bytes memory data, bytes memory err) internal {
        address[4] memory all = [client, provider, evaluator, random];
        uint256 tested;
        for (uint256 i; i < 4; ++i) {
            if (all[i] == right) continue;
            _expectFail(all[i], data, err);
            tested++;
        }
        assertEq(tested, 3);
    }

    // ---------- (5) unauthorized callers ----------

    function test_Unauthorized_Fund() public {
        uint256 id = _create();
        _eachWrongRole(client, abi.encodeCall(escrow.fundJob, (id)), abi.encodePacked(RathouseAgentEscrow.NotClient.selector));
        assertEq(_bal(address(escrow)), 0);
    }

    function test_Unauthorized_Cancel() public {
        uint256 id = _funded();
        _eachWrongRole(client, abi.encodeCall(escrow.cancelJob, (id)), abi.encodePacked(RathouseAgentEscrow.NotClient.selector));
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Unauthorized_Accept() public {
        uint256 id = _funded();
        _eachWrongRole(provider, abi.encodeCall(escrow.acceptJob, (id)), abi.encodePacked(RathouseAgentEscrow.NotProvider.selector));
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Funded));
    }

    function test_Unauthorized_Submit() public {
        uint256 id = _accepted();
        _eachWrongRole(
            provider,
            abi.encodeCall(escrow.submitDeliverable, (id, URL, CONTENT)),
            abi.encodePacked(RathouseAgentEscrow.NotProvider.selector)
        );
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Accepted));
    }

    function test_Unauthorized_Approve() public {
        uint256 id = _submitted();
        _eachWrongRole(evaluator, abi.encodeCall(escrow.approveJob, (id)), abi.encodePacked(RathouseAgentEscrow.NotEvaluator.selector));
        assertEq(_bal(provider), 0);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Unauthorized_Reject() public {
        uint256 id = _submitted();
        _eachWrongRole(evaluator, abi.encodeCall(escrow.rejectJob, (id)), abi.encodePacked(RathouseAgentEscrow.NotEvaluator.selector));
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Unauthorized_Reclaim() public {
        uint256 id = _funded();
        vm.warp(deadline + 1);
        _eachWrongRole(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotClient.selector));
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Unauthorized_ReclaimFromSubmittedAfterWindow() public {
        uint256 id = _submitted();
        vm.warp(block.timestamp + WINDOW + 1);
        _eachWrongRole(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotClient.selector));
    }

    function test_Unauthorized_ClaimPayout_NoPendingPayout() public {
        uint256 id = _submitted();
        _approve(id); // paid normally, nothing pending
        bytes memory err = abi.encodePacked(RathouseAgentEscrow.NoPendingPayout.selector);
        _expectFail(client, abi.encodeCall(escrow.claimPayout, (id, client)), err);
        _expectFail(provider, abi.encodeCall(escrow.claimPayout, (id, provider)), err);
        _expectFail(evaluator, abi.encodeCall(escrow.claimPayout, (id, evaluator)), err);
        _expectFail(random, abi.encodeCall(escrow.claimPayout, (id, random)), err);
    }

    function test_Unauthorized_ClaimPayout_WrongRoleWhenPending() public {
        uint256 id = _submitted();
        usdc.setBlocked(provider, true);
        _approve(id);
        assertEq(escrow.pendingPayee(id), provider);
        bytes memory err = abi.encodePacked(RathouseAgentEscrow.NoPendingPayout.selector);
        _expectFail(client, abi.encodeCall(escrow.claimPayout, (id, client)), err);
        _expectFail(evaluator, abi.encodeCall(escrow.claimPayout, (id, evaluator)), err);
        _expectFail(random, abi.encodeCall(escrow.claimPayout, (id, random)), err);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_WrongStatusActions_BeforeTerminal() public {
        uint256 id = _create();
        // accept / submit / approve / reject / reclaim on Created
        _expectFail(provider, abi.encodeCall(escrow.acceptJob, (id)), _invalid(RathouseAgentEscrow.Status.Created));
        _expectFail(provider, abi.encodeCall(escrow.submitDeliverable, (id, URL, CONTENT)), _invalid(RathouseAgentEscrow.Status.Created));
        _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), _invalid(RathouseAgentEscrow.Status.Created));
        _expectFail(evaluator, abi.encodeCall(escrow.rejectJob, (id)), _invalid(RathouseAgentEscrow.Status.Created));
        _expectFail(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotReclaimable.selector));
        // Funded: submit/approve/reject invalid
        _fund(id);
        _expectFail(provider, abi.encodeCall(escrow.submitDeliverable, (id, URL, CONTENT)), _invalid(RathouseAgentEscrow.Status.Funded));
        _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), _invalid(RathouseAgentEscrow.Status.Funded));
        _expectFail(evaluator, abi.encodeCall(escrow.rejectJob, (id)), _invalid(RathouseAgentEscrow.Status.Funded));
        // Accepted: accept again / approve / reject invalid
        _accept(id);
        _expectFail(provider, abi.encodeCall(escrow.acceptJob, (id)), _invalid(RathouseAgentEscrow.Status.Accepted));
        _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), _invalid(RathouseAgentEscrow.Status.Accepted));
        _expectFail(evaluator, abi.encodeCall(escrow.rejectJob, (id)), _invalid(RathouseAgentEscrow.Status.Accepted));
        _expectFail(client, abi.encodeCall(escrow.fundJob, (id)), _invalid(RathouseAgentEscrow.Status.Accepted));
        // Submitted: cancel/fund/accept invalid, reclaim not yet
        _submit(id);
        _expectFail(client, abi.encodeCall(escrow.cancelJob, (id)), _invalid(RathouseAgentEscrow.Status.Submitted));
        _expectFail(client, abi.encodeCall(escrow.fundJob, (id)), _invalid(RathouseAgentEscrow.Status.Submitted));
        _expectFail(provider, abi.encodeCall(escrow.acceptJob, (id)), _invalid(RathouseAgentEscrow.Status.Submitted));
        _expectFail(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotReclaimable.selector));
    }

    // ---------- (6) repeated / conflicting transitions ----------

    function test_DoubleApprove_Reverts() public {
        uint256 id = _submitted();
        _approve(id);
        _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), _invalid(S_COMPLETED));
        assertEq(_bal(provider), AMOUNT);
    }

    function test_ApproveThenReject_Reverts() public {
        uint256 id = _submitted();
        _approve(id);
        _expectFail(evaluator, abi.encodeCall(escrow.rejectJob, (id)), _invalid(S_COMPLETED));
        assertEq(_bal(provider), AMOUNT);
        assertEq(_bal(address(escrow)), 0);
    }

    function test_RejectThenApprove_Reverts() public {
        uint256 id = _submitted();
        uint256 clientBefore = _bal(client);
        _reject(id);
        _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), _invalid(S_REJECTED));
        assertEq(_bal(provider), 0);
        assertEq(_bal(client), clientBefore + AMOUNT);
    }

    function test_DoubleReclaim_Reverts() public {
        uint256 id = _funded();
        vm.warp(deadline + 1);
        _reclaim(id);
        _expectFail(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotReclaimable.selector));
        assertEq(_bal(address(escrow)), 0);
    }

    function test_ReclaimAfterComplete_Reverts() public {
        uint256 id = _submitted();
        _approve(id);
        vm.warp(block.timestamp + 365 days);
        _expectFail(client, abi.encodeCall(escrow.reclaim, (id)), abi.encodePacked(RathouseAgentEscrow.NotReclaimable.selector));
        assertEq(_bal(provider), AMOUNT);
    }

    function test_CancelAfterCancel_Reverts() public {
        uint256 id = _funded();
        _cancel(id);
        _expectFail(client, abi.encodeCall(escrow.cancelJob, (id)), _invalid(S_CANCELLED));
        assertEq(_bal(address(escrow)), 0);
    }

    function test_FundTwice_Reverts() public {
        uint256 id = _funded();
        _expectFail(client, abi.encodeCall(escrow.fundJob, (id)), _invalid(RathouseAgentEscrow.Status.Funded));
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Resubmit_Reverts() public {
        uint256 id = _submitted();
        _expectFail(
            provider,
            abi.encodeCall(escrow.submitDeliverable, (id, "ipfs://other", keccak256("other"))),
            _invalid(RathouseAgentEscrow.Status.Submitted)
        );
        RathouseAgentEscrow.Job memory j = escrow.getJob(id);
        assertEq(j.deliverableUrl, URL);
        assertEq(j.deliverableHash, CONTENT);
    }

    // ---------- terminal-state finality (every terminal status x every action) ----------

    function _assertFinal(uint256 id, RathouseAgentEscrow.Status s) internal {
        uint256 escrowBal = _bal(address(escrow));
        uint256 clientBal = _bal(client);
        uint256 providerBal = _bal(provider);
        for (uint256 pass; pass < 2; ++pass) {
            if (pass == 1) vm.warp(block.timestamp + 365 days);
            bytes memory inv = _invalid(s);
            _expectFail(client, abi.encodeCall(escrow.fundJob, (id)), inv);
            _expectFail(client, abi.encodeCall(escrow.cancelJob, (id)), inv);
            _expectFail(provider, abi.encodeCall(escrow.acceptJob, (id)), inv);
            _expectFail(provider, abi.encodeCall(escrow.submitDeliverable, (id, URL, CONTENT)), inv);
            _expectFail(evaluator, abi.encodeCall(escrow.approveJob, (id)), inv);
            _expectFail(evaluator, abi.encodeCall(escrow.rejectJob, (id)), inv);
            bytes memory nr = abi.encodePacked(RathouseAgentEscrow.NotReclaimable.selector);
            _expectFail(client, abi.encodeCall(escrow.reclaim, (id)), nr);
            bytes memory np = abi.encodePacked(RathouseAgentEscrow.NoPendingPayout.selector);
            _expectFail(client, abi.encodeCall(escrow.claimPayout, (id, client)), np);
            _expectFail(provider, abi.encodeCall(escrow.claimPayout, (id, provider)), np);
        }
        assertEq(uint8(_status(id)), uint8(s));
        assertEq(_bal(address(escrow)), escrowBal);
        assertEq(_bal(client), clientBal);
        assertEq(_bal(provider), providerBal);
    }

    function test_Terminal_Completed_NoTransitions() public {
        uint256 id = _toStatus(S_COMPLETED);
        _assertFinal(id, S_COMPLETED);
    }

    function test_Terminal_Rejected_NoTransitions() public {
        uint256 id = _toStatus(S_REJECTED);
        _assertFinal(id, S_REJECTED);
    }

    function test_Terminal_Cancelled_NoTransitions() public {
        uint256 id = _toStatus(S_CANCELLED);
        _assertFinal(id, S_CANCELLED);
    }

    function test_Terminal_Reclaimed_NoTransitions() public {
        uint256 id = _toStatus(S_RECLAIMED);
        _assertFinal(id, S_RECLAIMED);
    }

    function test_Terminal_CancelledFromCreated_NoTransitions() public {
        uint256 id = _create();
        _cancel(id);
        _assertFinal(id, S_CANCELLED);
    }

    function test_Terminal_ReclaimedFromSubmitted_NoTransitions() public {
        uint256 id = _submitted();
        vm.warp(block.timestamp + WINDOW + 1);
        _reclaim(id);
        _assertFinal(id, S_RECLAIMED);
    }
}
