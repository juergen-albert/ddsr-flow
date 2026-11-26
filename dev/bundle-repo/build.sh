#!/bin/sh
# The test repository of the bundle store (docs/bundle-store.md §8, steps 2, 3 and 5).
#
#   dev/bundle-repo/build.sh [version]      -> dev/bundle-repo/repo/ (index.json signed, @ddsr-flow/engine-states/<version>/,
#                                              the WASM bundles @example/threshold, @example/sneaky, @example/scale-rs,
#                                              the trusted JavaScript bundles @example/well-behaved, @example/forbidden,
#                                              @example/rule-pass, and the feature @example/trusted-pair)
#   node dev/bundle-repo/serve.mjs [port]   -> serves dev/bundle-repo/repo over HTTP (default port 18940)
#
# The key pair is made here on the first run: dev/bundle-repo/.keys/test-repo.key (TEST ONLY, never
# committed: .gitignore) and .keys/test-repo.pub. The script prints the public key and its
# fingerprint: add the repository in the store page with them ("Add repository"). The built
# repository (repo/) is not committed either: it is built from the current code (pnpm -r build first).
# The server tests do not use this directory: they make their own key and repository at runtime.
#
# The WASM bundles (dev/bundle-repo/wasm/<name>/bundle.json): threshold and sneaky are WAT (assembled by
# packages/bundle-tools/lib/wat.mjs), scale-rs is Rust (rustc +stable --target wasm32-unknown-unknown;
# left out with a note when that toolchain is missing). They run in the WASM runtime at each trust level.
#
# The JavaScript bundles run by the trust level of the repository: add it with trust "trusted" to run
# engine-states and the bundles of js/ in SES compartments (step 5; the server must run with lockdown,
# FLOW_SES default on). With "restricted" (the default) only the WASM bundles install. The bundles of js/
# ask for net:http://127.0.0.1:18941: serve the repository on that port (serve.mjs 18941).
set -e
here=$(cd "$(dirname "$0")" && pwd)
version=${1:-1.0.0}
mkdir -p "$here/.keys" "$here/repo"
if [ ! -f "$here/.keys/test-repo.key" ]; then
  "$here/../bundle-keygen.sh" test-repo "$here/.keys"
fi
publish() {
  "$here/../publish-bundle.sh" --key "$here/.keys/test-repo.key" --repo "$here/repo" --repository ddsr-flow-test \
    --name "ddsr-flow test repository" "$@"
}
publish --version "$version" @ddsr-flow/engine-states
publish --wasm "$here/wasm/threshold"
publish --wasm "$here/wasm/sneaky"
if rustc +stable --print target-libdir --target wasm32-unknown-unknown >/dev/null 2>&1; then
  publish --wasm "$here/wasm/scale-rs"
else
  echo "scale-rs: not built (rustc +stable without the target wasm32-unknown-unknown)"
fi
publish "$here/js/well-behaved"
publish "$here/js/forbidden"
publish "$here/js/rule-pass"
publish --feature "$here/features/trusted-pair.json"
echo "public key:  $(cat "$here/.keys/test-repo.pub")"
