// POST /api/agent  { instruction }
// The public demo agent: drafts a payment from plain language, signs it with its
// bounded session key, and relays it. LeashVault enforces every limit on-chain.
import { parseUnits } from 'viem';
import { deployment, json, limited, relayPayment, signAsDemoAgent, invoiceBytes, bigintSafe } from '../lib/chain.mjs';
import { parseInstruction, resolvePayee } from '../lib/parse.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (limited(req, 6)) return json(429, { error: 'Easy there: 6 agent runs a minute per visitor.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Send JSON.' }); }
  const instruction = String(body?.instruction || '').trim().slice(0, 500);
  if (!instruction) return json(400, { error: 'Tell the agent what to pay.' });

  const draft = await parseInstruction(instruction, deployment.payees);
  if (draft.action !== 'pay') return json(200, { status: 'nothing', draft });
  if (!(draft.amount > 0) || draft.amount > 1_000_000) return json(200, { status: 'nothing', draft: { ...draft, reply: 'I need a positive amount.' } });

  const to = resolvePayee(draft.payee, deployment.payees);
  if (!to) {
    return json(200, { status: 'nothing', draft: { ...draft, reply: `I don't know who "${draft.payee}" is, and I can only pay a known address.` } });
  }
  const inv = invoiceBytes(draft.invoice);
  let amount;
  try { amount = parseUnits(String(Number(draft.amount.toFixed(6))), 6); } catch { return json(200, { status: 'nothing', draft }); }

  try {
    const { message, signature } = await signAsDemoAgent({ payee: to.address, amount, invoiceHex: inv.hex, memo: draft.memo || 'Payment' });
    const result = await relayPayment(message, signature);
    return json(200, bigintSafe({ ...result, draft, payee: to, invoice: inv.label, intent: message }));
  } catch (e) {
    console.error('agent error', e);
    return json(502, { error: 'The chain did not answer in time. Try again in a few seconds.', detail: e.shortMessage || e.message });
  }
};

export const config = { path: '/api/agent' };
