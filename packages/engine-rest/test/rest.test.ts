// The bundle rest in the engine (without HTTP: the hub as the server calls it): a route starts a
// token with the checked body or the parameters, the answer goes back once; access (token, PUBLIC,
// no token configured), input checks (unknown fields, types, required, $ keys, parameters), the
// timeout, a failure of the flow, an end without an answer, a clash of two deployments, the
// validation, and the OpenAPI document.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import '@ddsr-flow/model/rest';
import { Engine, registryWith, validate } from '@ddsr-flow/engine';
import { ENGINE_BUNDLES } from '../../engine/test/bundles.js';
import { model } from '../../engine/test/fake.js';
import { registerEcore } from '../../messaging/src/payload-models.js';
import { REST_HUB, RestHub, restBundle, type RestRequest } from '../src/index.js';

const registry = registryWith(...ENGINE_BUNDLES, restBundle);
const JS = 'http://ecma-international.org/ecma-262';
const NS = 'urn:test:rest';

const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"
    name="rt" nsURI="${NS}" nsPrefix="rt">
  <eClassifiers xsi:type="ecore:EClass" name="Auftrag">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="artikel" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="menge" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="zeilen" upperBound="-1" eType="#//Zeile" containment="true"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Zeile">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="text" lowerBound="1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
  </eClassifiers>
</ecore:EPackage>`;

beforeAll(() => { registerEcore(ECORE, `${NS}.ecore`); });

const HEAD = 'xmlns:xmi="http://www.omg.org/XMI" xmi:version="2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:flow="http://eclipse.org/fennec/flow/1.0" xmlns:frest="http://eclipse.org/fennec/flow/rest/1.0" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"';
const wire = (id: string, from: string, to: string, cond?: string) =>
  `<flowElements xsi:type="flow:SequenceFlow" id="${id}" sourceRef="${from}" targetRef="${to}">${cond ? `<conditionExpression language="${JS}" body="${cond}"/>` : ''}</flowElements>`;
const doc = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><flow:Definitions ${HEAD} id="d" name="rt"><rootElements xsi:type="flow:Process" id="p" name="p">${body}</rootElements></flow:Definitions>`;

/** POST /auftraege (body Auftrag) → script → 201; GET /auftraege/{nr}?voll= → gateway: nr 0 → 404, nr 9 → script fails, nr 8 → ends without answer, nr 7 → waits, else 200. */
const FLOW = (access = '', path = '/auftraege') => doc(`
  <flowElements xsi:type="flow:StartEvent" id="anlegen" name="Anlegen">
    <eventDefinitions xsi:type="frest:RestRequestEventDefinition" id="r1" method="POST" path="${path}"${access}><inputClass xsi:type="ecore:EClass" href="${NS}#//Auftrag"/></eventDefinitions>
  </flowElements>
  <flowElements xsi:type="flow:ScriptTask" id="bestaetigen" scriptFormat="${JS}" script="({ eClass: payload.eClass, artikel: payload.artikel.toUpperCase(), menge: (payload.menge ?? 1) * 2 })"/>
  <flowElements xsi:type="flow:EndEvent" id="angelegt"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="a1" status="201"><outputClass xsi:type="ecore:EClass" href="${NS}#//Auftrag"/></eventDefinitions></flowElements>
  ${wire('f1', 'anlegen', 'bestaetigen')}${wire('f2', 'bestaetigen', 'angelegt')}
  <flowElements xsi:type="flow:StartEvent" id="lesen">
    <eventDefinitions xsi:type="frest:RestRequestEventDefinition" id="r2" method="GET" path="${path}/{nr}" timeout="PT0.2S"${access}>
      <parameters name="nr" type="INTEGER"/><parameters name="voll" in="QUERY" type="BOOLEAN"/><parameters name="seit" in="QUERY" type="DATE"/>
    </eventDefinitions>
  </flowElements>
  <flowElements xsi:type="flow:ExclusiveGateway" id="welche" default="f-ok"/>
  <flowElements xsi:type="flow:EndEvent" id="fehlt"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="a2" status="404" message="no such order"/></flowElements>
  <flowElements xsi:type="flow:ScriptTask" id="kaputt" scriptFormat="${JS}" script="payload.x.y.z"/>
  <flowElements xsi:type="flow:EndEvent" id="still"/>
  <flowElements xsi:type="flow:IntermediateCatchEvent" id="warten"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="t" timeDuration="PT2S"/></flowElements>
  <flowElements xsi:type="flow:EndEvent" id="gelesen"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="a3"/></flowElements>
  ${wire('g1', 'lesen', 'welche')}${wire('f-404', 'welche', 'fehlt', 'payload.nr === 0')}${wire('f-err', 'welche', 'kaputt', 'payload.nr === 9')}
  ${wire('f-end', 'welche', 'still', 'payload.nr === 8')}${wire('f-wait', 'welche', 'warten', 'payload.nr === 7')}${wire('f-ok', 'welche', 'gelesen')}${wire('g2', 'kaputt', 'gelesen')}${wire('g3', 'warten', 'gelesen')}
`);

