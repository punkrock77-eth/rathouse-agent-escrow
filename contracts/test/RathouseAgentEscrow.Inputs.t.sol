// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";
import {FeeOnTransferUSDC, BadDecimalsToken} from "../test-helpers/MockUSDC.sol";

/// Input validation (7) and fee-on-transfer token handling (9).
contract RathouseAgentEscrowInputsTest is EscrowTestBase {
    function _bytesOfLength(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i; i < n; ++i) {
            b[i] = "a";
        }
        return string(b);
    }

    // ---------- constructor ----------

    function test_Constructor_ZeroAddressReverts() public {
        vm.expectRevert(RathouseAgentEscrow.InvalidTokenAddress.selector);
        new RathouseAgentEscrow(address(0));
    }

    function test_Constructor_NonContractReverts() public {
        vm.expectRevert(RathouseAgentEscrow.TokenHasNoCode.selector);
        new RathouseAgentEscrow(makeAddr("eoa"));
    }

    function test_Constructor_NonSixDecimalsReverts() public {
        BadDecimalsToken bad = new BadDecimalsToken();
        vm.expectRevert(RathouseAgentEscrow.InvalidTokenDecimals.selector);
        new RathouseAgentEscrow(address(bad));
    }

    function test_Constructor_ContractWithoutDecimalsReverts() public {
        vm.expectRevert();
        new RathouseAgentEscrow(address(this));
    }

    // ---------- createJob ----------

    function test_CreateJob_ZeroAmountReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidAmount.selector);
        escrow.createJob(TITLE, SPEC, provider, evaluator, 0, deadline);
    }

    function test_CreateJob_DeadlineNowReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidDeadline.selector);
        escrow.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, uint64(block.timestamp));
    }

    function test_CreateJob_DeadlinePastReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidDeadline.selector);
        escrow.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, uint64(block.timestamp - 1));
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidDeadline.selector);
        escrow.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, 0);
    }

    function test_CreateJob_DeadlineNextSecondOk() public {
        vm.prank(client);
        uint256 id = escrow.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, uint64(block.timestamp + 1));
        assertEq(id, 1);
    }

    function test_CreateJob_EvaluatorEqualsProviderReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidEvaluator.selector);
        escrow.createJob(TITLE, SPEC, provider, provider, AMOUNT, deadline);
    }

    function test_CreateJob_EvaluatorEqualsClientReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidEvaluator.selector);
        escrow.createJob(TITLE, SPEC, provider, client, AMOUNT, deadline);
    }

    function test_CreateJob_ProviderEqualsClientReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidProvider.selector);
        escrow.createJob(TITLE, SPEC, client, evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_ZeroProviderReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidProvider.selector);
        escrow.createJob(TITLE, SPEC, address(0), evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_ZeroEvaluatorReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidEvaluator.selector);
        escrow.createJob(TITLE, SPEC, provider, address(0), AMOUNT, deadline);
    }

    function test_CreateJob_EmptyTitleReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidTitle.selector);
        escrow.createJob("", SPEC, provider, evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_TitleTooLongReverts() public {
        string memory t = _bytesOfLength(81);
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidTitle.selector);
        escrow.createJob(t, SPEC, provider, evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_TitleExactly80BytesOk() public {
        string memory t = _bytesOfLength(80);
        vm.prank(client);
        uint256 id = escrow.createJob(t, SPEC, provider, evaluator, AMOUNT, deadline);
        assertEq(escrow.getJob(id).title, t);
    }

    function test_CreateJob_MultibyteTitleCountsBytes() public {
        // 41 x 2-byte chars = 82 bytes > 80 though only 41 characters
        bytes memory b = new bytes(82);
        for (uint256 i; i < 82; i += 2) {
            b[i] = 0xc3;
            b[i + 1] = 0xa9;
        }
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidTitle.selector);
        escrow.createJob(string(b), SPEC, provider, evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_ZeroSpecHashReverts() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidSpecHash.selector);
        escrow.createJob(TITLE, bytes32(0), provider, evaluator, AMOUNT, deadline);
    }

    function test_CreateJob_FailedCreateDoesNotIncrementCount() public {
        vm.prank(client);
        vm.expectRevert(RathouseAgentEscrow.InvalidAmount.selector);
        escrow.createJob(TITLE, SPEC, provider, evaluator, 0, deadline);
        assertEq(escrow.jobCount(), 0);
    }

    // ---------- submitDeliverable ----------

    function test_Submit_EmptyUrlReverts() public {
        uint256 id = _accepted();
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.InvalidUrl.selector);
        escrow.submitDeliverable(id, "", CONTENT);
    }

    function test_Submit_UrlTooLongReverts() public {
        uint256 id = _accepted();
        string memory u = _bytesOfLength(257);
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.InvalidUrl.selector);
        escrow.submitDeliverable(id, u, CONTENT);
    }

    function test_Submit_UrlExactly256BytesOk() public {
        uint256 id = _accepted();
        string memory u = _bytesOfLength(256);
        vm.prank(provider);
        escrow.submitDeliverable(id, u, CONTENT);
        assertEq(escrow.getJob(id).deliverableUrl, u);
    }

    function test_Submit_ZeroContentHashReverts() public {
        uint256 id = _accepted();
        vm.prank(provider);
        vm.expectRevert(RathouseAgentEscrow.InvalidContentHash.selector);
        escrow.submitDeliverable(id, URL, bytes32(0));
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Accepted));
    }

    // ---------- (9) fee-on-transfer ----------

    function test_FeeOnTransferToken_FundRevertsAndStatusStaysCreated() public {
        FeeOnTransferUSDC fot = new FeeOnTransferUSDC();
        RathouseAgentEscrow e = new RathouseAgentEscrow(address(fot));
        fot.mint(client, 10_000e6);
        vm.startPrank(client);
        fot.approve(address(e), type(uint256).max);
        uint256 id = e.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, deadline);

        vm.expectRevert(RathouseAgentEscrow.ReceivedAmountMismatch.selector);
        e.fundJob(id);
        vm.stopPrank();

        assertEq(uint8(e.getJob(id).status), uint8(RathouseAgentEscrow.Status.Created));
        assertEq(fot.balanceOf(address(e)), 0);
        assertEq(fot.balanceOf(client), 10_000e6);
    }

    function test_FeeOnTransferToken_ClientCanStillCancelCreated() public {
        FeeOnTransferUSDC fot = new FeeOnTransferUSDC();
        RathouseAgentEscrow e = new RathouseAgentEscrow(address(fot));
        fot.mint(client, 10_000e6);
        vm.startPrank(client);
        fot.approve(address(e), type(uint256).max);
        uint256 id = e.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, deadline);
        vm.expectRevert(RathouseAgentEscrow.ReceivedAmountMismatch.selector);
        e.fundJob(id);
        e.cancelJob(id);
        vm.stopPrank();
        assertEq(uint8(e.getJob(id).status), uint8(RathouseAgentEscrow.Status.Cancelled));
    }

    function test_Fund_InsufficientBalanceOrAllowanceReverts() public {
        address poor = makeAddr("poor");
        vm.prank(poor);
        uint256 id = escrow.createJob(TITLE, SPEC, provider, evaluator, AMOUNT, deadline);
        vm.prank(poor);
        vm.expectRevert();
        escrow.fundJob(id);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Created));
    }
}
