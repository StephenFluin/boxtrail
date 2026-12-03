#!/bin/bash
# Build a clean copy of the extension and zip it for the Chrome Web Store.

cd "$(dirname "$0")/.."
rm -f boxtrail.zip
DIRT=$(git status --porcelain=v2)
if [[ -n $DIRT ]]; then echo "Uncommitted changes:"; echo "${DIRT}"; echo "Commit or stash them first."; exit 1; fi
npm run build || exit 1
(cd build && zip -qr ../boxtrail.zip .)

echo "Built boxtrail.zip."
echo "To try it: chrome://extensions > Developer mode > Load unpacked > build/."
echo "To publish: upload boxtrail.zip in the Chrome Web Store developer dashboard."
