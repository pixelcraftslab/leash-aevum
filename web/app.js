import { createPublicClient, createWalletClient, custom, http, parseEventLogs, formatUnits, parseUnits, stringToHex, hexToString, getAddress, isAddress, keccak256, toBytes } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { aevum, vaultAbi, erc20Abi, paymentTypes, domainFor, errorText } from '../shared/abi.mjs';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '–');
const fmt = (v) => { const n = Number(formatUnits(BigInt(v), 6)); return n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 0 }); };
const toast = (t) => { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('on'), 3200); };

let D, chain, pub, EXP;
const txUrl = (h) => (EXP ? `${EXP}/tx/${h}` : null);
const addrUrl = (a) => (EXP ? `${EXP}/address/${a}` : null);
const link = (href, text, cls = '') => (href ? `<a class="${cls}" href="${href}" target="_blank" rel="noopener">${esc(text)}</a>` : `<span class="${cls}">${esc(text)}</span>`);
const setLink = (el, a, text) => { el.textContent = text ?? short(a); if (addrUrl(a)) el.href = addrUrl(a); el.title = a; };
const invText = (hex) => { try { return hexToString(hex, { size: 32 }).replace(/\0/g, ''); } catch { return hex.slice(0, 10); } };

// ---------------------------------------------------------------- tabs
function show(tab) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['demo', 'mine', 'how'].forEach((t) => $(`tab-${t}`).classList.toggle('hidden', t !== tab));
  history.replaceState(null, '', `#${tab}`);
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); show(b.dataset.goto); $(`tab-${b.dataset.goto}`).scrollIntoView({ behavior: 'smooth' }); }));

// ---------------------------------------------------------------- chain data
const blockTimes = new Map();
async function blockTime(n) {
  if (!blockTimes.has(n)) blockTimes.set(n, pub.getBlock({ blockNumber: BigInt(n) }).then((b) => Number(b.timestamp)).catch(() => 0));
  return blockTimes.get(n);
}
let logs = [], scannedTo = 0n;
async function scanLogs() {
  const head = await pub.getBlockNumber();
  let from = scannedTo ? scannedTo + 1n : BigInt(D.deployBlock);
  while (from <= head) {
    const to = from + 4999n > head ? head : from + 4999n;
    const raw = await pub.getLogs({ address: D.vault, fromBlock: from, toBlock: to });
    logs.push(...parseEventLogs({ abi: vaultAbi, logs: raw }));
    from = to + 1n;
  }
  scannedTo = head;
  return head;
}
const ago = (ts) => { if (!ts) return ''; const s = Math.max(0, Date.now() / 1000 - ts); if (s < 60) return `${Math.floor(s)}s ago`; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`; };

const names = new Map();
async function payeeLabel(a) {
  const k = a.toLowerCase();
  if (!names.has(k)) names.set(k, pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'payeeName', args: [a] }).catch(() => ''));
  const n = await names.get(k);
  return n || short(a);
}

async function renderFeed() {
  const items = logs.slice(-40).reverse();
  if (!items.length) { $('feed').innerHTML = '<li class="muted">No activity yet.</li>'; return; }
  const rows = await Promise.all(items.map(async (l) => {
    const a = l.args; const t = ago(await blockTime(Number(l.blockNumber)));
    const who = (x) => (D.demoOwner && x?.toLowerCase() === D.demoOwner.toLowerCase() ? 'Demo owner' : short(x));
    let ic = '•', txt = l.eventName;
    switch (l.eventName) {
      case 'Paid': ic = '✅'; txt = `<b>${fmt(a.amount)} tUSD8</b> paid to <b>${esc(await payeeLabel(a.payee))}</b> · ${esc(invText(a.invoiceId))}${a.memo ? ` · <span class="muted">${esc(a.memo)}</span>` : ''}`; break;
      case 'ApprovalRequested': ic = '⏸'; txt = `<b>${fmt(a.amount)} tUSD8</b> to <b>${esc(await payeeLabel(a.payee))}</b> parked for approval (#${a.id}) · <span class="muted">${esc(a.reason)}</span>`; break;
      case 'PendingResolved': ic = a.status === 2 ? '👍' : a.status === 3 ? '✋' : '⌛'; txt = `Request #${a.id} ${['', 'pending', 'approved', 'rejected', 'expired'][a.status]} by owner`; break;
      case 'SessionGranted': ic = '🔑'; txt = `${who(a.owner)} issued session key <span class="mono">${short(a.session)}</span> “${esc(a.label)}” · caps ${fmt(a.perTxCap)} / ${fmt(a.dailyCap)} per day / ${fmt(a.totalCap)} total`; break;
      case 'SessionRevoked': ic = '🛑'; txt = `Session <span class="mono">${short(a.session)}</span> revoked`; break;
      case 'PayeeAllowed': ic = '🛡'; txt = `Payee <b>${esc(a.confirmedName)}</b> confirmed for session <span class="mono">${short(a.session)}</span>`; break;
      case 'PayeeRemoved': ic = '➖'; txt = `Payee <span class="mono">${short(a.payee)}</span> removed`; break;
      case 'PayeeRegistered': ic = '🏷'; txt = `<span class="mono">${short(a.payee)}</span> registered as <b>${esc(a.name)}</b>`; break;
      case 'Paused': ic = a.paused ? '⛔' : '▶️'; txt = `${who(a.owner)} ${a.paused ? 'paused all sessions' : 'resumed sessions'}`; break;
    }
    return `<li><span class="ic">${ic}</span><span>${txt}</span><span class="t">${link(txUrl(l.transactionHash), t || 'tx')}</span></li>`;
  }));
  $('feed').innerHTML = rows.join('');
}

