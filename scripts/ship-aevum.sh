#!/usr/bin/env bash
# One-shot: deploy + seed on Aevum, verify on Blockscout, update docs, build, deploy site, push.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
forge build
NETWORK=aevum node scripts/deploy.mjs
VAULT=$(node -e "console.log(require('./deployments/aevum.json').vault)")
forge verify-contract "$VAULT" src/LeashVault.sol:LeashVault --chain-id 44005 \
  --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ \
  --constructor-args "$(cast abi-encode 'constructor(address)' 0x456569838f1d43009A91ebA4263147Afd7233483)" --watch || echo "verify: retry later"
node scripts/write-addresses.mjs
npm run build
npx netlify-cli deploy --prod --message "Aevum deployment $VAULT"
git add -A && git commit -qm "Deploy LeashVault to Aevum Testnet ($VAULT)" && git push -q origin main
echo "SHIPPED $VAULT"
