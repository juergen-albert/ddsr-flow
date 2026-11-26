// The bundle forms in the engine: a form start (the hub checks a submission against the class,
// per field; a valid one starts a token), the form result (the value goes back to the waiting
// submitter; a failure of the token; no result in time), the page (keep last, last per instance,
// last N; live listeners; the token goes on) and the validation.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Engine, registryWith, validate, type EngineEvent } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model, until } from '../../engine/test/fake.js';
import { registerEcore } from '../../messaging/src/payload-models.js';
import { FORMS_HUB, FormsHub, HubError, formsBundle, type PageSnapshot } from '../src/index.js';
import { cellOf, columnsOf, labelOf, viewKind } from '../src/view.js';

const registry = registryWith(...ENGINE_BUNDLES, formsBundle);
const JS = 'http://ecma-international.org/ecma-262';
const CLASS = 'urn:test:bestellung#//Bestellung';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"
    name="bestellung" nsURI="urn:test:bestellung" nsPrefix="best">
  <eClassifiers xsi:type="ecore:EEnum" name="Prio"><eLiterals name="NIEDRIG"/><eLiterals name="HOCH" value="1"/></eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Bestellung">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="artikel" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="menge" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="eilig" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="prio" eType="#//Prio"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="notizen" upperBound="2" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Abstrakt" abstract="true"/>
</ecore:EPackage>`;

beforeAll(() => { registerEcore(ECORE, 'urn:test:bestellung.ecore'); });

const NS = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:forms="http://eclipse.org/fennec/flow/forms/1.0" xmlns:ops="http://eclipse.org/fennec/flow/operators/1.0"';
const flow = (id: string, from: string, to: string) => `<flowElements xsi:type="flow:SequenceFlow" id="${id}" sourceRef="${from}" targetRef="${to}"/>`;

/** A form start "bestellen" (class Bestellung; fields), the body, and the wires. */
const doc = (o: { form?: string; fields?: string[]; body?: string; timeout?: string; prefill?: string } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<flow:Definitions ${NS} id="d" name="shop">
  <rootElements xsi:type="flow:Process" id="p" name="shop">
    <flowElements xsi:type="flow:StartEvent" id="bestellen" name="Bestellen">
      <eventDefinitions xsi:type="forms:FormEventDefinition" id="def"${o.timeout ? ` resultTimeout="${o.timeout}"` : ''}>
        ${o.form ?? `<form id="form" title="Neue Bestellung" submitLabel="Bestellen">
          <classifier href="${CLASS}"/>${(o.fields ?? []).map((f) => `<fields>${f}</fields>`).join('')}${o.prefill ? `<prefill language="${JS}" body="${o.prefill}"/>` : ''}
        </form>`}
      </eventDefinitions>
    </flowElements>
    ${o.body ?? ''}
  </rootElements>
</flow:Definitions>`;

const PAGE = (keep = 'LAST', extra = '') => `<flowElements xsi:type="forms:PageTask" id="liste" name="Bestellungen" title="Alle Bestellungen" keep="${keep}"${extra}/>`;
const RESULT = '<flowElements xsi:type="flow:EndEvent" id="ok" name="Danke"><eventDefinitions xsi:type="forms:FormResultEventDefinition" id="r" title="Ihre Bestellung"><fields>artikel</fields></eventDefinitions></flowElements>';
const SCRIPT = (id: string, body: string) => `<flowElements xsi:type="flow:ScriptTask" id="${id}" scriptFormat="${JS}" script="${body}"/>`;

let engines: Engine[] = [];
afterEach(async () => { for (const e of engines) await e.close(); engines = []; });

async function deploy(xmi: string) {
  const hub = new FormsHub();
  const events: EngineEvent[] = [];
  const engine = new Engine({ registry, onEvent: (e) => { events.push(e); hub.engineEvent(e); }, services: (id) => (id === FORMS_HUB ? hub : undefined) });
  engines.push(engine);
  await engine.deploy(model(xmi), 'shop');
  return { hub, events, engine };
}

