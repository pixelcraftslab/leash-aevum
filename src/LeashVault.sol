// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title LeashVault — spend controls for AI agents that pay in tUSD8
/// @notice An owner keeps their tUSD8 in their own wallet and approves this contract.
///         They then hand an AI agent a *session key* with hard limits: a per-payment cap,
///         a rolling 24h cap, a lifetime cap, an expiry, and an allowlist of payees whose
///         on-chain names were confirmed (Confirmation of Payee). The agent signs EIP-712
///         payment intents; anyone may relay them. Payments over the per-payment or daily
///         cap are not refused: they are parked for the owner to approve or reject.
///         Payments to anyone off the allowlist, after expiry, after revocation, past the
///         lifetime cap, or for an invoice already paid always revert.
/// @author Pixelcraft
contract LeashVault is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    struct Session {
        address owner;
        uint64 expiresAt;
        bool revoked;
        uint128 perTxCap;
        uint128 dailyCap;
        uint128 totalCap;
        uint128 spentTotal;
        uint128 spentInWindow;
        uint64 windowStart;
        string label;
    }

    struct Payment {
        address session;
        address payee;
        uint256 amount;
        bytes32 invoiceId;
        string memo;
        uint256 nonce;
        uint256 deadline;
    }

    enum PendingStatus {
        None,
        Pending,
        Approved,
        Rejected,
        Expired
    }

    struct PendingPayment {
        address owner;
        address session;
        address payee;
        uint128 amount;
        uint64 createdAt;
        PendingStatus status;
        bytes32 invoiceId;
        string memo;
        string reason;
    }

    // -------------------------------------------------------------- constants

    bytes32 public constant PAYMENT_TYPEHASH = keccak256(
        "Payment(address session,address payee,uint256 amount,bytes32 invoiceId,string memo,uint256 nonce,uint256 deadline)"
    );
    uint64 public constant WINDOW = 1 days;
    uint64 public constant PENDING_TTL = 3 days;
    uint256 public constant MAX_NAME_BYTES = 64;

    IERC20 public immutable token;

    // ---------------------------------------------------------------- storage

    mapping(address sessionKey => Session) internal _sessions;
    mapping(address owner => address[]) internal _sessionsOf;
    mapping(address sessionKey => uint256) public nonces;
    /// payee allowlist per session: stores keccak256(name) the owner confirmed (0 = not allowed)
    mapping(address sessionKey => mapping(address payee => bytes32)) public confirmedName;
    mapping(address sessionKey => address[]) internal _payeesOf;

    /// Confirmation-of-Payee registry: a payee names its own address.
    mapping(address payee => string) public payeeName;

    mapping(address owner => bool) public paused;
    mapping(address owner => mapping(bytes32 invoiceId => bool)) public invoiceSettled;

    PendingPayment[] internal _pending;

    // ----------------------------------------------------------------- events

    event PayeeRegistered(address indexed payee, string name);
    event SessionGranted(
        address indexed owner,
        address indexed session,
        uint128 perTxCap,
        uint128 dailyCap,
        uint128 totalCap,
        uint64 expiresAt,
        string label
    );
    event SessionRevoked(address indexed owner, address indexed session);
    event PayeeAllowed(address indexed session, address indexed payee, string confirmedName);
    event PayeeRemoved(address indexed session, address indexed payee);
    event Paused(address indexed owner, bool paused);
    event Paid(
        address indexed owner,
        address indexed session,
        address indexed payee,
        uint256 amount,
        bytes32 invoiceId,
        string memo,
        address relayer
    );
    event ApprovalRequested(
        uint256 indexed id,
        address indexed owner,
        address indexed session,
        address payee,
        uint256 amount,
        bytes32 invoiceId,
        string reason
    );
    event PendingResolved(uint256 indexed id, PendingStatus status);

    // ----------------------------------------------------------------- errors

    error NotOwner();
    error BadSession();
    error SessionExists();
    error SessionInactive();
    error OwnerPaused();
    error PayeeNotAllowed();
    error PayeeNameChanged();
    error NameMismatch();
    error BadName();
    error BadAmount();
    error BadSignature();
    error BadNonce();
    error IntentExpired();
    error InvoiceAlreadySettled();
    error LifetimeCapExceeded();
    error NotPending();

    constructor(IERC20 token_) EIP712("LeashVault", "1") {
        token = token_;
    }

    // ------------------------------------------------- confirmation of payee

    /// @notice A payee publishes the name it wants payers to confirm before paying it.
    function registerPayee(string calldata name) external {
        uint256 len = bytes(name).length;
        if (len == 0 || len > MAX_NAME_BYTES) revert BadName();
        payeeName[msg.sender] = name;
        emit PayeeRegistered(msg.sender, name);
    }

    // ------------------------------------------------------- owner controls

    function grantSession(
        address sessionKey,
        uint128 perTxCap,
        uint128 dailyCap,
        uint128 totalCap,
        uint64 expiresAt,
        string calldata label
    ) external {
        if (sessionKey == address(0) || sessionKey == msg.sender) revert BadSession();
        if (_sessions[sessionKey].owner != address(0)) revert SessionExists();
        if (perTxCap == 0 || dailyCap < perTxCap || totalCap < dailyCap) revert BadAmount();
        if (expiresAt <= block.timestamp) revert SessionInactive();
        if (bytes(label).length > MAX_NAME_BYTES) revert BadName();

        _sessions[sessionKey] = Session({
            owner: msg.sender,
            expiresAt: expiresAt,
            revoked: false,
            perTxCap: perTxCap,
            dailyCap: dailyCap,
            totalCap: totalCap,
            spentTotal: 0,
            spentInWindow: 0,
            windowStart: uint64(block.timestamp),
            label: label
        });
        _sessionsOf[msg.sender].push(sessionKey);
        emit SessionGranted(msg.sender, sessionKey, perTxCap, dailyCap, totalCap, expiresAt, label);
    }

    /// @notice Instantly kills a session key. Irreversible: grant a new key instead.
    function revokeSession(address sessionKey) external {
        Session storage s = _ownedSession(sessionKey);
        s.revoked = true;
        emit SessionRevoked(msg.sender, sessionKey);
    }

    /// @notice Allow a payee for a session, but only if its registered name matches what
    ///         the owner expects (Confirmation of Payee). The confirmed name is pinned: if
    ///         the payee later renames itself, payments stop until the owner re-confirms.
    function allowPayee(address sessionKey, address payee, string calldata expectedName) external {
        _ownedSession(sessionKey);
        bytes32 registered = keccak256(bytes(payeeName[payee]));
        if (bytes(payeeName[payee]).length == 0 || registered != keccak256(bytes(expectedName))) {
            revert NameMismatch();
        }
        if (confirmedName[sessionKey][payee] == bytes32(0)) _payeesOf[sessionKey].push(payee);
        confirmedName[sessionKey][payee] = registered;
        emit PayeeAllowed(sessionKey, payee, expectedName);
    }

    function removePayee(address sessionKey, address payee) external {
        _ownedSession(sessionKey);
        confirmedName[sessionKey][payee] = bytes32(0);
        emit PayeeRemoved(sessionKey, payee);
    }

    /// @notice Kill switch for every session the caller owns.
    function setPaused(bool value) external {
        paused[msg.sender] = value;
        emit Paused(msg.sender, value);
    }

    // ------------------------------------------------------------- payments

    /// @notice Execute a payment intent signed by a session key. Anyone may relay it.
    ///         Pass an empty signature when the session key itself is the caller.
    /// @return settled true if paid now, false if parked for owner approval
    /// @return pendingId id of the parked request (only meaningful when settled == false)
    function pay(Payment calldata p, bytes calldata signature)
        external
        nonReentrant
        returns (bool settled, uint256 pendingId)
    {
        if (signature.length == 0) {
            if (msg.sender != p.session) revert BadSignature();
        } else if (ECDSA.recover(_hashTypedDataV4(_paymentStructHash(p)), signature) != p.session) {
            revert BadSignature();
        }
        if (block.timestamp > p.deadline) revert IntentExpired();
        if (p.nonce != nonces[p.session]) revert BadNonce();
        nonces[p.session] = p.nonce + 1;

        Session storage s = _sessions[p.session];
        address owner = s.owner;
        if (owner == address(0)) revert BadSession();
        if (s.revoked || block.timestamp >= s.expiresAt) revert SessionInactive();
        if (paused[owner]) revert OwnerPaused();
        if (p.amount == 0 || p.amount > type(uint128).max) revert BadAmount();

        bytes32 pinned = confirmedName[p.session][p.payee];
        if (pinned == bytes32(0)) revert PayeeNotAllowed();
        if (pinned != keccak256(bytes(payeeName[p.payee]))) revert PayeeNameChanged();
        if (invoiceSettled[owner][p.invoiceId]) revert InvoiceAlreadySettled();

        uint128 amount = uint128(p.amount);
        if (uint256(s.spentTotal) + amount > s.totalCap) revert LifetimeCapExceeded();

        _rollWindow(s);
        string memory reason;
        if (amount > s.perTxCap) reason = "over per-payment cap";
        else if (uint256(s.spentInWindow) + amount > s.dailyCap) reason = "over 24h cap";

        if (bytes(reason).length != 0) {
            pendingId = _pending.length;
            _pending.push(
                PendingPayment({
                    owner: owner,
                    session: p.session,
                    payee: p.payee,
                    amount: amount,
                    createdAt: uint64(block.timestamp),
                    status: PendingStatus.Pending,
                    invoiceId: p.invoiceId,
                    memo: p.memo,
                    reason: reason
                })
            );
            emit ApprovalRequested(pendingId, owner, p.session, p.payee, amount, p.invoiceId, reason);
            return (false, pendingId);
        }

        s.spentInWindow += amount;
        s.spentTotal += amount;
        invoiceSettled[owner][p.invoiceId] = true;
        token.safeTransferFrom(owner, p.payee, amount);
        emit Paid(owner, p.session, p.payee, amount, p.invoiceId, p.memo, msg.sender);
        return (true, 0);
    }

    /// @notice Owner approves a parked payment. Caps are bypassed by the owner's explicit
    ///         approval, but revocation, allowlist and duplicate-invoice checks still apply.
    function approvePending(uint256 id) external nonReentrant {
        PendingPayment storage q = _pendingOwned(id);
        if (block.timestamp > q.createdAt + PENDING_TTL) {
            q.status = PendingStatus.Expired;
            emit PendingResolved(id, PendingStatus.Expired);
            return;
        }
        Session storage s = _sessions[q.session];
        if (s.revoked) revert SessionInactive();
        bytes32 pinned = confirmedName[q.session][q.payee];
        if (pinned == bytes32(0)) revert PayeeNotAllowed();
        if (pinned != keccak256(bytes(payeeName[q.payee]))) revert PayeeNameChanged();
        if (invoiceSettled[q.owner][q.invoiceId]) revert InvoiceAlreadySettled();

        q.status = PendingStatus.Approved;
        invoiceSettled[q.owner][q.invoiceId] = true;
        s.spentTotal += q.amount;
        token.safeTransferFrom(q.owner, q.payee, q.amount);
        emit PendingResolved(id, PendingStatus.Approved);
        emit Paid(q.owner, q.session, q.payee, q.amount, q.invoiceId, q.memo, msg.sender);
    }

    function rejectPending(uint256 id) external {
        PendingPayment storage q = _pendingOwned(id);
        q.status = PendingStatus.Rejected;
        emit PendingResolved(id, PendingStatus.Rejected);
    }

    // ---------------------------------------------------------------- views

    function getSession(address sessionKey) external view returns (Session memory) {
        return _sessions[sessionKey];
    }

    function sessionsOf(address owner) external view returns (address[] memory) {
        return _sessionsOf[owner];
    }

    function payeesOf(address sessionKey) external view returns (address[] memory) {
        return _payeesOf[sessionKey];
    }

    function pendingCount() external view returns (uint256) {
        return _pending.length;
    }

    function getPending(uint256 id) external view returns (PendingPayment memory) {
        return _pending[id];
    }

    /// @notice What the session can still spend right now without owner approval.
    function headroom(address sessionKey) external view returns (uint256 perPayment, uint256 today, uint256 lifetime) {
        Session memory s = _sessions[sessionKey];
        if (s.owner == address(0) || s.revoked || block.timestamp >= s.expiresAt || paused[s.owner]) {
            return (0, 0, 0);
        }
        uint256 window = block.timestamp >= s.windowStart + WINDOW ? 0 : s.spentInWindow;
        lifetime = s.totalCap - s.spentTotal;
        today = s.dailyCap > window ? s.dailyCap - window : 0;
        if (today > lifetime) today = lifetime;
        perPayment = s.perTxCap < today ? s.perTxCap : today;
    }

    function paymentDigest(Payment calldata p) external view returns (bytes32) {
        return _hashTypedDataV4(_paymentStructHash(p));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ------------------------------------------------------------- internal

    function _paymentStructHash(Payment calldata p) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                PAYMENT_TYPEHASH,
                p.session,
                p.payee,
                p.amount,
                p.invoiceId,
                keccak256(bytes(p.memo)),
                p.nonce,
                p.deadline
            )
        );
    }

    function _rollWindow(Session storage s) internal {
        if (block.timestamp >= s.windowStart + WINDOW) {
            s.windowStart = uint64(block.timestamp);
            s.spentInWindow = 0;
        }
    }

    function _ownedSession(address sessionKey) internal view returns (Session storage s) {
        s = _sessions[sessionKey];
        if (s.owner != msg.sender) revert NotOwner();
    }

    function _pendingOwned(uint256 id) internal view returns (PendingPayment storage q) {
        if (id >= _pending.length) revert NotPending();
        q = _pending[id];
        if (q.owner != msg.sender) revert NotOwner();
        if (q.status != PendingStatus.Pending) revert NotPending();
    }
}
