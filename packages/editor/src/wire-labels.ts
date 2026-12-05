// Labels on wires and nodes: after a gateway every wire shows its condition, the default wire
// "sonst"; a filter shows its condition in the node (Markus 2026-11-17).
import type { SequenceFlow } from '@ddsr-flow/model/core';

/** Labels on wires are cut at this length (with …). */
export const EDGE_LABEL = 24;

/** The default wire of its gateway. */
export function isDefault(f: SequenceFlow): boolean {
  const g = f.sourceRef as unknown as { default?: SequenceFlow } | undefined;
  return g?.default === f;
}

/** What a wire shows: its condition (cut), "sonst" on the default wire of a gateway, else nothing. */
export function conditionLabel(f: SequenceFlow): string | undefined {
  const body = f.conditionExpression?.body?.trim();
  if (body) return body.length > EDGE_LABEL ? `${body.slice(0, EDGE_LABEL - 1)}…` : body;
  return isDefault(f) ? 'else' : undefined;
}

/**
 * The name of a wire into a join (ParallelGateway with two or more incoming wires): the key of its
 * value in the output of the join (docs/wires-and-messaging.md §10); else undefined.
 */
export function joinInputName(f: SequenceFlow, flows: readonly SequenceFlow[]): string | undefined {
  const t = f.targetRef as unknown as { eClass?(): { getName(): string | null } } | undefined;
  if (t?.eClass?.().getName() !== 'ParallelGateway' || flows.filter((x) => x.targetRef === f.targetRef).length < 2) return undefined;
  const name = (f.name ?? '').trim();
  return name ? cutText(name, EDGE_LABEL) : undefined;
}

/** Text cut to n characters, with … when longer. */
export const cutText = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The condition of a filter (flow:FilterTask), as text ('' when there is none). */
export const filterCondition = (n: unknown): string => ((n as { condition?: { body?: string } } | undefined)?.condition?.body ?? '').trim();

/** A point of the wire curve from (sx, sy) to (tx, ty) (the cubic Bézier the canvas draws), at t in 0..1. */
export function wirePoint(sx: number, sy: number, tx: number, ty: number, t: number): { x: number; y: number } {
  const dx = Math.max(30, Math.abs(tx - sx) / 2);
  const u = 1 - t;
  const b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
  return { x: b0 * sx + b1 * (sx + dx) + b2 * (tx - dx) + b3 * tx, y: (b0 + b1) * sy + (b2 + b3) * ty };
}

/** A box on the canvas, by its centre. */
export interface LabelBox { x: number; y: number; w: number; h: number }

const overlaps = (a: LabelBox, b: LabelBox, gap: number) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * gap && Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * gap;

/**
 * Places the condition labels so that they do not cover the type pills or each other: each label
 * stays where it is if it is free, else it moves down or up in steps of its height (the nearest
 * free place first). Returns the y of each label, in the order given.
 */
export function placeLabels(pills: LabelBox[], labels: LabelBox[], gap = 3, tries = 8): number[] {
  const placed: LabelBox[] = [...pills];
  return labels.map((l) => {
    const step = l.h + gap;
    for (let i = 0; i <= 2 * tries; i++) {
      const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
      const at = { ...l, y: l.y + k * step };
      if (!placed.some((p) => overlaps(at, p, gap))) { placed.push(at); return at.y; }
    }
    placed.push(l);
    return l.y;
  });
}
