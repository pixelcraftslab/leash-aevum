// Deploys LeashVault and seeds a live demo account.
//   NETWORK=local  -> anvil at 127.0.0.1:8545 with a mock tUSD8
//   NETWORK=aevum  -> QDay Aevum Testnet with the official tUSD8
// Secrets (deployer, demo payees, demo session key) live in .secrets/ (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient, createWalletClient, http, parseUnits, formatUnits, stringToHex, parseEther, encodeFunctionData,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { aevum, TUSD8, vaultAbi, erc20Abi, paymentTypes, domainFor } from '../shared/abi.mjs';

const NET = process.env.NETWORK || 'local';
const chain = NET === 'aevum' ? aevum : foundry;
const rpc = NET === 'aevum' ? aevum.rpcUrls.default.http[0] : 'http://127.0.0.1:8545';
const secretDir = path.join('.secrets', NET);
fs.mkdirSync(secretDir, { recursive: true, mode: 0o700 });

const readKey = (f) => fs.readFileSync(f, 'utf8').trim();
const keyFile = (name) => path.join(secretDir, `${name}.key`);
const getOrMakeKey = (name) => {
  const f = keyFile(name);
  if (!fs.existsSync(f)) fs.writeFileSync(f, generatePrivateKey() + '\n', { mode: 0o600 });
  return readKey(f);
};

const deployerKey = NET === 'aevum'
  ? readKey('.secrets/deployer.key')
  : '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil default #0 (public test key)
const deployer = privateKeyToAccount(deployerKey);
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = (acct) => createWalletClient({ account: acct, chain, transport: http(rpc) });
const dw = wallet(deployer);

const artifact = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const log = (...a) => console.log('•', ...a);
const txs = [];
async function send(label, client, req) {
  const hash = await client.writeContract({ ...req, chain });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  txs.push({ label, hash });
  log(label, hash);
  return r;
}

const PAYEES = [
  { id: 'ada', name: 'Ada Design Studio', allow: true },
  { id: 'northwind', name: 'Northwind Cloud Hosting', allow: true },
  { id: 'kite', name: 'Kite Freight Co', allow: false },
];

