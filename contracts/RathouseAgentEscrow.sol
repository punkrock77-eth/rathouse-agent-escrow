// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title RathouseAgentEscrow
 * @notice USDC escrow for hiring AI agents and freelancers on Arc Testnet.
 * @dev The client creates and funds a job; the provider accepts and submits work;
 * an independent evaluator approves payment or rejects the submitted work.
 *
 * State machine (Completed, Rejected, Cancelled and Reclaimed are terminal):
 *
 * None -> Created -> Funded -> Accepted -> Submitted -> Completed
 * Created -------------------------------> Cancelled
 * Funded --------------------------------> Cancelled
 * Funded ----(deadline expired)-----------> Reclaimed
 * Accepted --(deadline expired)-----------> Reclaimed
 * Submitted -----------------------------> Rejected
 * Submitted -(review window expired)-----> Reclaimed
 *
 * Every terminal transition is final before any token transfer. If the token refuses the
 * payout (for example the payee is blocklisted by the USDC issuer) the amount stays escrowed
 * as a credit only that payee can collect with claimPayout, to any address they choose.
 *
 * Reclaim from Funded or Accepted requires an expired deadline. Reclaim from
 * Submitted requires an expired review window. Only the client may reclaim.
 * Compared with ERC-8183, this focused, ERC-8183-style workflow adds an explicit
 * Accepted step, requires the evaluator to differ from the client (and provider),
 * permits evaluator rejection only after submission, restricts reclamation to
 * the client, and limits evaluation to a seven-day review window.
 * No claim of full ERC-8183 interface compatibility is made.
 */
