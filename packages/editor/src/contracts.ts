// The contract view as a class diagram: contracts (with their operations and exceptions), the
// data types their signatures use, and the implementations that offer them. Pattern taken over
// from gene packages/atlas-browser (AtlasGraphViewer: Ecore classes as Vue Flow nodes);
// ddsr-flow: contracts and implementations as nodes too, layout by ELK (as @emfts/uimodel-diagram).
import ELK from 'elkjs/lib/elk.bundled.js';
import type { CatalogModel, ContractInfo, OperationInfo, TypeInfo, TypeUse } from '@ddsr-flow/catalog';

export interface Row {
  text: string;
  /** Right-aligned note, e.g. the delivery of an operation. */
  note?: string;
  /** A data type this row names: clicking it shows the type. */
  ref?: string;
  /** An operation row: contract key and operation name (for selecting and highlighting). */
  operation?: string;
  title?: string;
}
export interface Section { label?: string; rows: Row[] }
export interface UmlData {
  kind: 'contract' | 'class' | 'enum' | 'implementation';
  stereotype: string;
  title: string;
  subtitle?: string;
  description?: string;
  sections: Section[];
  /** false: only the name of the type is known. */
  known?: boolean;
  abstract?: boolean;
}
export interface DiagramNode { id: string; data: UmlData; width: number; height: number }
export interface DiagramEdge { id: string; source: string; target: string; kind: 'implements' | 'uses' | 'extends' | 'refers'; label?: string }
export interface Diagram { nodes: DiagramNode[]; edges: DiagramEdge[] }

/** Identity of a contract in the model: several versions (or fingerprints) may share a name. */
export function contractKey(model: CatalogModel, c: ContractInfo): string {
  return `contract:${model.contracts.indexOf(c)}`;
}

/** The newest contract of that name (the catalog lists them in the order they were added). */
export function contractNamed(model: CatalogModel, name: string, version?: string): ContractInfo | undefined {
  return model.contracts.filter((c) => c.name === name && (!version || c.version === version)).at(-1);
}

export function typeText(t: TypeUse): string {
  return `${t.label ? `${t.label} (${t.name})` : t.name}${t.many ? '[*]' : ''}`;
}

export function signature(op: OperationInfo): string {
  const params = op.parameters.map((p) => `${p.name}${p.type.optional ? '?' : ''}: ${typeText(p.type)}`).join(', ');
  return `${op.name}(${params})${op.returns ? `: ${typeText(op.returns.type)}` : ''}`;
}

const CHAR = 6.6;
const LINE = 17;
const HEAD = 40;
const SECTION = 8;

function size(d: UmlData): { width: number; height: number } {
  const lines = [d.title, d.subtitle ?? '', ...d.sections.flatMap((s) => s.rows.map((r) => `${r.text}${r.note ? `   ${r.note}` : ''}`))];
  const width = Math.min(520, Math.max(170, ...lines.map((l) => l.length * CHAR + 28)));
  const rows = d.sections.reduce((n, s) => n + s.rows.length + (s.label ? 1 : 0), 0);
  return { width: Math.round(width), height: HEAD + rows * LINE + d.sections.length * SECTION + 6 };
}

function contractNode(model: CatalogModel, c: ContractInfo): DiagramNode {
  const key = contractKey(model, c);
  const sections: Section[] = [{
    rows: c.operations.map((op) => ({
      text: signature(op),
      note: op.delivery !== 'VALUE' ? op.delivery : undefined,
      ref: [op.returns?.type.ref, ...op.parameters.map((p) => p.type.ref)].find(Boolean),
      operation: `${key}|${op.name}`,
      title: [op.description, op.exceptions.length ? `wirft: ${op.exceptions.join(', ')}` : ''].filter(Boolean).join('\n'),
    })),
  }];
  if (c.exceptions.length) {
    sections.push({
      label: 'Exceptions',
      rows: c.exceptions.map((e) => ({ text: e.name, note: e.code !== undefined ? `code ${e.code}` : undefined, title: e.description })),
    });
  }
  const twins = model.contracts.filter((o) => o.name === c.name);
  const data: UmlData = {
    kind: 'contract', stereotype: 'contract', title: c.name,
    subtitle: [c.version && `v${c.version}`, twins.length > 1 ? `Fassung ${twins.indexOf(c) + 1}/${twins.length}` : '', c.status && c.status !== 'ACTIVE' ? c.status : '']
      .filter(Boolean).join(' · ') || undefined,
    description: c.description, sections,
  };
  return { id: key, data, ...size(data) };
}

