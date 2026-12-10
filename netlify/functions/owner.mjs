// POST /api/owner { action: "approve" | "reject", id }
// Lets visitors play the *demo* owner and resolve parked payments for the demo account.
// Only demo-account requests, only small ones; your own account is controlled from your wallet.
import { json, limited, pub, relayer, deployment, revertName, explain } from '../lib/chain.mjs';
import { vaultAbi } from '../../shared/abi.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (limited(req, 6)) return json(429, { error: 'Too many owner actions. Wait a minute.' });
  let b;
  try { b = await req.json(); } catch { return json(400, { error: 'Send JSON.' }); }
  const id = Number(b?.id);
  if (!Number.isInteger(id) || id < 0 || !['approve', 'reject'].includes(b?.action)) return json(400, { error: 'Bad request.' });
  try {
    const q = await pub.readContract({ address: deployment.vault, abi: vaultAbi, functionName: 'getPending', args: [BigInt(id)] });
    if (q.owner.toLowerCase() !== deployment.demoOwner.toLowerCase()) return json(403, { error: 'Not a demo-account request.' });
    if (b.action === 'approve' && q.amount > BigInt(deployment.caps.perTx) * 3n) return json(403, { error: 'The demo owner only approves up to 3x the per-payment cap.' });
    const fn = b.action === 'approve' ? 'approvePending' : 'rejectPending';
    const r = relayer();
    try {
      await pub.simulateContract({ account: r.account, address: deployment.vault, abi: vaultAbi, functionName: fn, args: [BigInt(id)] });
    } catch (e) {
      const name = revertName(e);
      return json(200, { status: 'blocked', error: name, explanation: explain(name) });
    }
    const hash = await r.writeContract({ address: deployment.vault, abi: vaultAbi, functionName: fn, args: [BigInt(id)] });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
    return json(200, { status: receipt.status === 'success' ? (b.action === 'approve' ? 'approved' : 'rejected') : 'reverted', txHash: hash });
  } catch (e) {
    console.error('owner error', e);
    return json(502, { error: 'The chain did not answer in time.', detail: e.shortMessage || e.message });
  }
};

export const config = { path: '/api/owner' };
