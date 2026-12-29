// The prefix the editor is served below (base.ts): from <base href>, set by the server.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const withBase = (href: string | null) => {
  vi.stubGlobal('document', {
    querySelector: () => (href === null ? null : {}),
    baseURI: href === null ? 'http://h/' : `http://h${href}`,
  });
};

describe('base', () => {
  it('is empty without <base href>: paths stay as they are', async () => {
    withBase(null);
    const { BASE, at, pagePath } = await import('../src/base');
    expect(BASE).toBe('');
    expect(at('/api/flows')).toBe('/api/flows');
    expect(pagePath('/forms/x')).toBe('/forms/x');
  });

  it('puts the prefix before the paths of the server, not before other URLs', async () => {
    withBase('/api/flow/app/');
    const { BASE, at, pagePath } = await import('../src/base');
    expect(BASE).toBe('/api/flow/app');
    expect(at('/api/flows')).toBe('/api/flow/app/api/flows');
    expect(at('http://broker/x')).toBe('http://broker/x');
    expect(at('//other/x')).toBe('//other/x');
    expect(at('@ddsr-flow/engine-red/editor')).toBe('@ddsr-flow/engine-red/editor');
    expect(pagePath('/api/flow/app/forms/start/d/e')).toBe('/forms/start/d/e');
    expect(pagePath('/api/flow/app')).toBe('/');
  });
});