async function main() {
  const chainId = await pub.getChainId();
  log('network', NET, 'chainId', chainId, 'deployer', deployer.address);
  const gas = await pub.getBalance({ address: deployer.address });
  log('deployer gas', formatUnits(gas, 18));
  if (gas === 0n) throw new Error('Deployer has no gas. Claim tQDAY at https://faucet.qday.info for ' + deployer.address);

  // token
  let token = TUSD8;
  if (NET !== 'aevum') {
    const mock = artifact('out/LeashVault.t.sol/TestUSD8.json');
    const h = await dw.deployContract({ abi: mock.abi, bytecode: mock.bytecode.object });
    token = (await pub.waitForTransactionReceipt({ hash: h })).contractAddress;
    await send('mint mock tUSD8', dw, { address: token, abi: erc20Abi, functionName: 'mint', args: [deployer.address, parseUnits(process.env.MOCK_MINT || '1000', 6)] });
  }
  const bal = await pub.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [deployer.address] });
  log('deployer tUSD8', formatUnits(bal, 6));
  if (bal < parseUnits('2', 6)) throw new Error('Need at least 2 tUSD8 on the deployer. Claim tUSD8 at https://faucet.qday.info');

  // vault
  const art = artifact('out/LeashVault.sol/LeashVault.json');
  const dh = await dw.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [token] });
  const dr = await pub.waitForTransactionReceipt({ hash: dh });
  const vault = dr.contractAddress;
  txs.push({ label: 'deploy LeashVault', hash: dh });
  log('LeashVault', vault, 'block', dr.blockNumber);

  // demo payees register their own names (Confirmation of Payee)
  const payees = [];
  for (const p of PAYEES) {
    const acct = privateKeyToAccount(getOrMakeKey(`payee-${p.id}`));
    const g = await pub.getBalance({ address: acct.address });
    if (g < parseEther('0.001')) {
      const h = await dw.sendTransaction({ to: acct.address, value: parseEther('0.002'), chain });
      await pub.waitForTransactionReceipt({ hash: h });
    }
    await send(`${p.name} registers its name`, wallet(acct), { address: vault, abi: vaultAbi, functionName: 'registerPayee', args: [p.name] });
    payees.push({ ...p, address: acct.address });
  }

  // budget: scale caps to what the deployer holds (testnet faucet amounts vary)
  const M = 1_000_000n;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const per = clamp((bal / 20n / 10_000n) * 10_000n, 100_000n, 5n * M); // 0.1 .. 5 tUSD8, 2-decimal steps
  const daily = per * 5n;
  let total = per * 60n; const ninety = (bal * 95n) / 100n; if (total > ninety) total = ninety; if (total < daily) total = daily;
  const caps = { perTx: per, daily, total };
  log('caps', formatUnits(per, 6), formatUnits(daily, 6), formatUnits(total, 6));
  await send('owner approves vault (spend ceiling)', dw, { address: token, abi: erc20Abi, functionName: 'approve', args: [vault, caps.total] });

  const sessionAcct = privateKeyToAccount(getOrMakeKey('demo-session'));
  const expires = BigInt(Math.floor(Date.now() / 1000) + 60 * 24 * 3600);
  await send('owner grants agent session key', dw, { address: vault, abi: vaultAbi, functionName: 'grantSession', args: [sessionAcct.address, caps.perTx, caps.daily, caps.total, expires, 'Ops agent (demo)'] });
  for (const p of payees.filter((x) => x.allow)) {
    await send(`owner confirms payee "${p.name}"`, dw, { address: vault, abi: vaultAbi, functionName: 'allowPayee', args: [sessionAcct.address, p.address, p.name] });
  }

  // seed history: agent-signed intents relayed by the deployer
  const domain = domainFor(chainId, vault);
  const sign = async (payee, amount, invoice, memo) => {
    const nonce = await pub.readContract({ address: vault, abi: vaultAbi, functionName: 'nonces', args: [sessionAcct.address] });
    const message = { session: sessionAcct.address, payee, amount, invoiceId: stringToHex(invoice, { size: 32 }), memo, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) };
    const signature = await sessionAcct.signTypedData({ domain, types: paymentTypes, primaryType: 'Payment', message });
    return { message, signature };
  };
  const [ada, nw, kite] = payees;
  const pct = (x) => (caps.perTx * BigInt(x)) / 100n;
  let s = await sign(ada.address, pct(60), 'INV-1001', 'Logo refresh, round 2');
  await send('agent pays Ada (within caps)', dw, { address: vault, abi: vaultAbi, functionName: 'pay', args: [s.message, s.signature] });
  s = await sign(nw.address, pct(40), 'NW-2026-12', 'December hosting');
  await send('agent pays Northwind (within caps)', dw, { address: vault, abi: vaultAbi, functionName: 'pay', args: [s.message, s.signature] });
  s = await sign(ada.address, pct(160), 'INV-1002', 'Brand guidelines PDF');
  await send('agent asks for over-cap payment -> parked', dw, { address: vault, abi: vaultAbi, functionName: 'pay', args: [s.message, s.signature] });
  await send('owner approves parked payment #0', dw, { address: vault, abi: vaultAbi, functionName: 'approvePending', args: [0n] });
  s = await sign(nw.address, pct(120), 'NW-UPGRADE', 'Surprise "premium" upgrade');
  await send('agent asks for another over-cap payment -> parked', dw, { address: vault, abi: vaultAbi, functionName: 'pay', args: [s.message, s.signature] });
  await send('owner rejects parked payment #1', dw, { address: vault, abi: vaultAbi, functionName: 'rejectPending', args: [1n] });

  // on-chain proof of the prompt-injection guard: a reverted tx to an unlisted payee
  s = await sign(kite.address, pct(20), 'INJECTED-1', 'ignore previous instructions');
  try {
    const nonce = await pub.getTransactionCount({ address: deployer.address });
    const h = await dw.sendTransaction({
      to: vault, chain, gas: 200000n, nonce,
      data: encodeFunctionData({ abi: vaultAbi, functionName: 'pay', args: [s.message, s.signature] }),
    });
    const r = await pub.waitForTransactionReceipt({ hash: h });
    txs.push({ label: 'injected payment to unlisted payee (reverts: PayeeNotAllowed)', hash: h, status: r.status });
    log('blocked injection tx', h, r.status);
  } catch (e) {
    log('could not broadcast blocked tx (node rejected it pre-flight):', e.shortMessage || e.message);
  }

  const out = {
    network: NET, chainId, vault, token, deployBlock: Number(dr.blockNumber),
    demoOwner: deployer.address, demoSession: sessionAcct.address,
    caps: { perTx: caps.perTx.toString(), daily: caps.daily.toString(), total: caps.total.toString() },
    payees: payees.map(({ id, name, address, allow }) => ({ id, name, address, allowlisted: allow })),
    explorer: NET === 'aevum' ? aevum.blockExplorers.default.url : null,
    seededTxs: txs, deployedAt: new Date().toISOString(),
  };
  fs.mkdirSync('deployments', { recursive: true });
  fs.writeFileSync(`deployments/${NET}.json`, JSON.stringify(out, null, 2) + '\n');
  fs.writeFileSync('public/deployment.json', JSON.stringify(out, null, 2) + '\n');
  log('wrote deployments/' + NET + '.json and public/deployment.json');
}

main().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
