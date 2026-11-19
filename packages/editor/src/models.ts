// Model sources: where classes come from, apart from instances. The DDSR catalog (contracts of
// the model's broker), the Model Atlas (metamodels by nsURI, REST) and uploaded .ecore files.
// Each source yields EPackages; packagesModel() turns them into the structure the class diagram
// shows. Sources are editor state for now (not yet part of the flow model).
import { EPackageRegistry, EResourceSetImpl, registerEcorePackage, type EObject, type EPackage } from '@emfts/core';
import { loadXmi, packagesModel, type CatalogModel } from '@ddsr-flow/catalog';

export const ATLAS_DEFAULT = { url: 'https://model.modelatlas.cloud/atlas/rest', scope: 'dimcity' };

/** One package as a model source lists it. */
export interface PackageEntry {
  name: string;
  nsUri: string;
  version?: string;
  stage?: string;
  /** Loaded content; absent until opened. */
  pkg?: EPackage;
  error?: string;
}

/** Parses .ecore XMI into its EPackage (the first root). */
export function parseEcore(text: string, uri = 'upload.ecore'): EPackage {
  registerEcorePackage();
  const resource = loadXmi(new EResourceSetImpl(), uri, text);
  const root = resource.getContents().get(0) as EObject | undefined;
  if (!root || root.eClass().getName() !== 'EPackage') throw new Error('no EPackage root');
  return root as unknown as EPackage;
}

/** Registers a package and its subpackages by nsURI (a reference may name the subpackage's nsURI); returns the nsURIs. */
export function registerPackages(pkg: EPackage): string[] {
  const out: string[] = [];
  const visit = (p: EPackage) => {
    const ns = p.getNsURI();
    if (ns) {
      EPackageRegistry.INSTANCE.set(ns, p);
      out.push(ns);
    }
    for (const s of p.getESubpackages().toArray()) visit(s as EPackage);
  };
  visit(pkg);
  return out;
}

/**
 * The packages a document defines itself: an EPackage or a subpackage with its nsURI. Not every
 * nsURI attribute: a contract pins the payload models it is typed with (ModelReference, DDSR #256)
 * with an nsURI too, and those are the very packages to load.
 */
const NS_URI = /<(?:[A-Za-z_][\w.-]*:)?(?:EPackage|eSubpackages)\b[^>]*?\snsURI="([^"]+)"/g;
/** A reference into another package: <nsURI>#//… in an href or a type attribute (eType, eSuperTypes). */
const REF = /(?:^|[\s"])([a-z][a-z0-9+.-]*:[^"#\s]+)#\/\//gi;

/** The nsURIs a document refers to that it does not define itself and that are not registered. */
export function missingNsURIs(text: string): string[] {
  const own = new Set([...text.matchAll(NS_URI)].map((m) => m[1]));
  return [...new Set([...text.matchAll(REF)].map((m) => m[1]))]
    .filter((ns) => !own.has(ns) && !EPackageRegistry.INSTANCE.getEPackage(ns));
}

/**
 * The packages the server does not have (it answered 404), with the time of the answer. They are
 * not asked again for a time (default 10 minutes), or until clear() (the button "load catalog").
 */
export class PayloadMisses {
  private readonly at = new Map<string, number>();
  constructor(readonly ttlMs = 10 * 60_000, private readonly now: () => number = Date.now) {}
  has(nsUri: string): boolean {
    const t = this.at.get(nsUri);
    if (t === undefined) return false;
    if (this.now() - t < this.ttlMs) return true;
    this.at.delete(nsUri);
    return false;
  }
  add(nsUri: string): void { this.at.set(nsUri, this.now()); }
  clear(): void { this.at.clear(); }
}

/** The misses of this editor session. */
export const payloadMisses = new PayloadMisses();

/**
 * Payload models (DDSR #256): the packages of the classes the catalog names by nsURI (the return
 * type of an operation: https://…/clusters#//occupancysensing/OccupancySensingCluster). The editor
 * does not have them; the server has them (GET /api/models/content: its local Ecore files, else the
 * broker). Loads each package the documents refer to and that is not registered, the packages it
 * refers to first, and registers it with its subpackages; then type references resolve
 * (types.ts classifierOf). A package that no one has stays unknown (free names, type any). Returns
 * the nsURIs registered now. A package the server did not have is not asked again for a time (misses).
 */
export async function loadPayloadModels(
  documents: string[], fetchEcore: (nsUri: string) => Promise<string | undefined>, misses: PayloadMisses = payloadMisses,
): Promise<string[]> {
  const registered: string[] = [];
  const asked = new Set<string>();
  const load = async (ns: string): Promise<void> => {
    if (asked.has(ns) || EPackageRegistry.INSTANCE.getEPackage(ns) || misses.has(ns)) return;
    asked.add(ns);
    let text: string | undefined;
    try { text = await fetchEcore(ns); } catch { return; }
    if (text === undefined) misses.add(ns);
    if (text === undefined || EPackageRegistry.INSTANCE.getEPackage(ns)) return;
    for (const dep of missingNsURIs(text)) await load(dep);
    try {
      registered.push(...registerPackages(parseEcore(text, `${ns}.ecore`)));
    } catch { /* not an Ecore: stays unknown */ }
  };
  for (const ns of new Set(documents.flatMap((d) => missingNsURIs(d)))) await load(ns);
  return registered;
}

/** Model Atlas REST (docs/models-and-instances.md, section 8): list and fetch metamodels by nsURI. */
export class AtlasSource {
  constructor(public url: string, public scope: string) {}

  private base() { return `${this.url.replace(/\/+$/, '')}/${encodeURIComponent(this.scope)}`; }

  async list(): Promise<PackageEntry[]> {
    const res = await fetch(`${this.base()}/schema`, { headers: { Accept: 'application/json' } });
    if (res.status === 204) return [];
    if (!res.ok) throw new Error(`Atlas ${res.status} ${res.statusText}`);
    const body = await res.json() as { metadata?: { objectName?: string; version?: string; stage?: string; properties?: { nsUri?: string } }[] };
    return (body.metadata ?? [])
      .filter((m) => m.properties?.nsUri)
      .map((m) => ({ name: m.objectName ?? m.properties!.nsUri!, nsUri: m.properties!.nsUri!, version: m.version, stage: m.stage }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async load(nsUri: string): Promise<EPackage> {
    const res = await fetch(`${this.base()}/schema/content?nsUri=${encodeURIComponent(nsUri)}`, { headers: { Accept: 'application/xml' } });
    if (!res.ok) throw new Error(`Atlas ${res.status} ${res.statusText}`);
    return parseEcore(await res.text(), `${nsUri}.ecore`);
  }
}

/** The class model of loaded packages (for the class diagram). */
export function modelOf(entries: PackageEntry[]): CatalogModel {
  return packagesModel(entries.flatMap((e) => (e.pkg ? [e.pkg] : [])));
}

/** Type keys (nsURI#//Name) of the classes and enums directly in a package. */
export function classKeys(model: CatalogModel, nsUri: string): string[] {
  return Object.values(model.types).filter((t) => t.nsURI === nsUri && t.known).map((t) => t.key);
}