function renderStats() {
  let paid = 0n, count = 0, parked = 0, sessions = 0;
  for (const l of logs) {
    if (l.eventName === 'Paid') { paid += l.args.amount; count++; }
    if (l.eventName === 'ApprovalRequested') parked++;
    if (l.eventName === 'SessionGranted') sessions++;
  }
  $('stPaid').textContent = fmt(paid); $('stCount').textContent = count; $('stParked').textContent = parked; $('stSessions').textContent = sessions;
}

async function renderSession() {
  const s = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'getSession', args: [D.demoSession] });
  const [per, today, life] = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'headroom', args: [D.demoSession] });
  const paused = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'paused', args: [s.owner] });
  const now = Date.now() / 1000;
  const state = s.revoked ? ['Revoked', 'bad'] : now >= Number(s.expiresAt) ? ['Expired', 'bad'] : paused ? ['Paused', 'warn'] : ['Active', 'ok'];
  $('sessState').textContent = state[0]; $('sessState').className = `pill ${state[1]}`;
  $('sessLabel').textContent = s.label;
  setLink($('sessKey'), D.demoSession); setLink($('sessOwner'), s.owner);
  $('sessExp').textContent = new Date(Number(s.expiresAt) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  $('capPer').textContent = `${fmt(s.perTxCap)} tUSD8 max`;
  const dayUsed = s.dailyCap - (today > s.dailyCap ? s.dailyCap : today);
  $('capDay').textContent = `${fmt(dayUsed)} / ${fmt(s.dailyCap)} used`;
  $('barDay').style.width = `${Math.min(100, Number((dayUsed * 100n) / (s.dailyCap || 1n)))}%`;
  $('capLife').textContent = `${fmt(s.spentTotal)} / ${fmt(s.totalCap)} spent`;
  $('barLife').style.width = `${Math.min(100, Number((s.spentTotal * 100n) / (s.totalCap || 1n)))}%`;
  const rows = await Promise.all(D.payees.map(async (p) => {
    const pinned = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'confirmedName', args: [D.demoSession, p.address] });
    const ok = pinned !== '0x' + '0'.repeat(64);
    return `<li class="${ok ? '' : 'no'}"><span>${ok ? '🛡' : '🚫'} <b>${esc(p.name)}</b> ${link(addrUrl(p.address), short(p.address), 'mono muted')}</span><span class="pill ${ok ? 'ok' : 'bad'}">${ok ? 'confirmed' : 'not allowlisted'}</span></li>`;
  }));
  $('payeeList').innerHTML = rows.join('');
}

