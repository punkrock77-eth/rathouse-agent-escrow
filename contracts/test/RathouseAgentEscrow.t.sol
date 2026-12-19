// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";

/// Core lifecycle: deployment, happy path, reject, reclaim, cancel, getJob/jobCount.
contract RathouseAgentEscrowTest is EscrowTestBase {
    RathouseAgentEscrow.Status internal constant CREATED = RathouseAgentEscrow.Status.Created;

    // ---------- deployment ----------

    function test_ConstructorStoresToken() public view {
        assertEq(address(escrow.usdc()), address(usdc));
        assertEq(escrow.jobCount(), 0);
        assertEq(escrow.REVIEW_WINDOW(), 7 days);
    }

    // ---------- (1) happy path ----------

    function test_HappyPath_CreateFundAcceptSubmitApprove() public {
        uint256 clientStart = _bal(client);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit JobCreated(1, client, provider, evaluator, AMOUNT, deadline, SPEC, TITLE);
        uint256 id = _create();
        assertEq(id, 1);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Created));

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobFunded(id, client, AMOUNT);
        _fund(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Funded));
        assertEq(_bal(address(escrow)), AMOUNT);
        assertEq(_bal(client), clientStart - AMOUNT);

        vm.expectEmit(true, true, false, false, address(escrow));
        emit JobAccepted(id, provider);
        _accept(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Accepted));

        vm.expectEmit(true, true, false, true, address(escrow));
        emit DeliverableSubmitted(id, provider, URL, CONTENT);
        _submit(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Submitted));
        assertEq(_bal(address(escrow)), AMOUNT);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit JobCompleted(id, evaluator, provider, AMOUNT);
        _approve(id);

        assertEq(_bal(provider), AMOUNT);
        assertEq(_bal(address(escrow)), 0);
        assertEq(_bal(client), clientStart - AMOUNT);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Completed));
        assertEq(escrow.pendingPayee(id), address(0));
    }

    // ---------- (2) reject ----------

    function test_Reject_RefundsClientExactly() public {
        uint256 clientStart = _bal(client);
        uint256 id = _submitted();

        vm.expectEmit(true, true, true, true, address(escrow));
        emit JobRejected(id, evaluator, client, AMOUNT);
        _reject(id);

        assertEq(_bal(client), clientStart);
        assertEq(_bal(provider), 0);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Rejected));
    }

    // ---------- (3) reclaim ----------

    function test_Reclaim_FromFundedAfterDeadline() public {
        uint256 clientStart = _bal(client);
        uint256 id = _funded();
        vm.warp(deadline + 1);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobReclaimed(id, client, AMOUNT);
        _reclaim(id);

        assertEq(_bal(client), clientStart);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Reclaimed));
    }

    function test_Reclaim_FromAcceptedAfterDeadlineNoSubmission() public {
        uint256 clientStart = _bal(client);
        uint256 id = _accepted();
        vm.warp(deadline + 1);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobReclaimed(id, client, AMOUNT);
        _reclaim(id);

        assertEq(_bal(client), clientStart);
        assertEq(_bal(provider), 0);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Reclaimed));
    }

    // ---------- (4) cancel ----------

    function test_Cancel_WhileCreated_NoTokenMovement() public {
        uint256 clientStart = _bal(client);
        uint256 id = _create();

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobCancelled(id, client, 0);
        _cancel(id);

        assertEq(_bal(client), clientStart);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Cancelled));
    }

    function test_Cancel_WhileFunded_RefundsExactly() public {
        uint256 clientStart = _bal(client);
        uint256 id = _funded();
        assertEq(_bal(client), clientStart - AMOUNT);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobCancelled(id, client, AMOUNT);
        _cancel(id);

        assertEq(_bal(client), clientStart);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Cancelled));
    }

    function test_Cancel_AfterAccepted_Reverts() public {
        uint256 id = _accepted();
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(RathouseAgentEscrow.InvalidStatus.selector, RathouseAgentEscrow.Status.Accepted)
        );
        escrow.cancelJob(id);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    // ---------- (11) getJob / jobCount ----------

    function test_GetJob_UnknownIdReverts() public {
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.getJob(0);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.getJob(1);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.getJob(type(uint256).max);
    }

    function test_ActionsOnUnknownIdRevertJobNotFound() public {
        vm.startPrank(client);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.fundJob(99);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.cancelJob(99);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.reclaim(99);
        vm.expectRevert(RathouseAgentEscrow.JobNotFound.selector);
        escrow.claimPayout(99, client);
        vm.stopPrank();
    }

    function test_JobCountIncrementsAndIdsSequential() public {
        assertEq(escrow.jobCount(), 0);
        assertEq(_create(), 1);
        assertEq(escrow.jobCount(), 1);
        assertEq(_create(), 2);
        assertEq(_create(), 3);
        assertEq(escrow.jobCount(), 3);
    }

    function test_GetJob_ReturnsAllFields() public {
        uint256 id = _create();
        RathouseAgentEscrow.Job memory j = escrow.getJob(id);
        assertEq(j.client, client);
        assertEq(j.provider, provider);
        assertEq(j.evaluator, evaluator);
        assertEq(j.deadline, deadline);
        assertEq(j.submittedAt, 0);
        assertEq(uint8(j.status), uint8(CREATED));
        assertEq(j.amount, AMOUNT);
        assertEq(j.specHash, SPEC);
        assertEq(j.deliverableHash, bytes32(0));
        assertEq(j.title, TITLE);
        assertEq(j.deliverableUrl, "");

        _fund(id);
        _accept(id);
        vm.warp(block.timestamp + 123);
        _submit(id);

        j = escrow.getJob(id);
        assertEq(uint8(j.status), uint8(RathouseAgentEscrow.Status.Submitted));
        assertEq(j.submittedAt, uint64(block.timestamp));
        assertEq(j.deliverableUrl, URL);
        assertEq(j.deliverableHash, CONTENT);
        assertEq(j.title, TITLE);
        assertEq(j.specHash, SPEC);
        assertEq(j.amount, AMOUNT);
    }

    function test_JobsAreIndependent() public {
        uint256 a = _create();
        uint256 b = _createAmt(5e6);
        _fund(a);
        assertEq(uint8(_status(a)), uint8(RathouseAgentEscrow.Status.Funded));
        assertEq(uint8(_status(b)), uint8(RathouseAgentEscrow.Status.Created));
        assertEq(escrow.getJob(b).amount, 5e6);
    }
}
