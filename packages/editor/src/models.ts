// Model sources: where classes come from, apart from instances. The DDSR catalog (contracts of
// the model's broker), the Model Atlas (metamodels by nsURI, REST) and uploaded .ecore files.
// Each source yields EPackages; packagesModel() turns them into the structure the class diagram
// shows. Sources are editor state for now (not yet part of the flow model).
import { EResourceSetImpl, registerEcorePackage, type EObject, type EPackage } from '@emfts/core';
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
  if (!root || root.eClass().getName() !== 'EPackage') throw new Error('keine EPackage-Wurzel');
  return root as unknown as EPackage;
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