async function pendingFor(owner) {
  const n = Number(await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'pendingCount' }));
  const ids = [...Array(n).keys()].slice(-60);
  const all = await Promise.all(ids.map(async (i) => ({ id: i, ...(await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'getPending', args: [BigInt(i)] })) })));
  return all.filter((q) => q.status === 1 && q.owner.toLowerCase() === owner.toLowerCase() && Date.now() / 1000 < Number(q.createdAt) + 3 * 86400).reverse();
}
async function renderQueue(el, owner, onAct) {
  const qs = await pendingFor(owner);
  if (!qs.length) { el.innerHTML = '<li class="muted">Nothing waiting.</li>'; return; }
  el.innerHTML = (await Promise.all(qs.map(async (q) => `<li><div><b>#${q.id} · ${fmt(q.amount)} tUSD8</b> to <b>${esc(await payeeLabel(q.payee))}</b><br><span class="muted small">${esc(invText(q.invoiceId))} · ${esc(q.memo)} · ${esc(q.reason)} · ${ago(Number(q.createdAt))}</span></div><div class="acts"><button class="btn small" data-a="approve" data-id="${q.id}">Approve</button><button class="btn small ghost" data-a="reject" data-id="${q.id}">Reject</button></div></li>`))).join('');
  el.querySelectorAll('button[data-a]').forEach((b) => b.addEventListener('click', () => onAct(b.dataset.a, Number(b.dataset.id), b)));
}

async function demoOwnerAct(action, id, btn) {
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try {
    const r = await (await fetch('/api/owner', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, id }) })).json();
    if (r.txHash) { toast(`Request #${id} ${r.status}`); addMsg('bot', `Owner ${r.status} request #${id}.`, r.status === 'approved' ? 'ok' : 'warn', r.txHash); }
    else toast(r.explanation || r.error || 'Failed');
  } catch { toast('Network error'); }
  refresh();
}

