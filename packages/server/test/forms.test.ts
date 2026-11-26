// The forms over the server (bundle forms): the class comes from a local payload model
// (modelPaths), a form start → page → script → form result. The routes: the list, the form, a
// submission (invalid: 422 with the errors per field; valid: the result of the flow), the checks
// against CSRF (JSON only, same origin), the models the page may load, the page and its live
// stream (SSE).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';
import { isLoopback } from '../src/forms.js';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"
    name="shop" nsURI="urn:test:shop" nsPrefix="shop">
  <eClassifiers xsi:type="ecore:EClass" name="Bestellung">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="artikel" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="menge" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
  </eClassifiers>
</ecore:EPackage>`;

const JS = 'http://ecma-international.org/ecma-262';
const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:forms="http://eclipse.org/fennec/flow/forms/1.0" id="shop" name="shop">
  <rootElements xsi:type="flow:Process" id="p">
    <flowElements xsi:type="flow:StartEvent" id="bestellen" name="Bestellen">
      <eventDefinitions xsi:type="forms:FormEventDefinition" id="def">
        <form id="form" title="Neue Bestellung"><classifier href="urn:test:shop#//Bestellung"/></form>
      </eventDefinitions>
    </flowElements>
    <flowElements xsi:type="forms:PageTask" id="liste" name="Bestellungen" keep="LAST_N" size="5"/>
    <flowElements xsi:type="flow:ScriptTask" id="calc" scriptFormat="${JS}" script="({ ...payload, menge: (payload.menge ?? 1) * 2 })"/>
    <flowElements xsi:type="flow:EndEvent" id="ok" name="Danke"><eventDefinitions xsi:type="forms:FormResultEventDefinition" id="r"/></flowElements>
    <flowElements xsi:type="flow:SequenceFlow" id="f1" sourceRef="bestellen" targetRef="liste"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f2" sourceRef="liste" targetRef="calc"/>
    <flowElements xsi:type="flow:SequenceFlow" id="f3" sourceRef="calc" targetRef="ok"/>
  </rootElements>
</flow:Definitions>`;

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-forms-'));
const modelDir = join(dataDir, 'models');
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  api('/api/forms/start/shop/bestellen', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

beforeAll(async () => {
  mkdirSync(modelDir, { recursive: true });
  writeFileSync(join(modelDir, 'shop.ecore'), ECORE);
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, modelPaths: [modelDir] });
  base = `http://127.0.0.1:${(await server.start()).port}`;
  expect((await api('/api/flows/shop', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: MODEL })).status).toBe(200);
  const deploy = await api('/api/flows/shop/deploy', { method: 'POST' });
  expect(deploy.status, JSON.stringify(await deploy.clone().json())).toBe(200);
}, 30000);
afterAll(async () => { await server?.stop(); rmSync(dataDir, { recursive: true, force: true }); });

describe('forms over the server', () => {
  it('lists the form starts and describes a form', async () => {
    const list = await (await api('/api/forms')).json();
    expect(list).toEqual([expect.objectContaining({ deployment: 'shop', element: 'bestellen', title: 'Neue Bestellung', url: '/forms/start/shop/bestellen', replies: true })]);
    const form = await (await api('/api/forms/start/shop/bestellen')).json();
    expect(form).toMatchObject({ classKey: 'urn:test:shop#//Bestellung', fields: ['artikel', 'menge'], submitLabel: 'Submit', packages: ['urn:test:shop'] });
    expect((await api('/api/forms/start/shop/nix')).status).toBe(404);
  });

  it('checks the fields of a form against the class of the local payload model at save and deploy', async () => {
    const bad = MODEL.replace('<classifier href=', '<fields>preis</fields><classifier href=');
    const r = await (await api('/api/flows/bad', { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: bad })).json();
    expect(r.problems).toContainEqual(expect.objectContaining({ severity: 'error', element: 'bestellen', message: 'Form: Bestellung has no feature preis' }));
    expect((await api('/api/flows/bad/deploy', { method: 'POST' })).status).toBe(422);
    expect((await api('/api/flows/bad', { method: 'DELETE' })).status).toBe(200);
  });

  it('gives the Ecore only of the models of running forms', async () => {
    const r = await api('/api/forms/models?nsUri=urn:test:shop');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('name="Bestellung"');
    expect((await api('/api/forms/models?nsUri=urn:other')).status).toBe(404);
  });

  it('an invalid submission: 422 with one error per field', async () => {
    const r = await post({ menge: 'viele' });
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ status: 'invalid', errors: [
      { feature: 'menge', message: 'menge: "viele" is not a whole number' },
      { feature: 'artikel', message: 'artikel is required by Bestellung' },
    ] });
  });

  it('no CSRF: JSON only, and only from a page of this server', async () => {
    const text = await api('/api/forms/start/shop/bestellen', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"artikel":"x"}' });
    expect(text.status).toBe(415);
    expect((await post({ artikel: 'x' }, { origin: 'http://evil.example' })).status).toBe(403);
    const big = await post({ artikel: 'x'.repeat(70_000) });
    expect(big.status).toBe(413);
  });

  it('a valid submission: the flow runs and the page shows the result of the flow; the page keeps the value (live)', async () => {
    // the live stream of the page first
    const controller = new AbortController();
    const stream = await api('/api/pages/shop/liste/events', { signal: controller.signal });
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body!.getReader();
    let seen = '';
    const read = async (until: (s: string) => boolean) => {
      while (!until(seen)) {
        const { value, done } = await reader.read();
        if (done) break;
        seen += new TextDecoder().decode(value);
      }
    };
    await read((s) => s.includes('"entries":[]'));

    const r = await post({ artikel: 'Schraube', menge: 3 }, { origin: base });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'result', title: 'Danke', element: 'ok', value: { eClass: 'urn:test:shop#//Bestellung', artikel: 'Schraube', menge: 6 } });

    await read((s) => s.includes('"artikel":"Schraube"'));
    expect(seen).toContain('"menge":3');
    controller.abort();

    const page = await (await api('/api/pages/shop/liste')).json();
    expect(page).toMatchObject({ title: 'Bestellungen', keep: 'LAST_N', size: 5, entries: [{ value: { artikel: 'Schraube', menge: 3 } }] });
    expect(await (await api('/api/pages')).json()).toEqual([expect.objectContaining({ element: 'liste', url: '/pages/shop/liste' })]);
  });

  it('without the editor build the page itself is 404; loopback check', async () => {
    expect((await api('/forms/')).status).toBe(404);
    expect([isLoopback('127.0.0.1'), isLoopback('::1'), isLoopback('::ffff:127.0.0.1'), isLoopback('192.168.1.5'), isLoopback(undefined)]).toEqual([true, true, true, false, false]);
  });

  it('undeploy: the form and the page are gone', async () => {
    expect((await api('/api/flows/shop/deploy', { method: 'DELETE' })).status).toBe(200);
    expect(await (await api('/api/forms')).json()).toEqual([]);
    expect((await post({ artikel: 'x' })).status).toBe(404);
  });
});
