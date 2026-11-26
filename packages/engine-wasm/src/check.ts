// Checks of a WASM module before the runtime hosts it (docs/bundle-store.md §11): it imports only
// ctx.* functions of the Context contract, it exports memory, alloc and execute, and its first
// memory declares a maximum of at most the limit. Adapted from the prototype
// (~/dev2/ddsr-bundles/shared/wasm-check.js). The signature and the SHA-256 of the module are checked
// by the bundle store before (signed index → manifest → module).
import { CONTEXT_FUNCTIONS, REQUIRED_EXPORTS } from './contract.js';

/** The declared limits of the first memory (section 5) of a module, in 64 KiB pages. */
export function memoryLimits(bytes: Uint8Array): { min: number; max?: number } | undefined {
  if (bytes.length < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) return undefined;
  let i = 8;
  const leb = () => {
    let r = 0, s = 0, b: number;
    do { b = bytes[i++]; r |= (b & 0x7f) << s; s += 7; } while (b & 0x80 && i < bytes.length);
    return r >>> 0;
  };
  while (i < bytes.length) {
    const id = bytes[i++];
    const size = leb();
    const end = i + size;
    if (id === 5) {
      leb(); // count
      const flags = bytes[i++];
      const min = leb();
      return flags & 1 ? { min, max: leb() } : { min };
    }
    i = end;
  }
  return undefined;
}

/** Compiles and checks a module; throws with the reason. */
export async function checkModule(module: Uint8Array, manifest: { id: string; memoryMaxPages: number }, maxPages = 16): Promise<WebAssembly.Module> {
  const compiled = await WebAssembly.compile(module as unknown as BufferSource);
  const known = new Set(CONTEXT_FUNCTIONS.map((f) => f.name));
  for (const imp of WebAssembly.Module.imports(compiled)) {
    if (imp.module !== 'ctx' || imp.kind !== 'function' || !known.has(imp.name)) {
      throw new Error(`${manifest.id}: import ${imp.module}.${imp.name} is not a function of the Context contract`);
    }
  }
  const names = WebAssembly.Module.exports(compiled).map((e) => e.name);
  for (const need of REQUIRED_EXPORTS) if (!names.includes(need)) throw new Error(`${manifest.id}: export ${need} is missing`);
  const limit = Math.min(Number(manifest.memoryMaxPages) || 0, maxPages);
  const mem = memoryLimits(module);
  if (mem?.max === undefined || mem.max > limit) throw new Error(`${manifest.id}: memory must declare a maximum of at most ${limit} pages (64 KiB each)`);
  return compiled;
}
