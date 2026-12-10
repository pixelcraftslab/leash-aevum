// Shared ABI + chain config for the web app, Netlify Functions and scripts.
import { parseAbi, defineChain } from 'viem';

export const aevum = defineChain({
  id: 44005,
  name: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc-test.qday.info'] } },
  blockExplorers: { default: { name: 'Aevum Explorer', url: 'https://explorer-test.qday.info' } },
  testnet: true,
});

export const TUSD8 = '0x456569838f1d43009A91ebA4263147Afd7233483';

export const vaultAbi = parseAbi([
  'struct Session { address owner; uint64 expiresAt; bool revoked; uint128 perTxCap; uint128 dailyCap; uint128 totalCap; uint128 spentTotal; uint128 spentInWindow; uint64 windowStart; string label; }',
  'struct Payment { address session; address payee; uint256 amount; bytes32 invoiceId; string memo; uint256 nonce; uint256 deadline; }',
  'struct PendingPayment { address owner; address session; address payee; uint128 amount; uint64 createdAt; uint8 status; bytes32 invoiceId; string memo; string reason; }',
  'function token() view returns (address)',
  'function registerPayee(string name)',
  'function payeeName(address) view returns (string)',
  'function grantSession(address sessionKey, uint128 perTxCap, uint128 dailyCap, uint128 totalCap, uint64 expiresAt, string label)',
  'function revokeSession(address sessionKey)',
  'function allowPayee(address sessionKey, address payee, string expectedName)',
  'function removePayee(address sessionKey, address payee)',
  'function setPaused(bool value)',
  'function paused(address) view returns (bool)',
  'function pay(Payment p, bytes signature) returns (bool settled, uint256 pendingId)',
  'function approvePending(uint256 id)',
  'function rejectPending(uint256 id)',
  'function getSession(address) view returns (Session)',
  'function sessionsOf(address) view returns (address[])',
  'function payeesOf(address) view returns (address[])',
  'function confirmedName(address, address) view returns (bytes32)',
  'function nonces(address) view returns (uint256)',
  'function invoiceSettled(address, bytes32) view returns (bool)',
  'function pendingCount() view returns (uint256)',
  'function getPending(uint256) view returns (PendingPayment)',
  'function headroom(address) view returns (uint256 perPayment, uint256 today, uint256 lifetime)',
  'event PayeeRegistered(address indexed payee, string name)',
  'event SessionGranted(address indexed owner, address indexed session, uint128 perTxCap, uint128 dailyCap, uint128 totalCap, uint64 expiresAt, string label)',
  'event SessionRevoked(address indexed owner, address indexed session)',
  'event PayeeAllowed(address indexed session, address indexed payee, string confirmedName)',
  'event PayeeRemoved(address indexed session, address indexed payee)',
  'event Paused(address indexed owner, bool paused)',
  'event Paid(address indexed owner, address indexed session, address indexed payee, uint256 amount, bytes32 invoiceId, string memo, address relayer)',
  'event ApprovalRequested(uint256 indexed id, address indexed owner, address indexed session, address payee, uint256 amount, bytes32 invoiceId, string reason)',
  'event PendingResolved(uint256 indexed id, uint8 status)',
  'error NotOwner()', 'error BadSession()', 'error SessionExists()', 'error SessionInactive()', 'error OwnerPaused()',
  'error PayeeNotAllowed()', 'error PayeeNameChanged()', 'error NameMismatch()', 'error BadName()', 'error BadAmount()',
  'error BadSignature()', 'error BadNonce()', 'error IntentExpired()', 'error InvoiceAlreadySettled()',
  'error LifetimeCapExceeded()', 'error NotPending()',
]);

export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function transfer(address, uint256) returns (bool)',
  'function decimals() view returns (uint8)',
  'function mint(address, uint256)',
]);

export const paymentTypes = {
  Payment: [
    { name: 'session', type: 'address' },
    { name: 'payee', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'invoiceId', type: 'bytes32' },
    { name: 'memo', type: 'string' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export const domainFor = (chainId, vault) => ({ name: 'LeashVault', version: '1', chainId, verifyingContract: vault });

// Plain-language explanations for every custom error, shown in the UI.
export const errorText = {
  PayeeNotAllowed: 'Blocked on-chain: that payee is not on this agent\'s confirmed allowlist.',
  PayeeNameChanged: 'Blocked on-chain: the payee changed its registered name since you confirmed it. Re-confirm before paying.',
  SessionInactive: 'Blocked on-chain: this session key is revoked or expired.',
  OwnerPaused: 'Blocked on-chain: the owner hit the kill switch. All sessions are paused.',
  InvoiceAlreadySettled: 'Blocked on-chain: this invoice was already paid. Duplicate payment refused.',
  LifetimeCapExceeded: 'Blocked on-chain: this would exceed the session\'s lifetime budget.',
  BadSignature: 'Blocked on-chain: the intent was not signed by the session key.',
  BadNonce: 'Blocked on-chain: stale or replayed intent (nonce mismatch).',
  IntentExpired: 'Blocked on-chain: the signed intent passed its deadline.',
  BadAmount: 'Amount must be greater than zero.',
  NameMismatch: 'The name you typed does not match the payee\'s registered name (Confirmation of Payee).',
  NotOwner: 'Only the session owner can do that.',
  NotPending: 'That request is not pending any more.',
  SessionExists: 'That session key is already registered.',
  BadSession: 'Unknown session key.',
  BadName: 'Names must be 1 to 64 bytes.',
};