const errors = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'error').map((p) => p.message);
const warnings = (xmi: string) => validate(model(xmi), { registry }).filter((p) => p.severity === 'warning').map((p) => p.message);

describe('form start', () => {
  it('registers the form in the hub: title, class, the shown fields, no result element: no wait', async () => {
    const { hub } = await deploy(doc({ body: `${PAGE()}${flow('f1', 'bestellen', 'liste')}` }));
    expect(hub.starts()).toEqual([expect.objectContaining({
      deployment: 'shop', element: 'bestellen', title: 'Neue Bestellung', submitLabel: 'Bestellen', classKey: CLASS,
      fields: ['artikel', 'menge', 'eilig', 'prio'], packages: ['urn:test:bestellung'], replies: false, resultTimeoutMs: 10_000,
    })]);
    const d = await hub.describe('shop', 'bestellen');
    expect(d.value).toBeUndefined();
    await expect(hub.describe('shop', 'nix')).rejects.toBeInstanceOf(HubError);
  });

  it('a valid submission starts a token with the object (eClass set); the page keeps it; the token goes on', async () => {
    const { hub, events } = await deploy(doc({ body: `${PAGE()}${SCRIPT('s', 'payload.menge * 2')}${flow('f1', 'bestellen', 'liste')}${flow('f2', 'liste', 's')}` }));
    const r = await hub.submit('shop', 'bestellen', { artikel: 'Schraube', menge: 3, prio: 'HOCH' });
    expect(r).toMatchObject({ status: 'received', waited: false });
    const value = { eClass: CLASS, artikel: 'Schraube', menge: 3, prio: 'HOCH' };
    expect(events.find((e) => e.type === 'triggered')).toMatchObject({ element: 'bestellen', message: 'form', value });
    await until('page value', () => hub.page('shop', 'liste').entries.length === 1);
    expect(hub.page('shop', 'liste')).toMatchObject({ title: 'Alle Bestellungen', keep: 'LAST', entries: [{ value }] });
    await until('script', () => events.some((e) => e.type === 'token-ended' && e.element === 's'));
  });

  it('an invalid submission: one error per field, no token', async () => {
    const { hub, events } = await deploy(doc({ fields: ['artikel', 'menge'], body: PAGE() + flow('f1', 'bestellen', 'liste') }));
    const r = await hub.submit('shop', 'bestellen', { menge: 'viele' });
    expect(r).toEqual({ status: 'invalid', errors: [
      { feature: 'menge', message: 'menge: "viele" is not a whole number' },
      { feature: 'artikel', message: 'artikel is required by Bestellung' },
    ] });
    // a feature that is not in the form (eilig) is not taken from the client
    expect(await hub.submit('shop', 'bestellen', { artikel: 'x', eilig: true })).toEqual({ status: 'invalid', errors: [{ feature: 'eilig', message: 'eilig is not a field of this form' }] });
    expect(await hub.submit('shop', 'bestellen', { eClass: 'urn:x#//Y', artikel: 'x' })).toMatchObject({ status: 'invalid' });
    expect(await hub.submit('shop', 'bestellen', [1])).toMatchObject({ status: 'invalid' });
    expect(events.some((e) => e.type === 'triggered')).toBe(false);
  });

  it('the prefill gives the start value of the shown fields and the value of the hidden ones', async () => {
    const { hub, events } = await deploy(doc({ fields: ['menge'], prefill: "({ artikel: 'Mutter', menge: 5 })", body: PAGE() + flow('f1', 'bestellen', 'liste') }));
    expect((await hub.describe('shop', 'bestellen')).value).toEqual({ menge: 5 });
    expect(await hub.submit('shop', 'bestellen', { menge: 7 })).toMatchObject({ status: 'received' });
    expect(events.find((e) => e.type === 'triggered')?.value).toEqual({ eClass: CLASS, artikel: 'Mutter', menge: 7 });
  });

  it('the form start leaves the hub at undeploy', async () => {
    const { hub, engine } = await deploy(doc({ body: PAGE() + flow('f1', 'bestellen', 'liste') }));
    await engine.undeploy('shop');
    expect(hub.starts()).toEqual([]);
    expect(hub.pages()).toEqual([]);
    await expect(hub.submit('shop', 'bestellen', { artikel: 'x' })).rejects.toThrow('no form start bestellen');
  });
});

