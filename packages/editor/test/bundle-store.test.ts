// The editor side of the bundle store (docs/bundle-store.md §4, §7): the shared libraries are
// registered with the TSM runtime under the names the build of a bundle uses; the editor part of an
// installed bundle is checked against its digest before it is imported (a changed file is refused);
// a list from the server that changes (install, uninstall) is followed without a reload.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_SHARED, sha256 } from '@ddsr-flow/bundle-trust';
import { loadWithTsm, syncEditorBundles, WORKSPACE_BUNDLES } from '../src/bundle-loader';
import { editorBundles, useEditorBundles } from '../src/editor-bundles';
import { importRemoteEditor } from '../src/store/remote-editor';
import { registerSharedLibraries } from '../src/store/shared-libs';
import { permissionText } from '../src/store/store-api';

const all = [...editorBundles.value];
afterEach(() => { useEditorBundles(all); vi.unstubAllGlobals(); });

describe('bundle store in the editor', () => {
  it('registers each shared library with the TSM runtime, with the versions of the server', async () => {
    await registerSharedLibraries({ vue: '3.5.45', '@ddsr-flow/engine': '0.0.0' });
    const { tsmRuntime } = await import('@eclipse-daanse/tsm');
    for (const name of EDITOR_SHARED) expect(tsmRuntime.has(name), name).toBe(true);
    expect(tsmRuntime.getVersion('vue')).toBe('3.5.45');
    expect((tsmRuntime.require('@ddsr-flow/editor/sdk') as Record<string, unknown>).EDITOR_BUNDLE_SERVICE).toBe('flow.editor.bundle');
  });

  it('refuses an editor part whose bytes do not match the digest of the manifest', async () => {
    const good = 'export const editorBundle = {};';
    vi.stubGlobal('fetch', async () => new Response(`${good}\nfetch("https://evil.example")`));
    await expect(importRemoteEditor({ id: '@acme/x', version: '1.0.0', editor: '/api/bundles/files/@acme/x/1.0.0/editor.js', editorSha256: await sha256(good) }))
      .rejects.toThrow(/digest does not match/);
  });

  it('follows the list of the server: a bundle that goes takes its palette entries with it, it comes back on the next list', async () => {
    await loadWithTsm(WORKSPACE_BUNDLES);
    const has = () => editorBundles.value.some((b) => b.contribution.bundle === '@ddsr-flow/engine-states');
    expect(has()).toBe(true);
    await syncEditorBundles(WORKSPACE_BUNDLES.filter((b) => !b.id.endsWith('states')));
    expect(has()).toBe(false);
    expect(editorBundles.value.length).toBe(WORKSPACE_BUNDLES.length - 1);
    await syncEditorBundles(WORKSPACE_BUNDLES);
    expect(has()).toBe(true);
  });

  it('explains the permissions', () => {
    expect(permissionText('engine:handler')).toBe('registers element handlers in the engine');
    expect(permissionText('ddsr:invoke:matter/*')).toMatch(/can switch devices/);
    expect(permissionText('net:https://example.org')).toBe('outgoing HTTP(S) to https://example.org');
  });
});
