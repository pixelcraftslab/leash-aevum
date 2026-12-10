#!/usr/bin/env bash
# After the live deploy: screenshots + captioned demo video from the production site, then redeploy and push.
set -euo pipefail
cd "$(dirname "$0")/.."
URL=${1:-https://leash-aevum.netlify.app/}
node scripts/media/screenshots.mjs "$URL" submission
node scripts/media/video.mjs "$URL" /tmp/leash-demo.webm
ffmpeg -loglevel error -y -i /tmp/leash-demo.webm -c:v libx264 -pix_fmt yuv420p -crf 26 -preset slow -movflags +faststart -an submission/demo.mp4
cp submission/demo.mp4 public/demo.mp4
npx netlify-cli deploy --prod --message "demo video + screenshots"
git add -A && git commit -qm "Add demo video and screenshots from the live site" && git push -q origin main
echo "MEDIA DONE"