describe('form result', () => {
  it('the value of the token goes back to the submitter, with the title and the fields of the result', async () => {
    const { hub } = await deploy(doc({ body: `${SCRIPT('s', "({ ...payload, artikel: payload.artikel + '!' })")}${RESULT}${flow('f1', 'bestellen', 's')}${flow('f2', 's', 'ok')}` }));
    expect(hub.starts()[0].replies).toBe(true);
    const r = await hub.submit('shop', 'bestellen', { artikel: 'Schraube' });
    expect(r).toMatchObject({ status: 'result', title: 'Ihre Bestellung', fields: ['artikel'], element: 'ok', value: { eClass: CLASS, artikel: 'Schraube!' } });
    expect(hub.waiting).toBe(0);
  });

  it('a failure of the token ends the wait with the error', async () => {
    const { hub } = await deploy(doc({ body: `${SCRIPT('s', "(() => { throw new Error('kein Lager') })()")}${RESULT}${flow('f1', 'bestellen', 's')}${flow('f2', 's', 'ok')}` }));
    const r = await hub.submit('shop', 'bestellen', { artikel: 'Schraube' });
    expect(r).toMatchObject({ status: 'error', token: 'shop/bestellen#form1' });
    expect((r as { message: string }).message).toContain('kein Lager');
  });

  it('no result in time: received (waited)', async () => {
    const { hub } = await deploy(doc({ timeout: 'PT0.05S', body: `<flowElements xsi:type="flow:IntermediateCatchEvent" id="w"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="t" timeDuration="PT5S"/></flowElements>${RESULT}${flow('f1', 'bestellen', 'w')}${flow('f2', 'w', 'ok')}` }));
    const r = await hub.submit('shop', 'bestellen', { artikel: 'Schraube' });
    expect(r).toEqual({ status: 'received', token: 'shop/bestellen#form1', waited: true });
    expect(hub.waiting).toBe(0);
  });

  it('a token without a waiting submitter passes the result without effect', async () => {
    const xmi = doc({ body: `<flowElements xsi:type="flow:StartEvent" id="once"/>${RESULT}${flow('f1', 'once', 'ok')}${flow('f2', 'bestellen', 'ok')}` });
    const { events } = await deploy(xmi);
    await until('end', () => events.some((e) => e.type === 'token-ended' && e.element === 'ok'));
    expect(events.some((e) => e.type === 'unhandled')).toBe(false);
  });
});

describe('page', () => {
  async function pageWith(keep: string, extra = '') {
    const xmi = doc({ body: `${PAGE(keep, extra)}${flow('f1', 'bestellen', 'liste')}` });
    const { hub } = await deploy(xmi);
    const seen: PageSnapshot[] = [];
    hub.watch('shop', 'liste', (s) => { if (s) seen.push(s); });
    return { hub, seen };
  }

  it('LAST keeps the last value; the listeners get each change', async () => {
    const { hub, seen } = await pageWith('LAST');
    for (const a of ['a', 'b']) await hub.submit('shop', 'bestellen', { artikel: a });
    await until('two', () => seen.length === 2);
    expect(hub.page('shop', 'liste').entries.map((e) => (e.value as { artikel: string }).artikel)).toEqual(['b']);
  });

  it('LAST_N keeps the last size values, newest first', async () => {
    const { hub, seen } = await pageWith('LAST_N', ' size="2"');
    for (const a of ['a', 'b', 'c']) await hub.submit('shop', 'bestellen', { artikel: a });
    await until('three', () => seen.length === 3);
    expect(hub.page('shop', 'liste').entries.map((e) => (e.value as { artikel: string }).artikel)).toEqual(['c', 'b']);
  });

  it('LAST_PER_INSTANCE keeps one value per instance (the hub alone)', () => {
    const hub = new FormsHub();
    const h = hub.registerPage({ deployment: 'd', element: 'p', title: 'P', fields: [], keep: 'LAST_PER_INSTANCE', size: 20, packages: [] });
    h.push({ at: 1, instanceId: 'a', value: 1 });
    h.push({ at: 2, instanceId: 'b', value: 2 });
    h.push({ at: 3, instanceId: 'a', value: 3 });
    h.push({ at: 4, value: 4 });
    expect(hub.page('d', 'p').entries).toEqual([{ at: 4, value: 4 }, { at: 3, instanceId: 'a', value: 3 }, { at: 2, instanceId: 'b', value: 2 }]);
    h.close();
    expect(() => hub.page('d', 'p')).toThrow(HubError);
  });
});

