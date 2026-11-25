#!/bin/sh
# Updates the flow server on the Pi (container ddsr-flow, image ddsr-flow-runtime: Node only).
# The app is not in the image: it is the directory /opt/ddsr-flow/app, bind-mounted read-only
# at /app. This script:
#   1. builds the production bundle of @ddsr-flow/server here (pnpm deploy --prod),
#   2. (keeps a copy in ~/.cache/ddsr-flow-deploy/app whose unchanged files keep their time,)
#      makes /opt/ddsr-flow/app-next as a hard-link copy of the running app and syncs the bundle
#      into it (rsync replaces changed files with new ones, so the copy shares nothing that changes),
#   3. keeps the running app as app-prev, moves app-next to app, restarts the container,
#   4. waits until the server answers.
# Back to the version before:  dev/deploy-pi.sh --rollback
# Environment: PI (default pi@192.168.60.106), FLOW_URL (default http://192.168.60.106:1890).
set -e
PI=${PI:-pi@192.168.60.106}
FLOW_URL=${FLOW_URL:-http://192.168.60.106:1890}
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/pnpm:$PATH"

wait_up() {
  start=$(date +%s)
  until curl -s -m 10 -o /dev/null -w '%{http_code}' "$FLOW_URL/api/bundles" | grep -q 200; do
    [ $(( $(date +%s) - start )) -gt 600 ] && { echo "the server does not answer after 10 min" >&2; exit 1; }
    sleep 3
  done
  echo "server up after $(( $(date +%s) - start )) s"
}

if [ "$1" = "--rollback" ]; then
  ssh "$PI" 'set -e; cd /opt/ddsr-flow; test -d app-prev; rm -rf app-bad; mv app app-bad; mv app-prev app; docker restart ddsr-flow >/dev/null'
  echo "rolled back (the replaced version is app-bad)"
  wait_up
  exit 0
fi

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
echo "building the bundle …"
pnpm --filter @ddsr-flow/server deploy --prod "$out/app" >/dev/null
rm -rf "$out/app/data" "$out/app/test" "$out/app/src"
# pnpm gives every file a new time: compare by content into a fixed directory here, so that files
# that did not change keep their time, and the sync to the Pi (by time and size) sends only the changes
stage="${DEPLOY_STAGE:-$HOME/.cache/ddsr-flow-deploy/app}"
mkdir -p "$stage"
# no -t: a file with the same content keeps its old time (-a would copy the new time of pnpm)
rsync -rlpgoD --delete --checksum "$out/app/" "$stage/"
echo "copying to the Pi …"
ssh "$PI" 'set -e; cd /opt/ddsr-flow; rm -rf app-next; cp -al app app-next'
rsync -a --delete --stats "$stage/" "$PI:/opt/ddsr-flow/app-next/" | grep -E 'files transferred|Total transferred'
echo "switching and restarting …"
ssh "$PI" 'set -e; cd /opt/ddsr-flow; rm -rf app-prev; mv app app-prev; mv app-next app; docker restart ddsr-flow >/dev/null'
wait_up