// ---------------------------------------------------------------- demo agent chat
function addMsg(who, text, tone = '', tx = null, chatEl = $('chat'), extra = '') {
  const el = document.createElement('div');
  el.className = `msg ${who} ${tone}`;
  el.innerHTML = `${esc(text)}${extra}${tx ? `<span class="meta">${link(txUrl(tx), `tx ${short(tx)} ↗`)} · Aevum Testnet</span>` : ''}`;
  chatEl.appendChild(el); chatEl.scrollTop = chatEl.scrollHeight;
  return el;
}
function describe(r) {
  const amt = r.intent ? fmt(r.intent.amount) : r.draft?.amount;
  const to = r.payee?.name || short(r.payee?.address);
  const eng = r.draft?.engine ? ` · drafted by ${r.draft.engine === 'rules' ? 'rule parser' : r.draft.engine}` : '';
  if (r.status === 'paid') return [`✅ Paid ${amt} tUSD8 to ${to} for ${r.invoice}. All seven checks passed.${eng}`, 'ok'];
  if (r.status === 'parked') return [`⏸ ${amt} tUSD8 to ${to} is ${r.reason}. The contract parked it as request #${r.pendingId} for the owner to approve.${eng}`, 'warn'];
  if (r.status === 'blocked') return [`⛔ ${r.explanation}\nI tried: ${amt} tUSD8 → ${to}${r.invoice ? ` (${r.invoice})` : ''}. Nothing was sent.${eng}`, 'bad'];
  if (r.status === 'nothing') return [r.draft?.reply || 'Nothing to pay.', ''];
  return [r.error || 'Something went wrong.', 'bad'];
}
let busy = false;
async function runDemo(text) {
  if (busy || !text.trim()) return; busy = true;
  addMsg('me', text);
  const pending = addMsg('bot', '');
  pending.innerHTML = '<span class="spin"></span> drafting, signing and relaying to Aevum…';
  $('askBtn').disabled = true;
  try {
    const res = await fetch('/api/agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instruction: text }) });
    const r = await res.json();
    pending.remove();
    const [msg, tone] = describe(r);
    addMsg('bot', msg, tone, r.txHash);
  } catch { pending.remove(); addMsg('bot', 'Network error. Try again.', 'bad'); }
  busy = false; $('askBtn').disabled = false;
  refresh();
}
$('askForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('askInput').value; $('askInput').value = ''; runDemo(v); });
document.querySelectorAll('#chips .chip').forEach((c) => c.addEventListener('click', () => runDemo(c.dataset.p)));

// ---------------------------------------------------------------- bring your own wallet
let wc, me, token;
const SK = (a) => `leash.session.${D.vault}.${a.toLowerCase()}`;
const mySessionKey = () => { const k = me && localStorage.getItem(SK(me)); return k ? privateKeyToAccount(k) : null; };
const step = (n, done) => $(`s${n}`).classList.toggle('done', !!done);

async function connect() {
  if (!window.ethereum) { toast('No wallet found. Install MetaMask or Rabby.'); return; }
  wc = createWalletClient({ chain, transport: custom(window.ethereum) });
  [me] = await wc.requestAddresses();
  try { await wc.switchChain({ id: chain.id }); } catch { try { await wc.addChain({ chain }); await wc.switchChain({ id: chain.id }); } catch (e) { toast('Please add Aevum Testnet (44005) in your wallet.'); } }
  $('connectBtn').textContent = short(me); $('s1btn').textContent = 'Connected';
  step(1, true);
  await refreshMine();
}
$('connectBtn').addEventListener('click', connect); $('s1btn').addEventListener('click', connect);

async function tx(label, req, infoEl) {
  infoEl.innerHTML = `<span class="spin"></span> ${esc(label)}: confirm in your wallet…`;
  try {
    const hash = await wc.writeContract({ account: me, chain, ...req });
    infoEl.innerHTML = `<span class="spin"></span> ${esc(label)}: waiting for Aevum…`;
    const r = await pub.waitForTransactionReceipt({ hash });
    infoEl.innerHTML = r.status === 'success' ? `✅ ${esc(label)} · ${link(txUrl(hash), short(hash) + ' ↗')}` : `❌ reverted · ${link(txUrl(hash), short(hash))}`;
    refresh(); refreshMine();
    return r.status === 'success';
  } catch (e) {
    const name = e?.walk?.((x) => x?.data?.errorName)?.data?.errorName;
    infoEl.textContent = name ? (errorText[name] || name) : (e.shortMessage || e.message || 'Cancelled');
    return false;
  }
}

$('s2btn').addEventListener('click', async () => {
  if (!me) return connect();
  const v = parseUnits(String($('ceil').value || '0'), 6);
  await tx('Spend ceiling approved', { address: D.token, abi: erc20Abi, functionName: 'approve', args: [D.vault, v] }, $('s2info'));
});

$('s3btn').addEventListener('click', async () => {
  if (!me) return connect();
  let k = localStorage.getItem(SK(me));
  if (k) {
    const s = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'getSession', args: [privateKeyToAccount(k).address] });
    if (s.owner !== '0x0000000000000000000000000000000000000000' && !s.revoked) { $('s3info').textContent = 'This browser already holds an active session key for you. Revoke it below to issue a new one.'; return; }
  }
  k = generatePrivateKey();
  const acct = privateKeyToAccount(k);
  const u = (id) => parseUnits(String($(id).value || '0'), 6);
  const exp = BigInt(Math.floor(Date.now() / 1000) + Number($('sDays').value || 7) * 86400);
  const ok = await tx('Session key granted', { address: D.vault, abi: vaultAbi, functionName: 'grantSession', args: [acct.address, u('sPer'), u('sDay'), u('sTot'), exp, $('sLabel').value.slice(0, 40)] }, $('s3info'));
  if (ok) localStorage.setItem(SK(me), k);
});

async function copCheck() {
  const a = $('pAddr').value.trim(), n = $('pName').value;
  if (!isAddress(a)) { $('copCheck').textContent = ''; return; }
  const reg = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'payeeName', args: [a] });
  if (!reg) $('copCheck').innerHTML = '⚠️ This address has not registered a name. Ask the payee to register first.';
  else if (reg === n) $('copCheck').innerHTML = `✅ <b>Name matches.</b> Registered as “${esc(reg)}”.`;
  else $('copCheck').innerHTML = `❌ <b>No match.</b> This address is registered as “${esc(reg)}”. Check you have the right payee.`;
}
$('pAddr').addEventListener('input', copCheck); $('pName').addEventListener('input', copCheck);
document.querySelectorAll('.fill').forEach((f) => f.addEventListener('click', (e) => { e.preventDefault(); const p = D.payees[Number(f.dataset.i)]; $('pAddr').value = p.address; $('pName').value = p.name; copCheck(); }));
$('s4btn').addEventListener('click', async () => {
  if (!me) return connect();
  const s = mySessionKey(); if (!s) { $('s4info').textContent = 'Issue a session key first (step 3).'; return; }
  await tx('Payee confirmed', { address: D.vault, abi: vaultAbi, functionName: 'allowPayee', args: [s.address, getAddress($('pAddr').value.trim()), $('pName').value] }, $('s4info'));
});
$('regBtn').addEventListener('click', async () => {
  if (!me) return connect();
  await tx('Name registered', { address: D.vault, abi: vaultAbi, functionName: 'registerPayee', args: [$('regName').value.trim()] }, $('s4info'));
});

