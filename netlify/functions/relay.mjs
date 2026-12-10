// POST /api/relay { message, signature }
// Gas-free relaying for any session key: the relayer only ever calls LeashVault.pay,
// and only after a simulation shows it will succeed. The signature binds every field.
import { json, limited, relayPayment, bigintSafe } from '../lib/chain.mjs';

const isAddr = (a) => /^0x[a-fA-F0-9]{40}$/.test(a);
export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (limited(req, 10)) return json(429, { error: 'Too many relays. Wait a minute.' });
  let b;
  try { b = await req.json(); } catch { return json(400, { error: 'Send JSON.' }); }
  const m = b?.message || {};
  if (!isAddr(m.session) || !isAddr(m.payee) || !/^0x[0-9a-fA-F]{64}$/.test(m.invoiceId || '') || !/^0x[0-9a-fA-F]{130}$/.test(b?.signature || '')) {
    return json(400, { error: 'Malformed intent.' });
  }
  try {
    const message = { session: m.session, payee: m.payee, amount: BigInt(m.amount), invoiceId: m.invoiceId, memo: String(m.memo || '').slice(0, 120), nonce: BigInt(m.nonce), deadline: BigInt(m.deadline) };
    return json(200, bigintSafe(await relayPayment(message, b.signature)));
  } catch (e) {
    console.error('relay error', e);
    return json(502, { error: 'Relay failed. Try again.', detail: e.shortMessage || e.message });
  }
};

export const config = { path: '/api/relay' };