let engines: Engine[] = [];
afterEach(async () => { for (const e of engines) await e.close(); engines = []; });

const TOKEN = 'geheim-123';
async function deploy(xmi: string, hub = new RestHub({ token: () => TOKEN }), name = 'rt') {
  const engine = new Engine({ registry, onEvent: (e) => hub.engineEvent(e), services: (id) => (id === REST_HUB ? hub : undefined) });
  engines.push(engine);
  await engine.deploy(model(xmi), name);
  return { hub, engine };
}

const json = (v: unknown) => async () => ({ ok: true as const, value: v });
const req = (r: Partial<RestRequest>): RestRequest => ({ method: 'GET', path: '/', authorization: `Bearer ${TOKEN}`, ...r });

describe('REST routes', () => {
  it('POST with a body of the input class: a token with the object, the answer 201 as JSON without eClass', async () => {
    const { hub } = await deploy(FLOW());
    expect(hub.routes().map((r) => `${r.method} ${r.path} ${r.access}`)).toEqual(['POST /auftraege AUTHENTICATED', 'GET /auftraege/{nr} AUTHENTICATED']);
    expect(await hub.handle(req({ method: 'POST', path: '/auftraege', readBody: json({ artikel: 'schraube', menge: 3, zeilen: [{ text: 'a' }] }) })))
      .toEqual({ status: 201, body: { artikel: 'SCHRAUBE', menge: 6 } });
    expect(hub.waiting).toBe(0);
  });

  it('the input is checked: unknown fields, types, required features, $ keys, a body that is not an object; parameters', async () => {
    const { hub } = await deploy(FLOW());
    const post = (v: unknown) => hub.handle(req({ method: 'POST', path: '/auftraege', readBody: json(v) }));
    expect(await post({ artikel: 'a', farbe: 'rot' })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'farbe: Auftrag has no feature farbe' } });
    expect(await post({ artikel: 'a', menge: 'drei' })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'menge: "drei" is not a whole number' } });
    expect(await post({ menge: 1 })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'artikel is required by Auftrag' } });
    expect(await post({ artikel: 'a', zeilen: [{ $ref: '1' }] })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'zeilen[0].$ref: a name with $ is not allowed in a body' } });
    expect(await post([1])).toEqual({ status: 400, body: { error: 'BadRequest', message: 'the body must be a JSON object (Auftrag)' } });
    expect((await hub.handle(req({ path: '/auftraege/abc' }))).body).toEqual({ error: 'BadRequest', message: 'the path parameter nr is not a integer' });
    expect((await hub.handle(req({ path: '/auftraege/1', query: { farbe: 'rot' } }))).body).toEqual({ error: 'BadRequest', message: 'unknown query parameter farbe' });
    expect((await hub.handle(req({ path: '/auftraege/1', query: { voll: 'ja' } }))).body).toEqual({ error: 'BadRequest', message: 'the query parameter voll is not a boolean' });
  });

  it('GET with parameters: the value of the token is an object with the converted parameters', async () => {
    const { hub } = await deploy(FLOW());
    expect(await hub.handle(req({ path: '/auftraege/5', query: { voll: 'true', seit: '2026-11-01' } })))
      .toEqual({ status: 200, body: { nr: 5, voll: true, seit: '2026-11-01T00:00:00.000Z' } });
  });

  it('error answers: an Antwort with 404; a failure of the flow 500; an end without answer 500; no answer in time 504; no route 404, 405', async () => {
    const { hub } = await deploy(FLOW());
    expect(await hub.handle(req({ path: '/auftraege/0' }))).toEqual({ status: 404, body: { error: 'NotFound', message: 'no such order' } });
    expect(await hub.handle(req({ path: '/auftraege/9' }))).toEqual({ status: 500, body: { error: 'Internal', message: 'the flow failed' } });
    expect(await hub.handle(req({ path: '/auftraege/8' }))).toEqual({ status: 500, body: { error: 'Internal', message: 'the flow ended without an answer' } });
    expect(await hub.handle(req({ path: '/auftraege/7' }))).toEqual({ status: 504, body: { error: 'Timeout', message: 'no answer within 0 s' } });
    expect(await hub.handle(req({ path: '/nix' }))).toEqual({ status: 404, body: { error: 'NotFound', message: 'no route GET /rest/nix' } });
    expect((await hub.handle(req({ method: 'DELETE', path: '/auftraege/1' }))).status).toBe(405);
    expect(hub.waiting).toBe(0);
  });

  it('access: a wrong or no token 401 (before the body is read); no token configured 503; PUBLIC without token', async () => {
    const { hub } = await deploy(FLOW());
    let read = false;
    const r = await hub.handle(req({ method: 'POST', path: '/auftraege', authorization: 'Bearer falsch', readBody: async () => { read = true; return { ok: true, value: {} }; } }));
    expect([r.status, r.body, r.headers, read]).toEqual([401, { error: 'Unauthorized', message: 'a valid bearer token is required' }, { 'www-authenticate': 'Bearer' }, false]);
    expect((await hub.handle(req({ path: '/auftraege/1', authorization: undefined }))).status).toBe(401);
    await engines.pop()!.close();
    const open = await deploy(FLOW(' access="PUBLIC"'), new RestHub({ token: () => undefined }));
    expect((await open.hub.handle(req({ path: '/auftraege/1', authorization: undefined }))).status).toBe(200);
    await engines.pop()!.close();
    const closed = await deploy(FLOW(), new RestHub({ token: () => '' }));
    expect(await closed.hub.handle(req({ path: '/auftraege/1' }))).toEqual({ status: 503, body: { error: 'Unavailable', message: 'no REST token is configured on the server (DDSR_FLOW_REST_TOKEN)' } });
  });

  it('two deployments with the same route: the second deploy fails; undeploy removes the routes', async () => {
    const hub = new RestHub({ token: () => TOKEN });
    const a = await deploy(FLOW(), hub, 'a');
    await expect(deploy(FLOW('', '/auftraege'), hub, 'b')).rejects.toThrow('The route POST /rest/auftraege is there already (flow a, anlegen)');
    await deploy(FLOW('', '/andere'), hub, 'c');
    expect(hub.routes().map((r) => `${r.deployment} ${r.method} ${r.path}`)).toEqual(['a POST /auftraege', 'a GET /auftraege/{nr}', 'c POST /andere', 'c GET /andere/{nr}']);
    await a.engine.undeploy('a');
    expect(hub.routes().map((r) => r.deployment)).toEqual(['c', 'c']);
  });

  it('validation: path and parameters, body with GET, PUBLIC is a warning, the same route twice', () => {
    const problems = (xmi: string) => validate(model(xmi), { registry }).map((p) => `${p.severity} ${p.element}: ${p.message}`);
    const bad = doc(`
      <flowElements xsi:type="flow:StartEvent" id="s1"><eventDefinitions xsi:type="frest:RestRequestEventDefinition" id="d1" method="GET" path="/x/{id}" access="PUBLIC"><inputClass xsi:type="ecore:EClass" href="${NS}#//Auftrag"/><parameters name="nr" type="INTEGER"/></eventDefinitions></flowElements>
      <flowElements xsi:type="flow:StartEvent" id="s2"><eventDefinitions xsi:type="frest:RestRequestEventDefinition" id="d2" method="GET" path="/x/{nr}"><parameters name="nr"/></eventDefinitions></flowElements>
      <flowElements xsi:type="flow:EndEvent" id="e"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="d3" status="999"/></flowElements>`);
    expect(problems(bad)).toEqual([
      'error s1: Anfrage: The path parameter nr is not in the path /x/{id}',
      'error s1: Anfrage: {id} in the path needs a parameter with in PATH',
      'error s1: Anfrage: A GET request has no body: no input class',
      'error s1: Anfrage: A route with an input class has no parameters (prototype: the value of the token is the body)',
      'warning s1: Anfrage: The route is PUBLIC: everyone can call it, without a token',
      'warning s1: Anfrage: no Antwort can be reached from here; each request ends with 500 or 504',
      'error s2: Anfrage: the route GET /x/{nr} is there twice in this model',
      'warning s2: Anfrage: no Antwort can be reached from here; each request ends with 500 or 504',
      'error e: Antwort: 999 is not an HTTP status',
    ]);
  });

  it('OpenAPI 3.1: paths, parameters, schemas of the classes, answers, security', async () => {
    const { hub } = await deploy(FLOW());
    const api = (await hub.handle(req({ path: '/openapi.json' }))).body as Record<string, any>;
    expect(api.openapi).toBe('3.1.0');
    expect(Object.keys(api.paths)).toEqual(['/auftraege', '/auftraege/{nr}']);
    const post = api.paths['/auftraege'].post;
    expect(post.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Auftrag' });
    expect(Object.keys(post.responses)).toEqual(['201', '400', '401', '500', '504']);
    expect(post.security).toEqual([{ bearer: [] }]);
    expect(api.paths['/auftraege/{nr}'].get.parameters).toEqual([
      { name: 'nr', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } },
      { name: 'voll', in: 'query', required: false, schema: { type: 'boolean' } },
      { name: 'seit', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
    ]);
    expect(api.components.schemas.Auftrag).toEqual({
      type: 'object', additionalProperties: false, required: ['artikel'],
      properties: { artikel: { type: 'string' }, menge: { type: 'integer', format: 'int32' }, zeilen: { type: 'array', items: { $ref: '#/components/schemas/Zeile' } } },
    });
    expect((await hub.handle(req({ path: '/openapi.json', authorization: undefined }))).status).toBe(401);
  });
});

