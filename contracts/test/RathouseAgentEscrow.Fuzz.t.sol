// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./RathouseAgentEscrow.Base.t.sol";
import {RathouseAgentEscrow} from "../RathouseAgentEscrow.sol";

/// Fuzz (13): conservation of balances across full approve / reject / reclaim / cancel paths.
contract RathouseAgentEscrowFuzzTest is EscrowTestBase {
    function _sum() internal view returns (uint256) {
        return _bal(client) + _bal(provider) + _bal(evaluator) + _bal(random) + _bal(address(escrow));
    }

    function testFuzz_FullApprovePath_ConservesBalances(uint256 amount) public {
        amount = bound(amount, 1, 1e12);
        uint256 total = _sum();
        uint256 clientStart = _bal(client);

        uint256 id = _createAmt(amount);
        _fund(id);
        assertEq(_bal(address(escrow)), amount);
        assertEq(_sum(), total);
        _accept(id);
        _submit(id);
        _approve(id);

        assertEq(_sum(), total, "total conserved");
        assertEq(_bal(address(escrow)), 0);
        assertEq(_bal(provider), amount);
        assertEq(_bal(client), clientStart - amount);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Completed));
    }

    function testFuzz_FullRejectPath_ConservesBalances(uint256 amount) public {
        amount = bound(amount, 1, 1e12);
        uint256 total = _sum();
        uint256 clientStart = _bal(client);

        uint256 id = _createAmt(amount);
        _fund(id);
        _accept(id);
        _submit(id);
        _reject(id);

        assertEq(_sum(), total, "total conserved");
        assertEq(_bal(address(escrow)), 0);
        assertEq(_bal(provider), 0);
        assertEq(_bal(client), clientStart);
        assertEq(uint8(_status(id)), uint8(RathouseAgentEscrow.Status.Rejected));
    }

    function testFuzz_ReclaimAndCancelPaths_ConserveBalances(uint256 amount, uint8 path) public {
        amount = bound(amount, 1, 1e12);
        uint256 total = _sum();
        uint256 clientStart = _bal(client);
        uint256 id = _createAmt(amount);
        _fund(id);
        path = uint8(bound(path, 0, 3));
        if (path == 0) {
            _cancel(id);
        } else if (path == 1) {
            vm.warp(deadline + 1);
            _reclaim(id);
        } else if (path == 2) {
            _accept(id);
            vm.warp(deadline + 1);
            _reclaim(id);
        } else {
            _accept(id);
            _submit(id);
            vm.warp(block.timestamp + WINDOW + 1);
            _reclaim(id);
        }
        assertEq(_sum(), total);
        assertEq(_bal(address(escrow)), 0);
        assertEq(_bal(client), clientStart);
        assertEq(_bal(provider), 0);
    }

    function testFuzz_BlockedPayee_DeferredThenClaimedExactly(uint256 amount, bool approvePath) public {
        amount = bound(amount, 1, 1e12);
        uint256 total = _sum() + 0;
        uint256 id = _createAmt(amount);
        _fund(id);
        _accept(id);
        _submit(id);
        address payee = approvePath ? provider : client;
        usdc.setBlocked(payee, true);
        if (approvePath) _approve(id);
        else _reject(id);

        assertEq(_bal(address(escrow)), amount);
        assertEq(escrow.pendingPayee(id), payee);

        vm.prank(payee);
        escrow.claimPayout(id, other);
        assertEq(_bal(other), amount);
        assertEq(_bal(address(escrow)), 0);
        assertEq(_sum() + _bal(other), total);
    }
}
