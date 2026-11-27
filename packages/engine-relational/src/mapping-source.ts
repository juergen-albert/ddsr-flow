// Loading of a mapping set (Node): the .orm.xmi file, the files it refers to by a relative href
// (the CWM schema) and the .ecore files of its folder whose nsURI it refers to (the domain
// package; registered by nsURI). FileMappingSource is the default source of the flow elements
// (service flow.relational.mappings, docs/relational-mapping.md §7).
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { EObject } from '@emfts/core';
import type { MappingSource } from './handlers.js';
import { loadResources, nsUriOf, type XmiResource } from './metamodel.js';

/** A loaded mapping set: the root EntityMappings and all resources (domain package, schema, mapping). */
export interface LoadedMapping {
  mapping: EObject;
  resources: XmiResource[];
}

/** The bases (the part before #) of the hrefs of an XMI text. */
const hrefBases = (text: string): string[] => [...new Set([...text.matchAll(/href="([^"#]*)#/g)].map((m) => m[1]).filter(Boolean))];

/**
 * Loads texts of a mapping set (URI → text): .ecore texts first, then the others, the mapping last.
 * The URIs are the names that the hrefs use (e.g. shop.schema.xmi).
 */
export function loadMappingTexts(mappingUri: string, texts: Record<string, string>): LoadedMapping {
  return loadModelTexts(mappingUri, texts, 'EntityMappings');
}

/** Loads texts of a model (URI → text) whose main resource has a root of the class rootClass (EntityMappings, MaskSet). */
export function loadModelTexts(mainUri: string, texts: Record<string, string>, rootClass: string): LoadedMapping {
  const entries = Object.entries(texts);
  const ordered = [
    ...entries.filter(([u]) => u.endsWith('.ecore')),
    ...entries.filter(([u]) => !u.endsWith('.ecore') && u !== mainUri),
    ...entries.filter(([u]) => u === mainUri),
  ];
  const { resources } = loadResources(ordered);
  const main = resources[resources.length - 1];
  const mapping = main.getContents().get(0) as EObject | undefined;
  if (!mapping || mapping.eClass().getName() !== rootClass) throw new Error(`${mainUri} has no ${rootClass}`);
  return { mapping, resources };
}

/** Loads a mapping set from a file: the files it refers to in its folder, and the .ecore files of the folder that it needs. */
export function loadMappingFile(file: string): LoadedMapping {
  return loadModelFile(file, 'EntityMappings');
}

/** Loads a model file (mapping set, mask set) with the files it refers to in its folder and the .ecore files of the folder that it needs. */
export function loadModelFile(file: string, rootClass: string): LoadedMapping {
  const dir = dirname(file);
  const text = readFileSync(file, 'utf8');
  const texts: Record<string, string> = {};
  const bases = hrefBases(text);
  for (const base of bases) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(base)) continue; // an nsURI or another absolute URI
    texts[base] = readFileSync(join(dir, base), 'utf8');
  }
  const wanted = new Set(bases.filter((b) => /^[a-z][a-z0-9+.-]*:/i.test(b)));
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ecore'))) {
    const t = readFileSync(join(dir, f), 'utf8');
    const ns = nsUriOf(t);
    if (ns && wanted.has(ns)) texts[f] = t;
  }
  texts[basename(file)] = text;
  return loadModelTexts(basename(file), texts, rootClass);
}

/** Mapping sets from files below a folder (a location is a path relative to it, or absolute); each file is loaded once. */
export class FileMappingSource implements MappingSource {
  private readonly cache = new Map<string, EObject>();

  constructor(readonly baseDir: string = process.env.FLOW_RELATIONAL_DIR ?? process.cwd(), private readonly rootClass = 'EntityMappings') {}

  load(location: string): EObject {
    const file = isAbsolute(location) ? location : resolve(this.baseDir, location);
    let m = this.cache.get(file);
    if (!m) {
      m = loadModelFile(file, this.rootClass).mapping;
      this.cache.set(file, m);
    }
    return m;
  }
}

/** Mask sets from files below a folder (as FileMappingSource; the root of a file is a MaskSet). */
export class FileMaskSource extends FileMappingSource {
  constructor(baseDir?: string) {
    super(baseDir, 'MaskSet');
  }
}