describe('validation', () => {
  it('a valid form start, page and result have no errors', () => {
    expect(errors(doc({ fields: ['artikel', 'prio'], body: `${PAGE()}${RESULT}${flow('f1', 'bestellen', 'liste')}${flow('f2', 'liste', 'ok')}` }))).toEqual([]);
  });

  it('class missing, abstract, unknown or not settable fields, required not shown, bad timeout', () => {
    expect(errors(doc({ form: '<form id="f"/>' }))).toContain('Form: choose a class (the type of the object that the form fills)');
    expect(errors(doc({ form: '<form id="f"><classifier href="urn:test:bestellung#//Abstrakt"/></form>' }))).toContain('Form: Abstrakt is abstract (choose a concrete class)');
    const e = errors(doc({ fields: ['menge', 'preis', 'notizen'], timeout: 'PT2M' }));
    expect(e).toContain('Form: Bestellung has no feature preis');
    expect(e).toContain('Form: notizen of Bestellung is not a single-valued attribute that a person can set (step 1 of the forms)');
    expect(e).toContain('Form: the feature artikel of Bestellung is required, but it is not in the form and there is no prefill');
    expect(e).toContain('Form: result timeout "PT2M" is not an ISO 8601 duration from PT0.001S to PT60S');
    expect(warnings(doc({ form: '<form id="f"><classifier href="urn:nix#//X"/></form>' }))).toContain('Form: the package of urn:nix#//X is not loaded here: the fields are not checked');
  });

  it('page: keep and size; a result without a form start: a warning', () => {
    expect(errors(doc({ body: PAGE('LAST_N', ' size="0"') }))).toContain('Page: size 0 is not a whole number from 1 to 1000');
    const noStart = `<?xml version="1.0" encoding="UTF-8"?><flow:Definitions ${NS} id="d"><rootElements xsi:type="flow:Process" id="p"><flowElements xsi:type="flow:StartEvent" id="s"/>${RESULT}${flow('f', 's', 'ok')}</rootElements></flow:Definitions>`;
    expect(warnings(noStart)).toContain('Form result: the flow has no form start; the result goes to nobody');
  });

  it('without the hub a form start does not deploy', async () => {
    const engine = new Engine({ registry });
    engines.push(engine);
    await expect(engine.deploy(model(doc({ body: PAGE() + flow('f1', 'bestellen', 'liste') })), 'shop')).rejects.toThrow('no forms hub');
  });
});

describe('view helpers', () => {
  it('kinds, columns and cells', () => {
    expect([viewKind(null), viewKind(3), viewKind({ a: 1 }), viewKind([1])]).toEqual(['empty', 'text', 'object', 'list']);
    expect(columnsOf([{ eClass: 'x', b: 1 }, { a: 2 }])).toEqual(['b', 'a']);
    expect(columnsOf([{ b: 1, a: 2 }], [], ['a', 'b', 'c'])).toEqual(['a', 'b']);
    expect(columnsOf([{ b: 1 }], ['x'])).toEqual(['x']);
    expect(columnsOf([1, 2])).toEqual(['value']);
    expect([cellOf({ a: 1 }, 'a'), cellOf(5, 'value')]).toEqual([1, 5]);
    expect([labelOf('liefertermin'), labelOf('roomName')]).toEqual(['Liefertermin', 'Room name']);
  });
});
