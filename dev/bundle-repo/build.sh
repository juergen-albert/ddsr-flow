#!/bin/sh
# The test repository of the bundle store (docs/bundle-store.md §8, step 2).
#
#   dev/bundle-repo/build.sh [version]      -> dev/bundle-repo/repo/ (index.json signed, @ddsr-flow/engine-states/<version>/)
#   node dev/bundle-repo/serve.mjs [port]   -> serves dev/bundle-repo/repo over HTTP (default port 18940)
#
# The key pair is made here on the first run: dev/bundle-repo/.keys/test-repo.key (TEST ONLY, never
# committed: .gitignore) and .keys/test-repo.pub. The script prints the public key and its
# fingerprint: add the repository in the store page with them ("Add repository"). The built
# repository (repo/) is not committed either: it is built from the current code (pnpm -r build first).
# The server tests do not use this directory: they make their own key and repository at runtime.
set -e
here=$(cd "$(dirname "$0")" && pwd)
version=${1:-1.0.0}
mkdir -p "$here/.keys" "$here/repo"
if [ ! -f "$here/.keys/test-repo.key" ]; then
  "$here/../bundle-keygen.sh" test-repo "$here/.keys"
fi
"$here/../publish-bundle.sh" --key "$here/.keys/test-repo.key" --repo "$here/repo" --repository ddsr-flow-test \
  --name "ddsr-flow test repository" --version "$version" @ddsr-flow/engine-states
echo "public key:  $(cat "$here/.keys/test-repo.pub")"
