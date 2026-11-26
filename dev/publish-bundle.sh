#!/bin/sh
# Publishes a bundle into a repository directory (docs/bundle-store.md §2, §3):
#   dev/publish-bundle.sh --key <private key> --repo <dir> [--version x.y.z] [--repository <id>]
#                         [--name <text>] [--expires-days n] [--next-key <public key>] [--permissions a,b] <package>
# <package>: a package directory or a workspace package name (e.g. @ddsr-flow/engine-states); build it
# first (pnpm -r build: the engine part is its dist/tsm.js). The tool builds server.js and editor.js
# (one ESM file each, Vite), copies the models, writes manifest.json with the SHA-256 of each file,
# index.json with revision + 1 and signs it (index.json.sig, Ed25519).
# Example (the test repository):
#   dev/bundle-keygen.sh test-repo /tmp/keys
#   dev/publish-bundle.sh --key /tmp/keys/test-repo.key --repo dev/bundle-repo --version 1.0.0 @ddsr-flow/engine-states
set -e
export PATH="$HOME/.local/share/pnpm:$PATH"
exec node "$(dirname "$0")/../packages/bundle-tools/bin/publish.mjs" "$@"
