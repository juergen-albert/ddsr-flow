// Labels on wires and nodes: after a gateway every wire shows its condition, the default wire
// "sonst"; a filter shows its condition in the node (Markus 2026-11-17).
import type { SequenceFlow } from '@ddsr-flow/model';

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
  return isDefault(f) ? 'sonst' : undefined;
}

/** Text cut to n characters, with … when longer. */
export const cutText = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The condition of a filter (flow:FilterTask), as text ('' when there is none). */
export const filterCondition = (n: unknown): string => ((n as { condition?: { body?: string } } | undefined)?.condition?.body ?? '').trim();
