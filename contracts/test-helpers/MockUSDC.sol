// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev 6-decimal mock USDC with a settable blocklist (blocked from/to makes transfers revert).
contract MockUSDC is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Mock USDC", "mUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address who, bool isBlocked) external {
        blocked[who] = isBlocked;
    }

    function _update(address from, address to, uint256 value) internal virtual override {
        require(!blocked[from], "blocked from");
        require(!blocked[to], "blocked to");
        super._update(from, to, value);
    }
}

/// @dev Burns 1% of every transfer (both from/to non-zero), so receivers get less than sent.
contract FeeOnTransferUSDC is MockUSDC {
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && value >= 100) {
            uint256 fee = value / 100;
            super._update(from, address(0xdead), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @dev Token that is not 6 decimals.
contract BadDecimalsToken is ERC20 {
    constructor() ERC20("Bad", "BAD") {}

    function decimals() public pure override returns (uint8) {
        return 18;
    }
}

/// @dev ERC-777-style token: calls onHook() on `hookTarget` before it sends (from) and after it receives (to).
contract HookUSDC is MockUSDC {
    address public hookTarget;

    function setHookTarget(address t) external {
        hookTarget = t;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && from == hookTarget) {
            IHook(hookTarget).onHook();
        }
        super._update(from, to, value);
        if (to != address(0) && to == hookTarget) {
            IHook(hookTarget).onHook();
        }
    }
}

interface IHook {
    function onHook() external;
}

/// @dev Contract acting as a job party. Executes arbitrary calls and, when the token hooks it, re-enters
/// the escrow with a configured list of calls, recording each outcome.
contract ReentrantActor is IHook {
    address public escrow;
    bytes[] public reentryCalls;
    bool[] public reentryResults;
    bytes[] public reentryReturns;
    uint256 public hookCount;
    bool public armed;

    function exec(address target, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = target.call(data);
    }

    function arm(address escrow_, bytes[] calldata calls) external {
        escrow = escrow_;
        delete reentryCalls;
        delete reentryResults;
        delete reentryReturns;
        for (uint256 i; i < calls.length; ++i) {
            reentryCalls.push(calls[i]);
        }
        armed = true;
    }

    function resultsLength() external view returns (uint256) {
        return reentryResults.length;
    }

    function onHook() external override {
        hookCount++;
        if (!armed) return;
        for (uint256 i; i < reentryCalls.length; ++i) {
            (bool ok, bytes memory ret) = escrow.call(reentryCalls[i]);
            reentryResults.push(ok);
            reentryReturns.push(ret);
        }
    }
}
