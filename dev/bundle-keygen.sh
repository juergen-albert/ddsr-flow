#!/bin/sh
# A key pair for a bundle repository (docs/bundle-store.md §3, "Werkzeuge für Betreiber").
#   dev/bundle-keygen.sh <name> [dir]   -> <dir>/<name>.key (private, mode 600), <dir>/<name>.pub
# The private key stays local: never commit it. The public key goes into
# packages/server/trusted-repositories.json (built-in) or into the store page of the editor.
set -e
export PATH="$HOME/.local/share/pnpm:$PATH"
exec node "$(dirname "$0")/../packages/bundle-tools/bin/keygen.mjs" "$@"
