// Server-side chain helpers for the Netlify Functions.
// Keys come only from Netlify environment variables (never from the repo):
//   RELAYER_KEY       pays gas to relay agent intents; also the demo account's owner key
//   DEMO_SESSION_KEY  the demo agent's session key (bounded on-chain by its caps)
import { createPublicClient, createWalletClient, http, decodeEventLog, BaseError, ContractFunctionRevertedError, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { aevum, vaultAbi, paymentTypes, domainFor, errorText } from '../../shared/abi.mjs';
import deployment from '../../public/deployment.json' with { type: 'json' };

export { deployment };
const rpc = process.env.RPC_URL || aevum.rpcUrls.default.http[0];
const chain = { ...aevum, id: deployment.chainId };
export const pub = createPublicClient({ chain, transport: http(rpc) });

let _relayer, _session;
export const relayer = () => {
  if (!_relayer) {
    if (!process.env.RELAYER_KEY) throw new Error('relayer not configured');
    _relayer = createWalletClient({ account: privateKeyToAccount(process.env.RELAYER_KEY), chain, transport: http(rpc) });
  }
  return _relayer;
};
export const demoSession = () => {
  if (!_session) {
    if (!process.env.DEMO_SESSION_KEY) throw new Error('demo agent not configured');
    _session = privateKeyToAccount(process.env.DEMO_SESSION_KEY);
  }
  return _session;
};

export const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export function revertName(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r?.data?.errorName) return r.data.errorName;
  }
  const m = /reverted with the following reason:\s*\n?(.+)|error\s+(\w+)\(\)/i.exec(e?.message || '');
  return m ? (m[1] || m[2]).trim() : null;
}
export const explain = (name) => errorText[name] || `Rejected: ${name || 'unknown error'}`;

export function invoiceBytes(invoice) {
  const clean = String(invoice || '').replace(/[^\w\-#./]/g, '').slice(0, 31) || `AUTO-${Date.now().toString(36)}`;
  return { label: clean, hex: stringToHex(clean, { size: 32 }) };
}

/** Simulate, then broadcast vault.pay(p, sig) from the relayer. Never broadcasts a tx that simulation says will revert. */
export async function relayPayment(message, signature) {
  const r = relayer();
  try {
    await pub.simulateContract({ account: r.account, address: deployment.vault, abi: vaultAbi, functionName: 'pay', args: [message, signature] });
  } catch (e) {
    const name = revertName(e);
    return { status: 'blocked', error: name, explanation: explain(name) };
  }
  const hash = await r.writeContract({ address: deployment.vault, abi: vaultAbi, functionName: 'pay', args: [message, signature] });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
  if (receipt.status !== 'success') return { status: 'reverted', txHash: hash };
  for (const lg of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi: vaultAbi, data: lg.data, topics: lg.topics });
      if (ev.eventName === 'Paid') return { status: 'paid', txHash: hash, block: Number(receipt.blockNumber) };
      if (ev.eventName === 'ApprovalRequested') return { status: 'parked', txHash: hash, pendingId: Number(ev.args.id), reason: ev.args.reason, block: Number(receipt.blockNumber) };
    } catch { /* other logs (ERC-20 Transfer) */ }
  }
  return { status: 'unknown', txHash: hash };
}

export async function signAsDemoAgent({ payee, amount, invoiceHex, memo }) {
  const s = demoSession();
  const nonce = await pub.readContract({ address: deployment.vault, abi: vaultAbi, functionName: 'nonces', args: [s.address] });
  const message = { session: s.address, payee, amount, invoiceId: invoiceHex, memo, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) };
  const signature = await s.signTypedData({ domain: domainFor(deployment.chainId, deployment.vault), types: paymentTypes, primaryType: 'Payment', message });
  return { message, signature };
}

// Tiny per-instance rate limiter (the real spend limits are on-chain).
const hits = new Map();
export function limited(req, max = 8, windowMs = 60_000) {
  const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'anon';
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > max;
}

export const bigintSafe = (o) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
