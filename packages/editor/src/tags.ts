// The DDSR tags in the editor: the tag tree of the broker, the tags of the listed contracts and
// implementations, and the tag filter of the Models view. The server reads the tag service of the
// broker (packages/server/src/tags.ts, GET/POST /api/tags/…); this module has no Vue and no fetch.
//
// Targets (emf.services docs/TAGS.md): kind "contract" with the contract name as key, kind
// "implementation" with "<provider name>/<contract name>" as key, one per contract it serves.
import type { CatalogModel, ImplementationInfo } from '@ddsr-flow/catalog';

export interface TagTarget { kind: string; key: string }
export type TagOrigin = 'SOURCE' | 'ADMIN' | 'RULE';
export interface EffectiveTag { path: string; origin: TagOrigin }
export interface TagNode {
  id: string; path: string; name?: string; description?: string; selfAssignable: boolean;
  formerPaths?: string[]; children: TagNode[];
}
export interface TagRequest { path: string; requestedBy?: string; requestedAt?: string; target: TagTarget }

/** One tag on a row of the view: its path, the origins (each one time) and the target keys that carry it. */
export interface TagChip { path: string; origins: TagOrigin[]; keys: string[] }

export const targetId = (t: TagTarget) => `${t.kind}|${t.key}`;

/** True when `path` is the tag `chosen` or a tag under it (a tag counts for its ancestors). */
export function isUnder(path: string, chosen: string): boolean {
  return path === chosen || path.startsWith(`${chosen}/`);
}

/** The tree as a list in document order, each tag with its depth (for a picker). */
export function flatTree(nodes: TagNode[], depth = 0): Array<{ node: TagNode; depth: number }> {
  return nodes.flatMap((node) => [{ node, depth }, ...flatTree(node.children, depth + 1)]);
}

/** The tag of a path in the tree, or undefined. */
export function findTag(nodes: TagNode[], path: string): TagNode | undefined {
  return flatTree(nodes).find((e) => e.node.path === path)?.node;
}

/** The targets of an implementation: one per contract it serves. None without a provider name. */
export function implementationTargets(impl: ImplementationInfo): TagTarget[] {
  return impl.provider ? impl.contracts.map((c) => ({ kind: 'implementation', key: `${impl.provider}/${c}` })) : [];
}

/** All targets of a catalog: each contract (once) and each implementation per contract. */
export function catalogTargets(model: CatalogModel | undefined): TagTarget[] {
  if (!model) return [];
  const seen = new Set<string>();
  const out: TagTarget[] = [];
  const add = (t: TagTarget) => { if (!seen.has(targetId(t))) { seen.add(targetId(t)); out.push(t); } };
  for (const c of model.contracts) add({ kind: 'contract', key: c.name });
  for (const i of model.implementations) for (const t of implementationTargets(i)) add(t);
  return out;
}

/** The tags of some targets as chips: per path, the origins and the keys, sorted by path. */
export function chipsOf(targets: TagTarget[], tagsOf: ReadonlyMap<string, EffectiveTag[]>): TagChip[] {
  const byPath = new Map<string, TagChip>();
  for (const t of targets) {
    for (const tag of tagsOf.get(targetId(t)) ?? []) {
      const chip = byPath.get(tag.path) ?? { path: tag.path, origins: [], keys: [] };
      if (!chip.origins.includes(tag.origin)) chip.origins.push(tag.origin);
      if (!chip.keys.includes(t.key)) chip.keys.push(t.key);
      byPath.set(tag.path, chip);
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** True when one of the targets carries the tag `chosen` or a tag under it. */
export function carries(targets: TagTarget[], tagsOf: ReadonlyMap<string, EffectiveTag[]>, chosen: string): boolean {
  return targets.some((t) => (tagsOf.get(targetId(t)) ?? []).some((tag) => isUnder(tag.path, chosen)));
}

/**
 * The tag filter of the Models view. Without a tag: everything. With a tag: the implementations
 * that carry it (or a tag under it), and the contracts that carry it themselves or that one of
 * these implementations serves.
 */
export function filterByTag(model: CatalogModel | undefined, tagsOf: ReadonlyMap<string, EffectiveTag[]>, chosen: string | undefined):
  { implementations: ImplementationInfo[]; contracts: Set<string> } {
  const implementations = model?.implementations ?? [];
  const contracts = model?.contracts ?? [];
  if (!chosen) return { implementations, contracts: new Set(contracts.map((c) => c.name)) };
  const impls = implementations.filter((i) => carries(implementationTargets(i), tagsOf, chosen));
  const names = new Set(impls.flatMap((i) => i.contracts));
  for (const c of contracts) if (carries([{ kind: 'contract', key: c.name }], tagsOf, chosen)) names.add(c.name);
  return { implementations: impls, contracts: names };
}

/** The tooltip of a chip: where the tag comes from (and which targets carry it, when there are more). */
export function chipTitle(chip: TagChip, node?: TagNode): string {
  const from: Record<TagOrigin, string> = { ADMIN: 'assigned by an administrator', SOURCE: 'asked for by the provider', RULE: 'from a rule' };
  const lines = [`${chip.path}${node?.name ? ` (${node.name})` : ''}`, ...chip.origins.map((o) => `${o}: ${from[o] ?? o}`)];
  if (chip.keys.length > 1) lines.push(`on ${chip.keys.join(', ')}`);
  return lines.join('\n');
}

/** The parent path and the id of a tag path (`a/b/c` -> `a/b`, `c`; a root has the parent ''). */
export function splitPath(path: string): { parent: string; id: string } {
  const i = path.lastIndexOf('/');
  return i < 0 ? { parent: '', id: path } : { parent: path.slice(0, i), id: path.slice(i + 1) };
}

/** A valid id of a tag: not empty, no '/'. */
export const validTagId = (id: string) => /^[^/\s][^/]*$/.test(id) && id.trim() === id;
