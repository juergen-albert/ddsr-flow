// The mapping sets of the bundle relational for the editor (docs/relational-mapping.md §9): the
// mapping node shows one, the DB box offers its root classes as ports, the mapping view shows the
// classes against the tables, the findings of the validator and the proposal from the domain.
//
//   GET /api/relational/mappings                 the mapping sets (.orm.xmi) in the folder of the models
//   GET /api/relational/mapping?location=        the description of a mapping set (MappingInfo)
//   GET /api/relational/proposal?location=       the description of the mapping that derive() makes from
//                                                its domain package (read only; nothing is written)
//
// A location is a path relative to the folder (FLOW_RELATIONAL_DIR); it cannot leave the folder.
// The files are read again on each request (the mapping view shows a changed file at once).
import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Express, Request, Response } from 'express';
import type { EClass, EObject, EPackage } from '@emfts/core';
import { derive, describeMapping, loadMappingFile } from '@ddsr-flow/engine-relational';

export interface RelationalRouteOptions {
  /** The folder of the models of the bundle relational. */
  dir: () => string;
}

/** The file of a location inside the folder, or undefined. */
function fileOf(dir: string, location: unknown): string | undefined {
  if (typeof location !== 'string' || !location || isAbsolute(location) || !location.endsWith('.orm.xmi')) return undefined;
  const file = resolve(dir, location);
  const rel = relative(resolve(dir), file);
  return rel.startsWith('..') || isAbsolute(rel) ? undefined : file;
}

/** The .orm.xmi files of the folder and its direct subfolders (relative paths). */
function mappingFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.orm.xmi')) out.push(e.name);
    else if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') {
      for (const f of readdirSync(join(dir, e.name))) if (f.endsWith('.orm.xmi')) out.push(`${e.name}/${f}`);
    }
  }
  return out.sort();
}

/** The domain package of a mapping set: the package of its first mapped class. */
function domainOf(mapping: EObject): EPackage | undefined {
  for (const kind of ['entity', 'embeddable', 'mappedSuperclass']) {
    const f = mapping.eClass().getEStructuralFeature(kind);
    const items = f ? ((mapping.eGet(f) as { toArray(): EObject[] }).toArray()) : [];
    for (const t of items) {
      const c = t.eGet(t.eClass().getEStructuralFeature('ecoreClass')!) as EClass | null;
      if (c?.getEPackage()) return c.getEPackage()!;
    }
  }
  return undefined;
}

export function relationalRoutes(app: Express, o: RelationalRouteOptions): void {
  const load = (req: Request, res: Response): { file: string; location: string } | undefined => {
    const file = fileOf(o.dir(), req.query.location);
    if (!file) { res.status(400).json({ error: 'location: a path of an .orm.xmi file in the folder of the mappings' }); return undefined; }
    if (!existsSync(file)) { res.status(404).json({ error: `no mapping set ${String(req.query.location)}` }); return undefined; }
    return { file, location: String(req.query.location) };
  };
  app.get('/api/relational/mappings', (_req, res) => {
    res.json({ files: mappingFiles(o.dir()) });
  });
  app.get('/api/relational/mapping', (req, res) => {
    const at = load(req, res);
    if (!at) return;
    try {
      res.json(describeMapping(loadMappingFile(at.file).mapping, at.location));
    } catch (err) {
      res.status(422).json({ error: `${at.location}: ${(err as Error).message}` });
    }
  });
  app.get('/api/relational/proposal', (req, res) => {
    const at = load(req, res);
    if (!at) return;
    try {
      const pkg = domainOf(loadMappingFile(at.file).mapping);
      if (!pkg) { res.status(422).json({ error: `${at.location}: the mapping has no domain class` }); return; }
      const d = derive(pkg);
      res.json(describeMapping(d.mapping, at.location, d.notes));
    } catch (err) {
      res.status(422).json({ error: `${at.location}: ${(err as Error).message}` });
    }
  });
}