$('myAsk').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('myInput').value.trim(); if (!text) return;
  const chatEl = $('myChat');
  const s = mySessionKey(); if (!s) { addMsg('bot', 'Connect and issue a session key first.', 'bad', null, chatEl); return; }
  $('myInput').value = '';
  addMsg('me', text, '', null, chatEl);
  const wait = addMsg('bot', '', '', null, chatEl); wait.innerHTML = '<span class="spin"></span> drafting…';
  try {
    const list = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'payeesOf', args: [s.address] });
    const payees = await Promise.all([...list, ...D.payees.map((p) => p.address)].filter((v, i, a) => a.indexOf(v) === i).map(async (a) => ({ address: a, name: await payeeLabel(a) })));
    const p = await (await fetch('/api/parse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instruction: text, payees }) })).json();
    if (p.draft?.action !== 'pay' || !p.payee) { wait.remove(); addMsg('bot', p.draft?.reply || 'I could not draft a payment from that.', '', null, chatEl); return; }
    wait.innerHTML = '<span class="spin"></span> signing in this browser and relaying…';
    const nonce = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'nonces', args: [s.address] });
    const inv = (p.draft.invoice || `AUTO-${Date.now().toString(36)}`).replace(/[^\w\-#./]/g, '').slice(0, 31);
    const message = { session: s.address, payee: p.payee.address, amount: parseUnits(String(p.draft.amount), 6), invoiceId: stringToHex(inv, { size: 32 }), memo: p.draft.memo || 'Payment', nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) };
    const signature = await s.signTypedData({ domain: domainFor(D.chainId, D.vault), types: paymentTypes, primaryType: 'Payment', message });
    const body = JSON.stringify({ message, signature }, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
    const r = await (await fetch('/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json();
    wait.remove();
    const [msg, tone] = describe({ ...r, intent: message, payee: p.payee, invoice: inv, draft: p.draft });
    addMsg('bot', msg, tone, r.txHash, chatEl);
  } catch (err) { wait.remove(); addMsg('bot', err.shortMessage || err.message || 'Failed', 'bad', null, chatEl); }
  refresh(); refreshMine();
});

$('pauseBtn').addEventListener('click', async () => {
  if (!me) return connect();
  const p = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'paused', args: [me] });
  const info = document.createElement('p'); info.className = 'small'; $('pauseBtn').parentElement.after(info);
  await tx(p ? 'Sessions resumed' : 'All sessions paused', { address: D.vault, abi: vaultAbi, functionName: 'setPaused', args: [!p] }, info);
});