/**
 * GET /paare/{nr}: a fork into two branches and a join (docs/wires-and-messaging.md §10). Branch a:
 * nr 0 → Antwort 404, nr 9 → a script that fails, nr 8 → an end without answer, an odd nr waits
 * 50 ms, else straight to the join (through the merge "merge"). Branch b: nr * 10 to the join.
 * After the join: { a, b } → 200.
 */
const PAIRS = doc(`
  <flowElements xsi:type="flow:StartEvent" id="paar">
    <eventDefinitions xsi:type="frest:RestRequestEventDefinition" id="r" method="GET" path="/paare/{nr}" timeout="PT2S"><parameters name="nr" type="INTEGER"/></eventDefinitions>
  </flowElements>
  <flowElements xsi:type="flow:ParallelGateway" id="fork"/>
  <flowElements xsi:type="flow:ExclusiveGateway" id="welche" default="a-join"/>
  <flowElements xsi:type="flow:EndEvent" id="fehlt"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="a404" status="404" message="no pair"/></flowElements>
  <flowElements xsi:type="flow:ScriptTask" id="kaputt" scriptFormat="${JS}" script="payload.x.y.z"/>
  <flowElements xsi:type="flow:EndEvent" id="still"/>
  <flowElements xsi:type="flow:IntermediateCatchEvent" id="warten"><eventDefinitions xsi:type="flow:TimerEventDefinition" id="t" timeDuration="PT0.05S"/></flowElements>
  <flowElements xsi:type="flow:ScriptTask" id="zehn" scriptFormat="${JS}" script="payload.nr * 10"/>
  <flowElements xsi:type="flow:ExclusiveGateway" id="merge" default="a-merge"/>
  <flowElements xsi:type="flow:ParallelGateway" id="join"/>
  <flowElements xsi:type="flow:ScriptTask" id="paaren" scriptFormat="${JS}" script="({ a: payload[0].nr, b: payload[1] })"/>
  <flowElements xsi:type="flow:EndEvent" id="ok"><eventDefinitions xsi:type="frest:RestResponseEventDefinition" id="a200"/></flowElements>
  ${wire('w1', 'paar', 'fork')}${wire('w-a', 'fork', 'welche')}${wire('w-b', 'fork', 'zehn')}
  ${wire('a-404', 'welche', 'fehlt', 'payload.nr === 0')}${wire('a-err', 'welche', 'kaputt', 'payload.nr === 9')}${wire('a-end', 'welche', 'still', 'payload.nr === 8')}
  ${wire('a-slow', 'welche', 'warten', 'payload.nr % 2 === 1')}${wire('a-join', 'welche', 'merge')}${wire('a-kaputt', 'kaputt', 'merge')}${wire('a-warten', 'warten', 'merge')}
  ${wire('a-merge', 'merge', 'join')}${wire('b-join', 'zehn', 'join')}${wire('w-paaren', 'join', 'paaren')}${wire('w-ok', 'paaren', 'ok')}
`);

