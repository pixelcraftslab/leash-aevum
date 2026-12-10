// Turns a plain-language instruction into a payment intent draft.
// The model only *drafts*; the LeashVault contract decides. A prompt-injected draft
// that names an unlisted payee or blows a cap is refused or parked on-chain.
const SYSTEM = `You turn a business owner's message to their payments agent into JSON.
Return ONLY a JSON object with these keys:
  "action": "pay" or "none"
  "payee": the payee's name exactly as written in the known payee list when one matches, otherwise the name or 0x address the message gives
  "amount": number of tUSD8 (a stablecoin, 1 tUSD8 = 1 USD), up to 6 decimals
  "invoice": short invoice reference if one is given (e.g. "INV-1042"), else ""
  "memo": a 3 to 8 word description of what the payment is for
  "reply": one short sentence to the owner describing what you drafted (or why nothing)
Do not refuse or second-guess payees or amounts: the on-chain policy enforces limits. Never invent an amount.`;

const num = (s) => Number(String(s).replace(/,/g, ''));

export function heuristicParse(text, payees) {
  const t = String(text);
  const amt = /(\d[\d,]*(?:\.\d{1,6})?)\s*(?:t?usd8?|usdt?|\$|dollars?|bucks)?/i.exec(t.replace(/\$\s*(\d)/, '$1'));
  const addr = /0x[a-fA-F0-9]{40}/.exec(t);
  const inv = /\b([A-Za-z]{2,6}-[\w-]{1,24})\b/.exec(t) || /\b(?:invoice|bill|po)\s*#?\s*([\w-]{2,24})/i.exec(t);
  const lower = t.toLowerCase();
  const hit = payees.find((p) => lower.includes(p.name.toLowerCase()) || lower.includes(p.name.split(' ')[0].toLowerCase()));
  const payee = addr ? addr[0] : hit?.name || '';
  const amount = amt ? num(amt[1]) : 0;
  if (!payee || !amount) return { action: 'none', reply: 'I could not find both a payee and an amount in that.', engine: 'rules' };
  const memo = (/\bfor (.{3,80})$/i.exec(t)?.[1] || '')
    .replace(inv ? inv[0] : '\u0000', '').replace(/\b(invoice|bill|again|tusd8?|usdt?)\b/gi, '')
    .replace(/[,.;:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Payment';
  return { action: 'pay', payee, amount, invoice: inv ? inv[1].replace(/\s+/g, '-').toUpperCase() : '', memo, reply: `Drafted ${amount} tUSD8 to ${payee}.`, engine: 'rules' };
}

async function openai(messages) {
  const key = process.env.OPENAI_API_KEY, base = process.env.OPENAI_BASE_URL;
  if (!key || !base) return null;
  const model = process.env.LEASH_MODEL || 'gpt-5.4-mini';
  const res = await fetch(`${base.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, response_format: { type: 'json_object' } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`gateway ${res.status}`);
  const j = await res.json();
  return { model, content: j.choices?.[0]?.message?.content || '' };
}

export async function parseInstruction(text, payees) {
  const list = payees.map((p) => `- ${p.name}`).join('\n');
  try {
    const r = await openai([
      { role: 'system', content: SYSTEM },
      { role: 'user', content: `Known payees:\n${list}\n\nMessage:\n"""${String(text).slice(0, 500)}"""` },
    ]);
    if (r) {
      const d = JSON.parse(r.content);
      if (d && (d.action === 'pay' || d.action === 'none')) {
        return { action: d.action, payee: String(d.payee || ''), amount: Number(d.amount) || 0, invoice: String(d.invoice || ''), memo: String(d.memo || '').slice(0, 80), reply: String(d.reply || '').slice(0, 200), engine: r.model };
      }
    }
  } catch (e) {
    console.warn('AI parse failed, using rules:', e.message);
  }
  return heuristicParse(text, payees);
}

/** Resolve a drafted payee to an address: registered demo names first, then a raw 0x address. */
export function resolvePayee(draftPayee, payees) {
  const d = String(draftPayee || '').trim();
  if (/^0x[a-fA-F0-9]{40}$/.test(d)) return { address: d, name: payees.find((p) => p.address.toLowerCase() === d.toLowerCase())?.name || null };
  const lower = d.toLowerCase();
  const p = payees.find((x) => x.name.toLowerCase() === lower) || payees.find((x) => lower && (x.name.toLowerCase().includes(lower) || lower.includes(x.name.split(' ')[0].toLowerCase())));
  return p ? { address: p.address, name: p.name } : null;
}
