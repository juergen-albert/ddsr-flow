// The server asks for the local payload models on each request of the editor (GET /api/models,
// /api/models/content); a model file can be large (clusters.ecore: 3 MB). A file is read again only
// when it changed: path, time of the last change and size.
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clearModelFileCache, localModelText, localModels } from '../src/index.js';

const ecore = (ns: string, name = 'a') => `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="${name}" nsURI="${ns}" nsPrefix="${name}"/>
`;

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
  clearModelFileCache();
});

describe('local model files', () => {
  it('are read again only when time of change or size differ', () => {
    dir = mkdtempSync(join(tmpdir(), 'ddsr-models-'));
    const file = join(dir, 'a.ecore');
    writeFileSync(file, ecore('urn:one'));
    // whole seconds: utimes keeps them exactly
    const mtime = new Date(Math.floor(statSync(file).mtimeMs / 1000) * 1000 - 10_000);
    const atime = mtime;
    utimesSync(file, atime, mtime);
    expect(localModels([dir])).toEqual([{ nsURI: 'urn:one', path: file }]);
    // same size, same time of change: the cache answers (the new text is not read)
    writeFileSync(file, ecore('urn:two'));
    utimesSync(file, atime, mtime);
    expect(localModels([dir])).toEqual([{ nsURI: 'urn:one', path: file }]);
    expect(localModelText('urn:one', [dir])).toContain('urn:one');
    // other size: read again
    writeFileSync(file, ecore('urn:three-longer'));
    expect(localModels([dir])).toEqual([{ nsURI: 'urn:three-longer', path: file }]);
    // other time of change, same size: read again
    writeFileSync(file, ecore('urn:four-longer'));
    utimesSync(file, atime, new Date(mtime.getTime() + 5000));
    expect(localModelText('urn:four-longer', [dir])).toContain('urn:four-longer');
    // a new file in the directory is found
    writeFileSync(join(dir, 'b.ecore'), ecore('urn:b', 'b'));
    expect(localModels([dir]).map((m) => m.nsURI)).toEqual(['urn:four-longer', 'urn:b']);
  });
});
