#!/usr/bin/env bash
# One command: rebuild the site, deploy it to Firebase (Hosting + Firestore rules [+ Storage rules when uploads are on]),
# then publish the same build to GitHub Pages (kept live for now).
#   ./deploy.sh            build + Firebase + GitHub Pages
#   ./deploy.sh --no-gh    build + Firebase only
set -euo pipefail
cd "$(dirname "$0")"
FIREBASE=/home/box/.local/bin/firebase
PROJECT=jim-lipe-memorial
python3 build.py
ONLY="hosting,firestore"
if python3 -c "import json,sys; sys.exit(0 if json.load(open('site.json')).get('uploads_enabled') else 1)"; then ONLY="$ONLY,storage"; fi
"$FIREBASE" deploy --only "$ONLY" --project "$PROJECT" --non-interactive --message "deploy.sh $(date +%Y-%m-%d)"
echo "Firebase: https://$PROJECT.web.app/  (admin: https://$PROJECT.web.app/admin.html)"
if [ "$#" -eq 0 ] || [ "$1" != "--no-gh" ]; then ./publish.sh; fi
