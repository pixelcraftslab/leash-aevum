#!/usr/bin/env bash
# Polls the deployer until it holds tQDAY gas and >= 2 tUSD8, then ships everything once.
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
ADDR=0x23F580D64F3E0996964264942ad7B28cdb4d38D3
RPC=https://rpc-test.qday.info
END=$(date -d '2026-12-11 07:40 UTC' +%s)
while [ "$(date +%s)" -lt "$END" ]; do
  GAS=$(cast balance $ADDR --rpc-url $RPC 2>/dev/null || echo 0)
  USD=$(cast call 0x456569838f1d43009A91ebA4263147Afd7233483 "balanceOf(address)(uint256)" $ADDR --rpc-url $RPC 2>/dev/null | awk '{print $1}' || echo 0)
  echo "$(date -u +%FT%TZ) gas=$GAS tusd8=$USD"
  if [ "${GAS:-0}" != "0" ] && [ "${USD:-0}" -ge 2000000 ] 2>/dev/null; then
    echo "funded: shipping"; sleep 20
    ./scripts/ship-aevum.sh && sleep 60 && ./scripts/finish-media.sh && echo "ALL DONE" && exit 0
    echo "ship failed"; exit 1
  fi
  sleep 60
done
echo "deadline reached without funds"
