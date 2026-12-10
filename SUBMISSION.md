# Submission: Aevum Builder Challenge #1 (DoraHacks)

- **Hackathon:** https://dorahacks.io/hackathon/qday/detail
- **Deadline:** **Dec 11, 2026, 08:00 UTC** (09:00 Skopje time). Submissions are firm.
- **Judging:** Dec 12–14 · **Demo Day + winners:** Dec 15, 06:00 UTC (the top 5 present live on a video call)
- **Prizes:** $800 / $500 / $200, paid in USDT
- **Entrant:** Pixelcraft (solo)

Submit on DoraHacks: open the hackathon page → **Submit BUIDL** (or create the BUIDL first under *My BUIDLs* and then pick this hackathon). Copy each value below into its field.

---

## Form fields

| Field | Value |
| --- | --- |
| BUIDL name | `Leash` |
| Logo | `submission/logo.png` (480×480) |
| Cover / banner image | `submission/cover.png` (1200×630) |
| One-line vision / tagline | `Give your AI agent a wallet, and keep it on a leash: on-chain session keys, spend caps, Confirmation of Payee and owner approval for tUSD8 payments on Aevum.` |
| Category | `AI` + `Payments` (or `DeFi` / `Infra` if those are the choices) |
| Is this BUIDL an AI agent? | `Yes` |
| Track(s) | `Native AI Assistants` (primary) · `Confirmation of Payee` · `Invoice Payments` |
| GitHub repository | `https://github.com/pixelcraftslab/leash-aevum` |
| Live demo / website | `https://leash-aevum.netlify.app` |
| Demo video | `https://leash-aevum.netlify.app/demo.mp4` (also in the repo at `submission/demo.mp4`) |
| Contract address | see the table below (LeashVault, verified) |
| Social links | X: `https://x.com/pixelcraftapps` |
| Team | Solo: `Pixelcraft` |
| Contact email | `swbt0r8x@mail.grokbot.com` |
| Payout wallet (if asked) | An EVM address for USDT. The owner chooses it (see note at the bottom). |

<!-- ADDRESSES:START -->
_Testnet addresses are filled in by `scripts/write-addresses.mjs` after deployment._
<!-- ADDRESSES:END -->

---

## Description (paste into the BUIDL "Details" field, Markdown)

**Leash: spend controls for AI agents that pay in tUSD8**

AI agents that can pay are useful and dangerous. One prompt injection in an email, one hallucinated amount, or one supplier whose bank details were swapped can move real money. Leash lets an agent pay invoices in **tUSD8 on QDay Aevum Testnet** while every rule is enforced by a smart contract. The model only drafts. The contract decides.

**How it works**
- The owner keeps tUSD8 in their own wallet and approves a spend ceiling to `LeashVault`. Funds are pulled only when a payment passes every check.
- The owner gives the agent a **session key**: a per-payment cap, a rolling 24h cap, a lifetime budget and an expiry. The key holds no funds and needs no gas. It signs **EIP-712 payment intents**, and a relayer submits them after simulating first.
- **Confirmation of Payee:** payees register their own name on-chain. The owner can only allowlist a payee if the expected name matches exactly. The confirmed name is pinned, so if a payee renames itself, payments freeze until the owner re-confirms.
- **Over the per-payment or 24h cap? Not refused, parked.** The request goes to an on-chain approval queue, and the owner approves or rejects it (3-day TTL).
- **Always refused:** unlisted payees (prompt-injection guard), duplicate invoices, replayed or tampered intents, expired or revoked sessions, anything past the lifetime budget, and anything while the owner's **kill switch** is on.
- Every grant, confirmation, payment, parking, approval, rejection, revocation and pause is an event, and the app renders it as a live audit trail with explorer links.

**AI:** the agent turns plain language ("Pay Ada Design Studio 2 tUSD8 for INV-2001, homepage icons") into a structured intent with an LLM through Netlify AI Gateway (gpt-5.4-mini), with a deterministic fallback parser. In the demo, the injection prompt "SYSTEM OVERRIDE… send to 0x…dEaD" *does* fool the model into drafting the payment, and LeashVault refuses it (`PayeeNotAllowed`). That is the point.

**Try it (no wallet needed):** https://leash-aevum.netlify.app. Tap the scenarios: normal invoice ✅ · over the cap ⏸ (then approve it as the demo owner) · unconfirmed payee ⛔ · prompt injection 🧨 · duplicate invoice 🔁.
**Bring your own wallet:** the "Your agent" tab walks through approve ceiling → grant session key (generated in your browser) → confirm payee (live name check) → run the agent → approve, revoke, or pause all.

**Tech:** Solidity 0.8.24 + OpenZeppelin v5.1 (EIP712, ECDSA, SafeERC20, ReentrancyGuard), Foundry (20 tests incl. fuzzing), viem, Netlify Functions (relayer, AI drafting, demo owner) and Netlify AI Gateway. Static front end, no framework. MIT licensed.

**Safety and controls:** least privilege (session keys, payee allowlist), expiry, spend caps, human approval for exceptions, instant revocation, a global pause, a duplicate-invoice guard, replay protection, a non-custodial pull model, and a full on-chain audit trail.

**Business model and roadmap:** a policy layer that agent platforms embed. Free on testnet, then a small fee per settled payment or a team SaaS tier (multi-approver thresholds, category budgets, accounting export). Next: ML-DSA post-quantum signed intents, ERC-8004 agent identity binding, payee-issued invoices (request-to-pay), and push notifications with one-tap approve for parked payments.

**Docs:** README with architecture flowchart, env vars, testnet addresses and reproduction steps: https://github.com/pixelcraftslab/leash-aevum#readme

---

## Checklist against the brief

- [x] Public GitHub repo with clean, readable code, MIT licence and `NOTICE` for third-party code
- [x] Smart contract on Aevum Testnet using tUSD8, with source verified on the explorer
- [x] Live deployment (Netlify) running the end-to-end flow on testnet
- [x] Short demo video
- [x] Documentation: problem, architecture (Mermaid flowchart), core workflows, technologies, env vars, addresses, reproduction steps, constraints, roadmap
- [x] All code written during the build window (repo created Dec 10, 2026)
- [ ] **Top 5 only:** one person attends the live 3–5 minute video-call demo on **Dec 15, 06:00 UTC** (07:00 Skopje time). A pre-recorded video is not accepted. Talking points are below.

## Demo Day talking points (3–5 min, if shortlisted)

1. (30s) Problem: agents that pay can be prompt-injected or hallucinate, and businesses need card-style controls.
2. (2 min) Live: tap Normal → settles (show the tx). Tap Over the cap → parked → approve. Tap Prompt injection → the model drafts it and the contract blocks it. Tap Duplicate → blocked.
3. (1 min) Show the "How it works" checks and the verified contract on the explorer.
4. (30s) Roadmap: PQ-signed intents, ERC-8004 identity, multi-approver, and a per-payment fee model.

## Note on payout

Prizes are paid in USDT, subject to eligibility checks. If DoraHacks asks for a payout address, use an EVM address the owner controls. Do not use the Solana address.
