// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";
import {MockUSDC} from "../test-helpers/MockUSDC.sol";

abstract contract EscrowTestBase is Test {
    RathouseAgentEscrow internal escrow;
    MockUSDC internal usdc;

    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal evaluator = makeAddr("evaluator");
    address internal random = makeAddr("random");
    address internal other = makeAddr("other");

    uint256 internal constant AMOUNT = 1_000e6;
    uint64 internal constant WINDOW = 7 days;
    bytes32 internal constant SPEC = keccak256("spec");
    bytes32 internal constant CONTENT = keccak256("content");
    string internal constant TITLE = "Build a thing";
    string internal constant URL = "ipfs://deliverable";

    uint64 internal deadline;

    // Re-declared events so tests can use them with vm.expectEmit.
    event JobCreated(
        uint256 indexed jobId,
        address indexed client,
        address indexed provider,
        address evaluator,
        uint256 amount,
        uint64 deadline,
        bytes32 specHash,
        string title
    );
    event JobFunded(uint256 indexed jobId, address indexed client, uint256 amount);
    event JobAccepted(uint256 indexed jobId, address indexed provider);
    event DeliverableSubmitted(uint256 indexed jobId, address indexed provider, string url, bytes32 contentHash);
    event JobCompleted(uint256 indexed jobId, address indexed evaluator, address indexed provider, uint256 amount);
    event JobRejected(uint256 indexed jobId, address indexed evaluator, address indexed client, uint256 amount);
    event PayoutDeferred(uint256 indexed jobId, address indexed payee, uint256 amount);
    event PayoutClaimed(uint256 indexed jobId, address indexed payee, address indexed to, uint256 amount);
    event JobCancelled(uint256 indexed jobId, address indexed client, uint256 refunded);
    event JobReclaimed(uint256 indexed jobId, address indexed client, uint256 amount);

    function setUp() public virtual {
        vm.warp(1_000_000);
        deadline = uint64(block.timestamp + 1 days);
        usdc = new MockUSDC();
        escrow = new RathouseAgentEscrow(address(usdc));
        usdc.mint(client, 1_000_000e6);
        vm.prank(client);
        usdc.approve(address(escrow), type(uint256).max);
    }

    // ---------- step helpers ----------

    function _createAmt(uint256 amount) internal returns (uint256) {
        vm.prank(client);
        return escrow.createJob(TITLE, SPEC, provider, evaluator, amount, deadline);
    }

    function _create() internal returns (uint256) {
        return _createAmt(AMOUNT);
    }

    function _fund(uint256 id) internal {
        vm.prank(client);
        escrow.fundJob(id);
    }

    function _accept(uint256 id) internal {
        vm.prank(provider);
        escrow.acceptJob(id);
    }

    function _submit(uint256 id) internal {
        vm.prank(provider);
        escrow.submitDeliverable(id, URL, CONTENT);
    }

    function _approve(uint256 id) internal {
        vm.prank(evaluator);
        escrow.approveJob(id);
    }

    function _reject(uint256 id) internal {
        vm.prank(evaluator);
        escrow.rejectJob(id);
    }

    function _reclaim(uint256 id) internal {
        vm.prank(client);
        escrow.reclaim(id);
    }

    function _cancel(uint256 id) internal {
        vm.prank(client);
        escrow.cancelJob(id);
    }

    function _funded() internal returns (uint256 id) {
        id = _create();
        _fund(id);
    }

    function _accepted() internal returns (uint256 id) {
        id = _funded();
        _accept(id);
    }

    function _submitted() internal returns (uint256 id) {
        id = _accepted();
        _submit(id);
    }

    /// @dev Drives a fresh job to the given terminal/non-terminal status (may advance time for Reclaimed).
    function _toStatus(RathouseAgentEscrow.Status s) internal returns (uint256 id) {
        RathouseAgentEscrow.Status S = s;
        if (S == RathouseAgentEscrow.Status.Created) return _create();
        if (S == RathouseAgentEscrow.Status.Funded) return _funded();
        if (S == RathouseAgentEscrow.Status.Accepted) return _accepted();
        if (S == RathouseAgentEscrow.Status.Submitted) return _submitted();
        if (S == RathouseAgentEscrow.Status.Completed) {
            id = _submitted();
            _approve(id);
        } else if (S == RathouseAgentEscrow.Status.Rejected) {
            id = _submitted();
            _reject(id);
        } else if (S == RathouseAgentEscrow.Status.Cancelled) {
            id = _funded();
            _cancel(id);
        } else if (S == RathouseAgentEscrow.Status.Reclaimed) {
            id = _funded();
            vm.warp(deadline + 1);
            _reclaim(id);
            vm.warp(deadline - 1 days);
        } else {
            revert("bad status");
        }
    }

    function _status(uint256 id) internal view returns (RathouseAgentEscrow.Status) {
        return escrow.getJob(id).status;
    }

    function _bal(address a) internal view returns (uint256) {
        return usdc.balanceOf(a);
    }
}
