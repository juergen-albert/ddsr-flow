// The rules of connect() and the types of the ports (docs/engine-spi.md §6, "Drähte"): the core has
// the generic BPMN rules; the special cases of boxes and sources (instances), DDSR instances (ddsr),
// filters (operators), casts and serializers (codecs) and Node-RED nodes (red) come from the editor
// parts of the bundles (EditorBundle.wires). The golden file was written with the rules in the core
// (before the move, commit 8b19e86): every pair of nodes with every port gives the same result and
// the same German message.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, SequenceFlow } from '@ddsr-flow/model';
import './bundles-setup';
import { editorBundles, useEditorBundles } from '../src/editor-bundles';
import { FlowDocument, flowsOf, nodesOf } from '../src/document.js';
import { connect, remove, type Ports } from '../src/ops.js';
import { instanceRows, portKey, targetOf } from '../src/instance.js';
import { inputType, outputType, text } from '../src/types.js';

const all = [...editorBundles.value];
afterEach(() => useEditorBundles(all));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const xmi = read('./fixtures/connect-rules.xmi');
const catalog = read('../../catalog/test/fixtures/local-catalog.xmi');

function open(): { doc: FlowDocument; p: FlowElementsContainer } {
  const doc = FlowDocument.parse(xmi);
  doc.useCatalog(catalog);
  return { doc, p: doc.processes()[0] as unknown as FlowElementsContainer };
}

const ids = (c: FlowElementsContainer) => new Set(flowsOf(c).map((f) => f.id).concat(nodesOf(c).map((n) => n.id ?? '')));
const describePorts = (ports: Ports) => [
  ports.sourceElement ? `out=${portKey(ports.sourceElement, ports.sourceFeature)}` : '',
  ports.targetElement ? `in=${portKey(ports.targetElement)}` : '',
  ports.exception ? 'exception' : '', ports.sourcePort ? `port=${ports.sourcePort}` : '',
].filter(Boolean).join(' ');

/** Every pair (from, to) of the fixture with the ports at their ends: the result of connect, then undone. */
function results(): string[] {
  const { doc, p } = open();
  const nodes = nodesOf(p).concat(nodesOf(nodesOf(p).find((n) => n.id === 'rule') as unknown as FlowElementsContainer));
  const outs = (n: FlowNode): Ports[] => [{}, { exception: true }, { sourcePort: '1' },
    ...instanceRows(n).filter((r) => !r.parameter).map((r) => ({ sourceElement: r.op, ...(r.feature ? { sourceFeature: r.feature } : {}) }))];
  const ins = (n: FlowNode): Ports[] => [{}, ...instanceRows(n).filter((r) => r.input).map((r) => ({ targetElement: targetOf(r) }))];
  const out: string[] = [];
  for (const from of nodes) {
    for (const o of outs(from)) {
      for (const to of nodes) {
        for (const i of ins(to)) {
          const before = ids(p);
          const r = connect(doc, from, to, { ...o, ...i });
          let line = `${from.id} -> ${to.id} [${describePorts({ ...o, ...i })}]: `;
          if (typeof r === 'string') line += r;
          else {
            const f = r as SequenceFlow;
            line += `ok ${f.sourceRef.id}->${f.targetRef.id} ${describePorts({ sourceElement: f.sourceElement ?? undefined, sourceFeature: f.sourceFeature ?? undefined, targetElement: f.targetElement ?? undefined, sourcePort: f.sourcePort ?? undefined })}`;
            // undo: the new wire and a new exception output
            for (const c of [p, nodesOf(p).find((n) => n.id === 'rule') as unknown as FlowElementsContainer]) {
              for (const f2 of flowsOf(c)) if (!before.has(f2.id ?? '')) remove(f2 as unknown as EObject);
              for (const n of nodesOf(c)) if (!before.has(n.id ?? '') && c === p) remove(n as unknown as EObject);
            }
          }
          out.push(line);
        }
      }
    }
  }
  return out;
}

/** The type of every output and input of the fixture (text), as the canvas shows it. */
function types(): string[] {
  const { p } = open();
  const out: string[] = [];
  for (const n of nodesOf(p)) {
    out.push(`${n.id} out: ${text(outputType(n))}  in: ${text(inputType(n))}`);
    for (const r of instanceRows(n)) {
      out.push(`${n.id} ${r.key} out: ${text(outputType(n, r.op, r.feature))}${r.input ? `  in: ${text(inputType(n, targetOf(r)))}` : ''}`);
    }
  }
  return out;
}

describe('connect rules and port types (golden: the rules before the move into the bundles)', () => {
  it('every pair of nodes, every port: the same result and the same message', async () => {
    const lines = results();
    expect(lines.length).toBeGreaterThan(1000);
    await expect(lines.join('\n') + '\n').toMatchFileSnapshot('./fixtures/connect-rules.golden.txt');
  });

  it('the types of the outputs and inputs are the same', async () => {
    await expect(types().join('\n') + '\n').toMatchFileSnapshot('./fixtures/connect-types.golden.txt');
  });
});