contract RathouseAgentEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint64 public constant REVIEW_WINDOW = 7 days;
    uint256 public constant MAX_TITLE_BYTES = 80;
    uint256 public constant MAX_URL_BYTES = 256;

    enum Status {
        None,
        Created,
        Funded,
        Accepted,
        Submitted,
        Completed,
        Rejected,
        Cancelled,
        Reclaimed
    }

    struct Job {
        address client;
        address provider;
        address evaluator;
        uint64 deadline;
        uint64 submittedAt;
        Status status;
        uint256 amount;
        bytes32 specHash;
        bytes32 deliverableHash;
        string title;
        string deliverableUrl;
    }

    IERC20 public immutable usdc;
    mapping(uint256 => Job) private jobs;
    uint256 public jobCount;

    /// @notice Address entitled to claimPayout for a job whose terminal transfer failed (zero if none).
    mapping(uint256 => address) public pendingPayee;

    error JobNotFound();
    error NotClient();
    error NotProvider();
    error NotEvaluator();
    error InvalidStatus(Status current);
    error InvalidTokenAddress();
    error TokenHasNoCode();
    error InvalidTokenDecimals();
    error InvalidTitle();
    error InvalidSpecHash();
    error InvalidProvider();
    error InvalidEvaluator();
    error InvalidAmount();
    error InvalidDeadline();
    error InvalidUrl();
    error InvalidContentHash();
    error DeadlinePassed();
    error ReviewWindowClosed();
    error NotReclaimable();
    error ReceivedAmountMismatch();
    error NoPendingPayout();
    error InvalidRecipient();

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

    /// @param usdc_ Deployed six-decimal USDC token used for every job.
    constructor(address usdc_) {
        if (usdc_ == address(0)) revert InvalidTokenAddress();
        if (usdc_.code.length == 0) revert TokenHasNoCode();
        if (IERC20Metadata(usdc_).decimals() != 6) revert InvalidTokenDecimals();
        usdc = IERC20(usdc_);
    }

    /// @notice Creates an unfunded job with distinct client, provider and evaluator.
    function createJob(
        string calldata title,
        bytes32 specHash,
        address provider,
        address evaluator,
        uint256 amount,
        uint64 deadline
    ) external nonReentrant returns (uint256 id) {
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE_BYTES) revert InvalidTitle();
        if (specHash == bytes32(0)) revert InvalidSpecHash();
        if (provider == address(0) || provider == msg.sender) revert InvalidProvider();
        if (evaluator == address(0) || evaluator == msg.sender || evaluator == provider) {
            revert InvalidEvaluator();
        }
        if (amount == 0) revert InvalidAmount();
        if (deadline <= block.timestamp) revert InvalidDeadline();

        id = ++jobCount;
        Job storage job = jobs[id];
        job.client = msg.sender;
        job.provider = provider;
        job.evaluator = evaluator;
        job.deadline = deadline;
        job.status = Status.Created;
        job.amount = amount;
        job.specHash = specHash;
        _setTitle(job, title);

        _emitCreated(id, job);
    }

    /// @notice Funds a created job with exactly its specified USDC amount.
    function fundJob(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.client) revert NotClient();
        if (job.status != Status.Created) revert InvalidStatus(job.status);
        if (block.timestamp >= job.deadline) revert DeadlinePassed();

        job.status = Status.Funded;
        uint256 balanceBefore = usdc.balanceOf(address(this));
        usdc.safeTransferFrom(job.client, address(this), job.amount);
        uint256 balanceAfter = usdc.balanceOf(address(this));
        if (balanceAfter < balanceBefore || balanceAfter - balanceBefore != job.amount) {
            revert ReceivedAmountMismatch();
        }

        emit JobFunded(id, job.client, job.amount);
    }

    /// @notice Cancels an unaccepted job and refunds it if funded.
    function cancelJob(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.client) revert NotClient();
        Status current = job.status;
        if (current != Status.Created && current != Status.Funded) revert InvalidStatus(current);

        uint256 refunded = current == Status.Funded ? job.amount : 0;
        job.status = Status.Cancelled;
        emit JobCancelled(id, job.client, refunded);

        if (refunded != 0) _release(id, job.client, refunded);
    }

    /// @notice Commits the provider to a funded job, ending client cancellation.
    function acceptJob(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.provider) revert NotProvider();
        if (job.status != Status.Funded) revert InvalidStatus(job.status);
        if (block.timestamp > job.deadline) revert DeadlinePassed();

        job.status = Status.Accepted;
        emit JobAccepted(id, job.provider);
    }

    /// @notice Records the sole deliverable submission and starts its review window.
    function submitDeliverable(uint256 id, string calldata url, bytes32 contentHash) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.provider) revert NotProvider();
        if (job.status != Status.Accepted) revert InvalidStatus(job.status);
        if (block.timestamp > job.deadline) revert DeadlinePassed();
        uint256 urlLength = bytes(url).length;
        if (urlLength == 0 || urlLength > MAX_URL_BYTES) revert InvalidUrl();
        if (contentHash == bytes32(0)) revert InvalidContentHash();

        job.deliverableUrl = url;
        job.deliverableHash = contentHash;
        job.submittedAt = uint64(block.timestamp);
        job.status = Status.Submitted;

        emit DeliverableSubmitted(id, job.provider, url, contentHash);
    }

    /// @notice Approves submitted work within the review window and pays the provider.
    function approveJob(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.evaluator) revert NotEvaluator();
        if (job.status != Status.Submitted) revert InvalidStatus(job.status);
        if (block.timestamp > uint256(job.submittedAt) + REVIEW_WINDOW) revert ReviewWindowClosed();

        job.status = Status.Completed;
        emit JobCompleted(id, job.evaluator, job.provider, job.amount);

        _release(id, job.provider, job.amount);
    }

    /// @notice Lets the payee of a deferred payout (provider or client) collect it, optionally
    /// to a different address (for example if the payee address is blocked by the token issuer).
    function claimPayout(uint256 id, address to) external nonReentrant {
        Job storage job = _getJob(id);
        address payee = pendingPayee[id];
        if (payee == address(0) || msg.sender != payee) revert NoPendingPayout();
        if (to == address(0)) revert InvalidRecipient();

        pendingPayee[id] = address(0);
        usdc.safeTransfer(to, job.amount);

        emit PayoutClaimed(id, payee, to, job.amount);
    }

    /// @notice Rejects submitted work within the review window and refunds the client.
    function rejectJob(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.evaluator) revert NotEvaluator();
        if (job.status != Status.Submitted) revert InvalidStatus(job.status);
        if (block.timestamp > uint256(job.submittedAt) + REVIEW_WINDOW) revert ReviewWindowClosed();

        job.status = Status.Rejected;
        emit JobRejected(id, job.evaluator, job.client, job.amount);

        _release(id, job.client, job.amount);
    }

    /// @notice Refunds the client after a missed deadline or evaluator silence.
    function reclaim(uint256 id) external nonReentrant {
        Job storage job = _getJob(id);
        if (msg.sender != job.client) revert NotClient();
        Status current = job.status;
        bool deadlineExpired =
            (current == Status.Funded || current == Status.Accepted) && block.timestamp > job.deadline;
        bool reviewExpired =
            current == Status.Submitted && block.timestamp > uint256(job.submittedAt) + REVIEW_WINDOW;
        if (!deadlineExpired && !reviewExpired) revert NotReclaimable();

        job.status = Status.Reclaimed;
        emit JobReclaimed(id, job.client, job.amount);

        _release(id, job.client, job.amount);
    }

    /// @notice Returns a complete job; unknown identifiers revert.
    function getJob(uint256 id) public view returns (Job memory) {
        return _getJob(id);
    }

    /// @dev Pays a terminal-state amount out of escrow. The job status is always final before this
    /// runs. If the token refuses the transfer (for example an issuer blocklist on the payee),
    /// the amount stays escrowed as a credit only that payee can claim with claimPayout, so a
    /// blocked address can never make a job impossible to finalize or let the other party take it.
    function _release(uint256 id, address payee, uint256 amount) private {
        try usdc.transfer(payee, amount) returns (bool ok) {
            if (ok) return;
        } catch {}
        pendingPayee[id] = payee;
        emit PayoutDeferred(id, payee, amount);
    }

    /// @dev Stores the title in its own frame to keep createJob within the stack limit.
    function _setTitle(Job storage job, string calldata title) private {
        job.title = title;
    }

    /// @dev Emits JobCreated from storage to keep createJob within the stack limit.
    function _emitCreated(uint256 id, Job storage job) private {
        emit JobCreated(
            id, job.client, job.provider, job.evaluator, job.amount, job.deadline, job.specHash, job.title
        );
    }

    function _getJob(uint256 id) private view returns (Job storage job) {
        job = jobs[id];
        if (job.status == Status.None) revert JobNotFound();
    }
}
