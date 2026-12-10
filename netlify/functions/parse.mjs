// POST /api/parse { instruction, payees: [{name,address}] }
// Draft-only endpoint for the bring-your-own-wallet agent: the browser signs with its own session key.
import { json, limited } from '../lib/chain.mjs';
import { parseInstruction, resolvePayee } from '../lib/parse.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  if (limited(req, 10)) return json(429, { error: 'Too many drafts. Wait a minute.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Send JSON.' }); }
  const payees = (Array.isArray(body?.payees) ? body.payees : [])
    .filter((p) => p && /^0x[a-fA-F0-9]{40}$/.test(p.address) && typeof p.name === 'string')
    .slice(0, 20).map((p) => ({ name: p.name.slice(0, 64), address: p.address }));
  const draft = await parseInstruction(String(body?.instruction || '').slice(0, 500), payees);
  const to = draft.action === 'pay' ? resolvePayee(draft.payee, payees) : null;
  return json(200, { draft, payee: to });
};

export const config = { path: '/api/parse' };