describe('REST with fork and join: one case per request', () => {
  const joins = (engine: Engine) => engine.status().reduce((n, d) => n + (d.joins ?? 0), 0);

  it('the answer goes to its request; a join takes only the tokens of the same request (a slow branch does not mix them)', async () => {
    const { hub, engine } = await deploy(PAIRS);
    // 1, 3, 5 wait in branch a; 2, 4, 6 do not: the fast ones come to the join first
    const nrs = [1, 2, 3, 4, 5, 6];
    const answers = await Promise.all(nrs.map((nr) => hub.handle(req({ path: `/paare/${nr}` }))));
    expect(answers).toEqual(nrs.map((nr) => ({ status: 200, body: { a: nr, b: nr * 10 } })));
    expect([hub.waiting, joins(engine)]).toEqual([0, 0]);
  });

  it('an error answer in one branch: the tokens of the request that wait at the join end; no barrier is left', async () => {
    const ended: string[] = [];
    const hub = new RestHub({ token: () => TOKEN });
    const engine = new Engine({
      registry, services: (id) => (id === REST_HUB ? hub : undefined),
      onEvent: (e) => {
        hub.engineEvent(e);
        if (e.type === 'token-ended' && e.element === 'join') ended.push(`${e.reason} ${e.message ?? ''}`);
      },
    });
    engines.push(engine);
    await engine.deploy(model(PAIRS), 'rt');
    const answers = await Promise.all([0, 2, 0, 4].map((nr) => hub.handle(req({ path: `/paare/${nr}` }))));
    expect(answers.map((a) => a.status)).toEqual([404, 200, 404, 200]);
    expect([answers[1].body, answers[3].body]).toEqual([{ a: 2, b: 20 }, { a: 4, b: 40 }]);
    await new Promise((r) => setTimeout(r, 10));
    expect([hub.waiting, joins(engine)]).toEqual([0, 0]);
    // the token of branch b of each 404 request ended at the join
    expect(ended.filter((e) => e.startsWith('aborted'))).toEqual([
      'aborted join join: the other tokens of the case ended; the join cannot complete',
      'aborted join join: the other tokens of the case ended; the join cannot complete',
    ]);
  });

  it('without an answer: a failure in one branch 500 "failed", an end in one branch 500 "without an answer" (not the 504 of the timeout)', async () => {
    const { hub, engine } = await deploy(PAIRS);
    expect(await hub.handle(req({ path: '/paare/9' }))).toEqual({ status: 500, body: { error: 'Internal', message: 'the flow failed' } });
    expect(await hub.handle(req({ path: '/paare/8' }))).toEqual({ status: 500, body: { error: 'Internal', message: 'the flow ended without an answer' } });
    expect([hub.waiting, joins(engine)]).toEqual([0, 0]);
  });
});
