// Payload models (DDSR #256): the EPackages the values of a contract are typed with. A value of a
// package this process does not know cannot be read as a model object (the XMI loader finds no
// factory and the value is undefined). Where the packages come from, in this order:
//   1. already registered (EPackageRegistry.INSTANCE: generated or loaded before);
//   2. local Ecore files: MessagingOptions.modelPaths, else the env var DDSR_FLOW_MODELS
//      (files or directories of *.ecore, separated by the path delimiter ':');
//   3. the broker: GET <broker>/models?nsURI=… (WIRE_FORMAT.md, the spec way; a broker that has
//      no such model answers 404, a miss is kept for a minute).
// A package that none of them has is unknown: the caller reads the document generically
// (plain-values.ts, xmiToPlain).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { EPackageRegistry, type EObject } from '@emfts/core';
import { deserializeFromXmi } from '@ddsr/client';
import { quietUnresolved } from '@ddsr-flow/catalog';

export const MODELS_ENV = 'DDSR_FLOW_MODELS';

export interface PayloadModelOptions {
  /** Ecore files or directories; default: DDSR_FLOW_MODELS. */
  paths?: string[];
  /** The Ecore of a package from the broker, or undefined when it has none. */
  fetchModel?: (nsURI: string) => Promise<string | undefined>;
  log?: (message: string) => void;
}

interface PackageLike {
  getNsURI(): string | null;
  getESubpackages(): { toArray(): unknown[] };
}

/** Registers a package and its subpackages (a value names the subpackage's nsURI). */
export function registerPackage(root: unknown): string[] {
  const out: string[] = [];
  const visit = (p: PackageLike) => {
    const ns = p.getNsURI();
    if (ns) {
      EPackageRegistry.INSTANCE.set(ns, p as never);
      out.push(ns);
    }
    for (const s of p.getESubpackages().toArray()) visit(s as PackageLike);
  };
  visit(root as PackageLike);
  return out;
}

/** Reads an Ecore document and registers its packages; returns their nsURIs. */
export function registerEcore(ecore: string, uri = 'temp://payload-model.ecore'): string[] {
  const read = quietUnresolved(uri, () => deserializeFromXmi(ecore, uri));
  const roots = (Array.isArray(read) ? read : [read]) as EObject[];
  return roots.filter((r) => r.eClass().getName() === 'EPackage').flatMap((r) => registerPackage(r));
}

export function knows(nsURI: string): boolean {
  return EPackageRegistry.INSTANCE.has(nsURI);
}

/** The paths of DDSR_FLOW_MODELS. */
export function modelPathsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env[MODELS_ENV] ?? '').split(delimiter).map((s) => s.trim()).filter(Boolean);
}

interface LocalFile { path: string; text: string; defines: string[]; uses: string[] }

const NS_URI = /\bnsURI="([^"]+)"/g;
const HREF = /(?:^|[\s"])([a-z][a-z0-9+.-]*:\/\/[^"#\s]+)#\/\//gi;

function localFiles(paths: string[]): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const s = statSync(p, { throwIfNoEntry: false });
    if (!s) continue;
    if (s.isDirectory()) {
      for (const f of readdirSync(p).sort()) if (f.endsWith('.ecore')) out.push(join(p, f));
    } else {
      out.push(p);
    }
  }
  return out;
}

/** The files read before, by path: read again only when the time of the last change or the size differs. */
const fileCache = new Map<string, { mtimeMs: number; size: number; file: LocalFile }>();

/** Forgets the files read before (tests). */
export function clearModelFileCache(): void {
  fileCache.clear();
}

/** The local Ecore files (files or directories) with the nsURIs they define and use. */
function readLocal(paths: string[], log: (message: string) => void): LocalFile[] {
  const files: LocalFile[] = [];
  for (const path of localFiles(paths)) {
    try {
      const stat = statSync(path);
      const cached = fileCache.get(path);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        files.push(cached.file);
        continue;
      }
      const text = readFileSync(path, 'utf8');
      const defines = [...text.matchAll(NS_URI)].map((m) => m[1]);
      const uses = [...new Set([...text.matchAll(HREF)].map((m) => m[1]))].filter((u) => !defines.includes(u));
      const file = { path, text, defines, uses };
      fileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, file });
      files.push(file);
    } catch (err) {
      fileCache.delete(path);
      log(`payload model ${path}: ${(err as Error).message}`);
    }
  }
  return files;
}

/**
 * The packages of the local Ecore files (default: DDSR_FLOW_MODELS), also the subpackages: the
 * nsURI and the file that defines it. A file is read again only when it changed (path, time of the
 * last change and size; the server asks on each request of the editor).
 */
export function localModels(paths: string[] = modelPathsFromEnv()): Array<{ nsURI: string; path: string }> {
  return readLocal(paths, () => undefined).flatMap((f) => f.defines.map((nsURI) => ({ nsURI, path: f.path })));
}

/**
 * The Ecore text of the local file that defines the package (also a subpackage: the whole file),
 * or undefined.
 */
export function localModelText(nsURI: string, paths: string[] = modelPathsFromEnv()): string | undefined {
  return readLocal(paths, () => undefined).find((f) => f.defines.includes(nsURI))?.text;
}

export class PayloadModels {
  private local?: Promise<void>;
  private readonly misses = new Map<string, number>();
  private readonly log: (message: string) => void;

  constructor(private readonly options: PayloadModelOptions = {}) {
    this.log = options.log ?? (() => undefined);
  }

  /** Makes the packages known where a source has them; returns those that stay unknown. */
  async ensure(nsURIs: Iterable<string>): Promise<string[]> {
    let wanted = [...new Set(nsURIs)].filter((ns) => !knows(ns));
    if (!wanted.length) return [];
    this.local ??= this.loadLocal();
    await this.local;
    wanted = wanted.filter((ns) => !knows(ns));
    for (const ns of wanted) if (!knows(ns)) await this.fromBroker(ns); // one Ecore may bring several
    return wanted.filter((ns) => !knows(ns));
  }

  /** All local Ecore files, each after the files whose packages it refers to. */
  private async loadLocal(): Promise<void> {
    const files = readLocal(this.options.paths ?? modelPathsFromEnv(), this.log);
    const pending = [...files];
    const definedBy = (ns: string) => pending.some((f) => f.defines.includes(ns));
    while (pending.length) {
      // a file whose references are known or not defined by another pending file; a cycle takes the first
      const i = Math.max(0, pending.findIndex((f) => f.uses.every((u) => knows(u) || !definedBy(u))));
      const [f] = pending.splice(i, 1);
      try {
        const registered = registerEcore(f.text, `file://${f.path}`);
        this.log(`payload model ${f.path}: ${registered.length} package(s)`);
      } catch (err) {
        this.log(`payload model ${f.path}: ${(err as Error).message}`);
      }
    }
  }

  private async fromBroker(nsURI: string): Promise<void> {
    if (!this.options.fetchModel) return;
    const missed = this.misses.get(nsURI);
    if (missed !== undefined && Date.now() - missed < 60_000) return;
    try {
      const ecore = await this.options.fetchModel(nsURI);
      if (ecore === undefined) {
        this.misses.set(nsURI, Date.now());
        return;
      }
      registerEcore(ecore, `${nsURI}.ecore`);
      this.misses.delete(nsURI);
      this.log(`payload model ${nsURI}: from the broker`);
    } catch (err) {
      this.misses.set(nsURI, Date.now());
      this.log(`payload model ${nsURI}: ${(err as Error).message}`);
    }
  }
}