function typeNode(t: TypeInfo): DiagramNode {
  const sections: Section[] = [];
  if (t.kind === 'enum') {
    if (t.literals.length) sections.push({ rows: t.literals.map((l) => ({ text: l })) });
  } else {
    if (t.attributes.length) sections.push({ rows: t.attributes.map((a) => ({ text: `${a.name}: ${a.type}${a.many ? '[*]' : ''}` })) });
    if (t.operations?.length) {
      sections.push({ rows: t.operations.map((op) => ({ text: signature(op), ref: [op.returns?.type.ref, ...op.parameters.map((p) => p.type.ref)].find(Boolean), title: op.description })) });
    }
    if (t.references.length) {
      sections.push({
        rows: t.references.map((r) => ({ text: `${r.containment ? '◆' : '→'} ${r.name}: ${r.type}${r.many ? '[*]' : ''}`, ref: r.ref })),
      });
    }
  }
  const data: UmlData = {
    kind: t.kind === 'enum' ? 'enum' : 'class',
    stereotype: !t.known ? 'extern' : t.kind === 'enum' ? 'enum' : t.abstract ? 'abstract' : 'class',
    title: t.name, subtitle: t.nsURI.replace(/^https?:\/\//, ''), description: t.description,
    sections, known: t.known, abstract: t.abstract,
  };
  return { id: t.key, data, ...size(data) };
}

export interface Focus {
  /** Contract keys to show. */
  contracts: Set<string>;
  /** Further data types to show (opened by clicking). */
  types: Set<string>;
  /** Show the data types the shown contracts use. */
  usedTypes: boolean;
  implementations: boolean;
  /** Room on contract nodes for the port checkboxes of a box (px). */
  extraWidth?: number;
}

/** Nodes and edges (without positions) of the focused part of the catalog. */
export function buildDiagram(model: CatalogModel, focus: Focus): Diagram {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const shown = model.contracts.filter((c) => focus.contracts.has(contractKey(model, c)));
  for (const c of shown) {
    const n = contractNode(model, c);
    nodes.push(focus.extraWidth ? { ...n, width: n.width + focus.extraWidth } : n);
  }

  const typeKeys = new Set(focus.types);
  if (focus.usedTypes) {
    for (const c of shown) {
      for (const op of c.operations) for (const t of [op.returns?.type, ...op.parameters.map((p) => p.type)]) if (t?.ref) typeKeys.add(t.ref);
    }
  }
  for (const k of typeKeys) if (model.types[k]) nodes.push(typeNode(model.types[k]));

  for (const c of shown) {
    const from = contractKey(model, c);
    const used = new Map<string, string[]>();
    for (const op of c.operations) {
      for (const t of [op.returns?.type, ...op.parameters.map((p) => p.type)]) {
        if (t?.ref && typeKeys.has(t.ref)) used.set(t.ref, [...(used.get(t.ref) ?? []), op.name]);
      }
    }
    for (const [ref, ops] of used) edges.push({ id: `${from}->${ref}`, source: from, target: ref, kind: 'uses', label: [...new Set(ops)].join(', ') });
  }
  for (const k of typeKeys) {
    const t = model.types[k];
    if (!t) continue;
    for (const s of t.supertypes) if (typeKeys.has(s)) edges.push({ id: `${k}=>${s}`, source: k, target: s, kind: 'extends' });
    for (const r of t.references) {
      if (r.ref && typeKeys.has(r.ref)) edges.push({ id: `${k}.${r.name}`, source: k, target: r.ref, kind: 'refers', label: `${r.name}${r.many ? ' *' : ''}` });
    }
  }

  if (focus.implementations) {
    for (const impl of model.implementations) {
      const targets = shown.filter((c) => impl.contracts.includes(c.name) && contractNamed(model, c.name) === c);
      if (!targets.length) continue;
      const id = `impl:${impl.implementationId}`;
      const rows = targets.flatMap((c) => c.operations.map((op) => {
        const via = impl.offers[op.name] ?? [];
        return { text: op.name, note: via.length ? via.join(' + ') : 'nicht angeboten' };
      }));
      const data: UmlData = {
        kind: 'implementation', stereotype: 'implementation', title: impl.implementationId,
        subtitle: [impl.provider, impl.name].filter(Boolean).join(' · ') || undefined, sections: [{ rows }],
      };
      nodes.push({ id, data, ...size(data) });
      for (const c of targets) edges.push({ id: `${id}->${contractKey(model, c)}`, source: id, target: contractKey(model, c), kind: 'implements' });
    }
  }
  return { nodes, edges };
}

const elk = new ELK();

/** Positions by ELK (layered, left to right: implementations, contracts, data types). */
export async function layout(d: Diagram): Promise<Map<string, { x: number; y: number }>> {
  const ids = new Set(d.nodes.map((n) => n.id));
  const graph = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '70',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '50',
    },
    children: d.nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: d.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  return new Map((graph.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]));
}
