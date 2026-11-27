// The metamodels of the bundle as dynamic EMF packages (docs/relational-mapping.md §2): the CWM
// packages that resource.relational needs (core, datatypes, keysindexes, behavioral, instance,
// relational; copied from org.eclipse.daanse.cwm, model/cwm/README.md), our mapping model
// (model/relational-mapping.ecore, nsURI http://eclipse.org/fennec/flow/relational/1.0) and Fennec
// eorm (model/fennec/eorm.ecore, only to load and check an export) and the masks (model/mask.ecore). Loaded once from the files of
// the package and registered by nsURI in EPackageRegistry.INSTANCE.
import { readFileSync } from 'node:fs';
import {
  EPackageRegistry, EResourceSetImpl, registerEcorePackage, URI, XMIResourceFactory, type EObject, type EPackage, type Resource, type ResourceSet,
} from '@emfts/core';

export const NS = {
  core: 'http://www.omg.org/spec/CWM/1.1/objectmodel/core',
  datatypes: 'http://www.omg.org/spec/CWM/1.1/foundation/datatypes',
  keysindexes: 'http://www.omg.org/spec/CWM/1.1/foundation/keysindexes',
  behavioral: 'http://www.omg.org/spec/CWM/1.1/objectmodel/behavioral',
  instance: 'http://www.omg.org/spec/CWM/1.1/objectmodel/instance',
  relational: 'http://www.omg.org/spec/CWM/1.1/resource/relational',
  orm: 'http://eclipse.org/fennec/flow/relational/1.0',
  eorm: 'https://eclipse.org/fennec/persistence/eorm/1.0.0',
  mask: 'http://eclipse.org/fennec/flow/mask/1.0',
} as const;

export type Pkg = keyof typeof NS;

/** The files in load order (a package after the packages it refers to). */
const FILES: [Pkg, string][] = [
  ['core', 'cwm/core.ecore'], ['datatypes', 'cwm/datatypes.ecore'], ['keysindexes', 'cwm/keysindexes.ecore'],
  ['behavioral', 'cwm/behavioral.ecore'], ['instance', 'cwm/instance.ecore'], ['relational', 'cwm/relational.ecore'],
  ['orm', 'relational-mapping.ecore'], ['eorm', 'fennec/eorm.ecore'], ['mask', 'mask.ecore'],
];

/** The folder model/ of the package (from src/ and from dist/). */
export const MODEL_DIR = new URL('../model/', import.meta.url);

export const xmi = new XMIResourceFactory();
const packages = new Map<Pkg, EPackage>();

/** Runs a load; the EMFTs warnings for references that resolve later go to the list (or are dropped). */
export function quiet<T>(load: () => T, unresolved?: string[]): T {
  const warn = console.warn;
  const replace = (w: typeof console.warn) => { try { console.warn = w; } catch { /* a locked console: the warnings stay */ } };
  replace((...args: unknown[]) => {
    const text = String(args[0]);
    if (text.startsWith('[XMLHandler] Forward ref UNRESOLVED')) { unresolved?.push(text); return; }
    warn.apply(console, args);
  });
  try { return load(); } finally { replace(warn); }
}

/** Registers a package and its sub packages by nsURI. */
export function registerPackage(pkg: EPackage): void {
  const uri = pkg.getNsURI();
  if (uri) EPackageRegistry.INSTANCE.set(uri, pkg);
  for (const sub of (pkg.getESubpackages() as unknown as { toArray(): EPackage[] }).toArray()) registerPackage(sub);
}

/** Loads all metamodel packages once and registers them by nsURI. */
export function metamodel(): Map<Pkg, EPackage> {
  if (packages.size) return packages;
  registerEcorePackage();
  for (const [key, file] of FILES) {
    const known = EPackageRegistry.INSTANCE.getEPackage(NS[key]);
    if (known) { packages.set(key, known); continue; }
    const pkg = loadEcore(readFileSync(new URL(file, MODEL_DIR), 'utf8'), file.split('/').pop()!);
    if (pkg.getNsURI() !== NS[key]) throw new Error(`${file} declares ${pkg.getNsURI()}, expected ${NS[key]}`);
    registerPackage(pkg);
    packages.set(key, pkg);
  }
  return packages;
}

/** The package of a metamodel. */
export const pkg = (key: Pkg): EPackage => metamodel().get(key)!;

/**
 * Loads an .ecore text into its own resource set, registers the EPackage by its nsURI and gives
 * it. The URI of the resource is the nsURI of the package (default): references to its classes
 * are then by nsURI.
 */
export function loadEcore(text: string, name = /\bnsURI="([^"]+)"/.exec(text)?.[1] ?? 'model.ecore'): EPackage {
  registerEcorePackage();
  const rs = new EResourceSetImpl();
  const resource = xmi.createResource(URI.createURI(name)) as unknown as Resource & { loadFromString(t: string): void };
  attach(rs, resource);
  quiet(() => resource.loadFromString(text));
  const pkg = resource.getContents().get(0) as unknown as EPackage;
  registerPackage(pkg);
  return pkg;
}

/** Adds a resource to a resource set; EMFTs does not set the resource set of the resource on add (proxies resolve through it). */
function attach(rs: ResourceSet, r: Resource): void {
  rs.getResources().add(r as never);
  (r as unknown as { setResourceSet?(s: ResourceSet): void }).setResourceSet?.(rs);
}

/** A new XMI resource in the resource set. */
export function newResource(rs: ResourceSet, uri: string): XmiResource {
  const r = xmi.createResource(URI.createURI(uri)) as unknown as XmiResource;
  attach(rs, r);
  return r;
}

/** The parts of an XMI resource of EMFTs that the bundle uses. */
export interface XmiResource extends Resource {
  loadFromString(text: string): void;
  saveToString(): string;
  setID(o: EObject, id: string): void;
  getID(o: EObject): string | null;
}

/** The nsURI that an .ecore text declares (the first one: the root package). */
export const nsUriOf = (ecoreText: string): string | undefined => /\bnsURI="([^"]+)"/.exec(ecoreText)?.[1];

/**
 * Loads texts into one resource set (URI → text) in the given order and gives the resources. An
 * .ecore text goes into a resource whose URI is its nsURI and is registered by its nsURI: the
 * mapping refers to the domain classes by nsURI (href="nsURI#//Kunde"), as Fennec eorm does.
 */
export function loadResources(texts: ReadonlyArray<[string, string]>, rs: ResourceSet = new EResourceSetImpl()): { rs: ResourceSet; resources: XmiResource[] } {
  metamodel();
  const resources: XmiResource[] = [];
  for (const [uri, text] of texts) {
    // a package that is registered already stays: the objects of the process use its classes
    const ns = uri.endsWith('.ecore') ? nsUriOf(text) : undefined;
    if (ns && EPackageRegistry.INSTANCE.getEPackage(ns)) continue;
    const r = newResource(rs, ns ?? uri);
    quiet(() => r.loadFromString(text));
    const root = r.getContents().get(0) as unknown as EPackage | undefined;
    if (root && root.eClass().getName() === 'EPackage') registerPackage(root);
    resources.push(r);
  }
  return { rs, resources };
}
