// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";

/// Timing boundaries (8).
contract RathouseAgentEscrowTimingTest is EscrowTestBase {
    // ---------- fund ----------

    function test_Fund_OkOneSecondBeforeDeadline() public {
        uint256 id = _create();
        vm.warp(deadline - 1);
        _fund(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Funded));
    }

    function test_Fund_RevertsAtDeadline() public {
        uint256 id = _create();
        vm.warp(deadline);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.DeadlinePassed.selector);
        escrow.fundJob(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Created));
        assertEq(_bal(address(escrow)), 0);
    }

    // ---------- accept ----------

    function test_Accept_AllowedAtExactlyDeadline() public {
        uint256 id = _funded();
        vm.warp(deadline);
        _accept(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Accepted));
    }

    function test_Accept_RevertsAfterDeadline() public {
        uint256 id = _funded();
        vm.warp(deadline + 1);
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.DeadlinePassed.selector);
        escrow.acceptJob(id);
    }

    // ---------- submit ----------

    function test_Submit_AllowedAtExactlyDeadline() public {
        uint256 id = _accepted();
        vm.warp(deadline);
        _submit(id);
        RathouseAgentEscrow.Job memory j = escrow.getJob(id);
        assertEq(uint8(j.status), uint8(RathouseAgentEscrow.Status.Submitted));
        assertEq(j.submittedAt, deadline);
    }

    function test_Submit_RevertsAtDeadlinePlusOne() public {
        uint256 id = _accepted();
        vm.warp(deadline + 1);
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.DeadlinePassed.selector);
        escrow.submitDeliverable(id, URL, CONTENT);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Accepted));
    }

    // ---------- reclaim from Funded / Accepted ----------

    function test_Reclaim_FundedRevertsAtExactlyDeadline() public {
        uint256 id = _funded();
        vm.warp(deadline);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
    }

    function test_Reclaim_FundedWorksAtDeadlinePlusOne() public {
        uint256 id = _funded();
        uint256 before = _bal(client);
        vm.warp(deadline + 1);
        _reclaim(id);
        assertEq(_bal(client), before + AMOUNT);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Reclaimed));
    }

    function test_Reclaim_AcceptedRevertsAtExactlyDeadline() public {
        uint256 id = _accepted();
        vm.warp(deadline);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
    }

    function test_Reclaim_AcceptedWorksAtDeadlinePlusOne() public {
        uint256 id = _accepted();
        uint256 before = _bal(client);
        vm.warp(deadline + 1);
        _reclaim(id);
        assertEq(_bal(client), before + AMOUNT);
        assertEq(_bal(address(escrow)), 0);
    }

    function test_Reclaim_CreatedNeverReclaimable() public {
        uint256 id = _create();
        vm.warp(deadline + 100 days);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
    }

    // ---------- review window ----------

    function test_Approve_AllowedAtExactlySubmittedAtPlus7Days() public {
        uint256 id = _submitted();
        vm.warp(block.timestamp + WINDOW);
        _approve(id);
        assertEq(_bal(provider), AMOUNT);
    }

    function test_Approve_RevertsAfterWindow() public {
        uint256 id = _submitted();
        vm.warp(block.timestamp + WINDOW + 1);
        vm.prank(evaluator);
        vm.expectRevert(RathouseAgentEscrow.ReviewWindowClosed.selector);
        escrow.approveJob(id);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Reject_AllowedAtExactlySubmittedAtPlus7Days() public {
        uint256 id = _submitted();
        uint256 before = _bal(client);
        vm.warp(block.timestamp + WINDOW);
        _reject(id);
        assertEq(_bal(client), before + AMOUNT);
    }

    function test_Reject_RevertsAfterWindow() public {
        uint256 id = _submitted();
        vm.warp(block.timestamp + WINDOW + 1);
        vm.prank(evaluator);
        vm.expectRevert(RathouseAgentEscrow.ReviewWindowClosed.selector);
        escrow.rejectJob(id);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Reclaim_SubmittedRevertsBeforeAndAtWindowEnd() public {
        uint256 id = _submitted();
        uint64 at = escrow.getJob(id).submittedAt;
        vm.warp(at + 1);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
        vm.warp(at + WINDOW);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
        assertEq(_bal(address(escrow)), AMOUNT);
    }

    function test_Reclaim_SubmittedWorksAfterWindow_ThenApproveReverts() public {
        uint256 id = _submitted();
        uint256 before = _bal(client);
        uint64 at = escrow.getJob(id).submittedAt;
        vm.warp(at + WINDOW + 1);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit JobReclaimed(id, client, AMOUNT);
        _reclaim(id);
        assertEq(_bal(client), before + AMOUNT);
        assertEq(_bal(address(escrow)), 0);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Reclaimed));

        vm.prank(evaluator);
        vm.expectRevert(
            abi.encodeWithSelector(RathouseAgentEscrow.InvalidStatus.selector, RathouseAgentEscrow.Status.Reclaimed)
        );
        escrow.approveJob(id);
        assertEq(_bal(provider), 0);
    }

    function test_Reclaim_SubmittedAtDeadlineNotReclaimableUntilWindowEnds() public {
        uint256 id = _accepted();
        vm.warp(deadline);
        _submit(id);
        vm.warp(deadline + 1); // deadline passed but review window still open
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.NotReclaimable.selector);
        escrow.reclaim(id);
        // evaluator can still decide
        _approve(id);
        assertEq(_bal(provider), AMOUNT);
    }
}
