// Writes the live testnet addresses and seeded transactions into README.md and SUBMISSION.md.
import fs from 'node:fs';
const d = JSON.parse(fs.readFileSync('deployments/aevum.json', 'utf8'));
const X = d.explorer;
const fmt = (v) => (Number(v) / 1e6).toString();
const block = `### Live on QDay Aevum Testnet (chain 44005)

| What | Address |
| --- | --- |
| LeashVault (verified) | [\`${d.vault}\`](${X}/address/${d.vault}?tab=contract) |
| tUSD8 (official) | [\`${d.token}\`](${X}/token/${d.token}) |
| Demo owner / relayer | [\`${d.demoOwner}\`](${X}/address/${d.demoOwner}) |
| Demo agent session key | [\`${d.demoSession}\`](${X}/address/${d.demoSession}) |
${d.payees.map((p) => `| Payee: ${p.name}${p.allowlisted ? '' : ' (deliberately not allowlisted)'} | [\`${p.address}\`](${X}/address/${p.address}) |`).join('\n')}

Demo session caps: ${fmt(d.caps.perTx)} tUSD8 per payment · ${fmt(d.caps.daily)} tUSD8 per rolling 24h · ${fmt(d.caps.total)} tUSD8 lifetime. Deployed at block ${d.deployBlock}.

**Seeded on-chain proof** (every step of the flow, including a reverted prompt-injection attempt):

${d.seededTxs.map((t) => `- ${t.label}: [\`${t.hash.slice(0, 12)}…\`](${X}/tx/${t.hash})${t.status === 'reverted' ? ' (reverted, as intended)' : ''}`).join('\n')}
`;
for (const f of ['README.md', 'SUBMISSION.md']) {
  if (!fs.existsSync(f)) continue;
  const s = fs.readFileSync(f, 'utf8');
  const out = s.replace(/<!-- ADDRESSES:START -->[\s\S]*?<!-- ADDRESSES:END -->/, `<!-- ADDRESSES:START -->\n${block}\n<!-- ADDRESSES:END -->`);
  fs.writeFileSync(f, out);
  console.log('updated', f);
}
