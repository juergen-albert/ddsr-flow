// The editor parts of all workspace bundles, as the editor has them with a server that loads all
// bundles (plain: the same parts as with TSM). Imported by the tests that need them.
import { loadPlain, WORKSPACE_BUNDLES } from '../src/bundle-loader';
import { editorBundles } from '../src/editor-bundles';
import { paletteItems } from '../src/palette';

await loadPlain(WORKSPACE_BUNDLES);

/** The palette with all bundles (no Node-RED types). */
export const allItems = () => paletteItems(editorBundles.value);