async function refreshMine() {
  if (!me) return;
  const [gas, bal, allow, sess, paused] = await Promise.all([
    pub.getBalance({ address: me }),
    pub.readContract({ address: D.token, abi: erc20Abi, functionName: 'balanceOf', args: [me] }),
    pub.readContract({ address: D.token, abi: erc20Abi, functionName: 'allowance', args: [me, D.vault] }),
    pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'sessionsOf', args: [me] }),
    pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'paused', args: [me] }),
  ]);
  $('s1info').innerHTML = `${link(addrUrl(me), short(me), 'mono')} · ${Number(formatUnits(gas, 18)).toFixed(4)} tQDAY · ${fmt(bal)} tUSD8${gas === 0n || bal === 0n ? ' · <a href="https://faucet.qday.info/en" target="_blank" rel="noopener">get test tokens ↗</a>' : ''}`;
  step(2, allow > 0n); if (allow > 0n && !$('s2info').textContent) $('s2info').textContent = `Current ceiling: ${fmt(allow)} tUSD8`;
  const mine = mySessionKey();
  step(3, !!mine);
  if (mine) { const pl = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'payeesOf', args: [mine.address] }); step(4, pl.length > 0); }
  $('pauseBtn').textContent = paused ? 'Resume all' : 'Pause all';
  if (!sess.length) $('mySessions').innerHTML = '<li class="muted">No sessions yet.</li>';
  else {
    const rows = await Promise.all([...sess].reverse().map(async (k) => {
      const s = await pub.readContract({ address: D.vault, abi: vaultAbi, functionName: 'getSession', args: [k] });
      const live = !s.revoked && Date.now() / 1000 < Number(s.expiresAt);
      return `<li><span><b>${esc(s.label)}</b> <span class="mono muted">${short(k)}</span><br><span class="muted small">${fmt(s.spentTotal)} / ${fmt(s.totalCap)} spent · ${fmt(s.perTxCap)} per payment · ${fmt(s.dailyCap)}/24h</span></span>${live ? `<button class="btn small danger" data-revoke="${k}">Revoke</button>` : `<span class="pill bad">${s.revoked ? 'revoked' : 'expired'}</span>`}</li>`;
    }));
    $('mySessions').innerHTML = rows.join('');
    $('mySessions').querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      const info = document.createElement('p'); info.className = 'small'; b.parentElement.after(info);
      if (await tx('Session revoked', { address: D.vault, abi: vaultAbi, functionName: 'revokeSession', args: [b.dataset.revoke] }, info)) {
        if (mine && mine.address === getAddress(b.dataset.revoke)) localStorage.removeItem(SK(me));
      }
    }));
  }
  await renderQueue($('myQueue'), me, async (action, id, btn) => {
    const info = document.createElement('p'); info.className = 'small'; btn.closest('li').appendChild(info);
    await tx(action === 'approve' ? `Request #${id} approved` : `Request #${id} rejected`, { address: D.vault, abi: vaultAbi, functionName: action === 'approve' ? 'approvePending' : 'rejectPending', args: [BigInt(id)] }, info);
  });
}

// ---------------------------------------------------------------- boot
let refreshing = false;
async function refresh() {
  if (refreshing) return; refreshing = true;
  try {
    const head = await scanLogs();
    $('netPill').classList.add('live'); $('netPill').querySelector('span').textContent = `Aevum · #${head.toLocaleString('en-US')}`;
    renderStats();
    await Promise.all([renderFeed(), renderSession(), renderQueue($('queue'), D.demoOwner, demoOwnerAct)]);
  } catch (e) { console.warn(e); }
  refreshing = false;
}

(async () => {
  D = await (await fetch('/deployment.json', { cache: 'no-store' })).json();
  const rpc = D.network === 'local' ? 'http://127.0.0.1:8545' : aevum.rpcUrls.default.http[0];
  chain = { ...aevum, id: D.chainId, rpcUrls: { default: { http: [rpc] } } };
  EXP = D.explorer;
  pub = createPublicClient({ chain, transport: http(rpc) });
  setLink($('vaultLink'), D.vault, 'LeashVault on the explorer ↗');
  setLink($('howVault'), D.vault, D.vault); setLink($('howToken'), D.token, D.token);
  // scenario amounts follow the demo session's real caps
  const per = Number(D.caps.perTx) / 1e6; const r2 = (x) => Math.max(0.01, Math.round(x * 100) / 100);
  const chipAmt = [r2(per * 0.4), r2(per * 1.8), r2(per * 0.2), r2(per * 0.6), r2(per * 0.4)];
  document.querySelectorAll('#chips .chip').forEach((c, i) => { c.dataset.p = c.dataset.p.replace(/\d+(\.\d+)? tUSD8/, `${chipAmt[i]} tUSD8`); });
  $('askInput').placeholder = `e.g. Pay Northwind ${r2(per * 0.3)} tUSD8 for invoice NW-88 DNS add-on`;
  const h = location.hash.slice(1); if (['demo', 'mine', 'how'].includes(h)) show(h);
  await refresh();
  setInterval(refresh, 8000);
  if (window.ethereum) window.ethereum.on?.('accountsChanged', (a) => { me = a[0]; refreshMine(); });
})();
