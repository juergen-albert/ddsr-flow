// The example service shop.Bestellservice@1.0 end to end (docs/shop-service.md): the server deploys
// the three flows of packages/engine-relational/example/service against a temp data folder (SQLite
// file <data>/relational/shop.sqlite with the seed data) and answers the REST calls of try.sh: create
// an order (the database gives the number), read it, list the open orders of a supplier, and the
// error cases (400, 401, 404, 409/422, 413, 415), and the OpenAPI document.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FlowServer } from '../src/index.js';

const EXAMPLE = fileURLToPath(new URL('../../engine-relational/example/', import.meta.url));
const FLOWS = ['shop-bestellung-anlegen', 'shop-bestellung-lesen', 'shop-lieferant-bestellungen'];
const TOKEN = 'test-token-0815';

const dataDir = mkdtempSync(join(tmpdir(), 'ddsr-flow-shop-'));
let server: FlowServer | undefined;
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);
const auth = { authorization: `Bearer ${TOKEN}` };
const rest = async (method: string, path: string, body?: unknown, headers: Record<string, string> = auth) => {
  const r = await api(`/rest${path}`, {
    method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : undefined };
};

const ANFRAGE = {
  kundennummer: 'K-3', lieferantId: 7, personalnummer: 42,
  lieferadresse: { strasse: 'Am Markt 3', plz: '01067', ort: 'Dresden', land: 'DE' },
  positionen: [{ artikel: 'Schraube M8', menge: 200, einzelpreis: 0.15 }, { artikel: 'Mutter M8', menge: 200, einzelpreis: 0.05 }],
};

beforeAll(async () => {
  server = new FlowServer({ dataDir, port: 0, logLevel: 'off', catalogCheck: false, editorDir: false, modelPaths: [], relationalDir: EXAMPLE, restToken: TOKEN });
  base = `http://127.0.0.1:${(await server.start()).port}`;
  for (const name of FLOWS) {
    const put = await api(`/api/flows/${name}`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: readFileSync(join(EXAMPLE, 'service', `${name}.xmi`), 'utf8') });
    expect(put.status).toBe(200);
    const diagram = await api(`/api/flows/${name}/diagram`, { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: readFileSync(join(EXAMPLE, 'service', `${name}.flowdi`), 'utf8') });
    expect(diagram.status).toBe(200);
    const deploy = await api(`/api/flows/${name}/deploy`, { method: 'POST' });
    const r = (await deploy.json()) as { problems: Array<{ severity: string; message: string }>; engine?: boolean };
    expect([deploy.status, r.engine, r.problems.filter((p) => p.severity === 'error')], name).toEqual([200, true, []]);
  }
}, 60000);
afterAll(async () => { await server?.stop(); rmSync(dataDir, { recursive: true, force: true }); });

describe('shop.Bestellservice@1.0 over the server', () => {
  it('the database file is below the data folder, with the seed data', () => {
    expect(existsSync(join(dataDir, 'relational', 'shop.sqlite'))).toBe(true);
  });

  it('bestellungAnlegen: POST → 201 with the number of the database, the sum and the status', async () => {
    const r = await rest('POST', '/shop/bestellungen', ANFRAGE);
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ nummer: 1002, datum: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), summe: 40, status: 'OFFEN' });
  });

  it('bestellungLesen: GET → 200 with customer name and lines; an unknown number 404', async () => {
    expect(await rest('GET', '/shop/bestellungen/1000')).toEqual({
      status: 200,
      body: {
        nummer: 1000, datum: '2026-11-20T09:00:00.000Z', status: 'BESTAETIGT', summe: 17, kunde: { name: 'Erika Muster' },
        positionen: [{ artikel: 'Schraube M6', menge: 100, einzelpreis: 0.12 }, { artikel: 'Mutter M6', menge: 100, einzelpreis: 0.05 }],
      },
    });
    const neu = await rest('GET', '/shop/bestellungen/1002');
    expect(neu.body).toMatchObject({ nummer: 1002, status: 'OFFEN', summe: 40, kunde: { name: 'Lena Beispiel' } });
    // the flow built the order with references to the read objects: the foreign keys come from them
    const db = new DatabaseSync(join(dataDir, 'relational', 'shop.sqlite'), { readOnly: true });
    try {
      expect({ ...db.prepare('SELECT kunde_kundennummer AS kunde, lieferant_lieferanten_id AS lieferant, besteller_personalnummer AS besteller FROM bestellung WHERE nummer = 1002').get() })
        .toEqual({ kunde: 'K-3', lieferant: 7, besteller: 42 });
    } finally {
      db.close();
    }
    expect(await rest('GET', '/shop/bestellungen/4711')).toEqual({ status: 404, body: { error: 'NotFound', message: 'no order with this number' } });
    expect(await rest('GET', '/shop/bestellungen/abc')).toEqual({ status: 400, body: { error: 'BadRequest', message: 'the path parameter nummer is not a integer' } });
  });

  it('offeneBestellungen: no customer, no orderer, no prices; not delivered; seit; an unknown supplier 404', async () => {
    const all = await rest('GET', '/shop/lieferanten/7/bestellungen');
    expect(all.status).toBe(200);
    expect(all.body.map((b: { nummer: number }) => b.nummer)).toEqual([1000, 1002]);
    expect(all.body[0]).toEqual({
      nummer: 1000, datum: '2026-11-20T09:00:00.000Z',
      positionen: [{ artikel: 'Schraube M6', menge: 100 }, { artikel: 'Mutter M6', menge: 100 }],
      lieferadresse: { strasse: 'Nebenweg 2', plz: '99423', ort: 'Weimar', land: 'DE' },
    });
    expect(all.body[1].lieferadresse).toEqual(ANFRAGE.lieferadresse);
    expect((await rest('GET', '/shop/lieferanten/7/bestellungen?seit=2026-11-21')).body.map((b: { nummer: number }) => b.nummer)).toEqual([1002]);
    expect(await rest('GET', '/shop/lieferanten/8/bestellungen')).toEqual({ status: 200, body: [] });
    expect(await rest('GET', '/shop/lieferanten/99/bestellungen')).toEqual({ status: 404, body: { error: 'NotFound', message: 'No Lieferant with lieferantenId = 99' } });
    expect((await rest('GET', '/shop/lieferanten/7/bestellungen?seit=gestern')).status).toBe(400);
  });

  it('errors of bestellungAnlegen: 400 (input, no lines, menge 0), 404 (customer), 422 (supplier, orderer)', async () => {
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, rabatt: 5 })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'rabatt: BestellAnfrage has no feature rabatt' } });
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, lieferantId: 'sieben' })).toEqual({ status: 400, body: { error: 'BadRequest', message: 'lieferantId: "sieben" is not a whole number' } });
    const { kundennummer: _k, ...ohneKunde } = ANFRAGE;
    expect((await rest('POST', '/shop/bestellungen', ohneKunde)).body).toEqual({ error: 'BadRequest', message: 'kundennummer is required by BestellAnfrage' });
    const invalid = { status: 400, body: { error: 'InvalidOrder', message: 'an order needs at least one line, each with menge > 0' } };
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, positionen: [] })).toEqual(invalid);
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, positionen: [{ artikel: 'X', menge: 0 }] })).toEqual(invalid);
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, kundennummer: 'K-99' })).toEqual({ status: 404, body: { error: 'NotFound', message: "No Kunde with kundennummer = 'K-99'" } });
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, lieferantId: 99 })).toEqual({ status: 422, body: { error: 'NotFound', message: 'No Lieferant with lieferantenId = 99' } });
    expect(await rest('POST', '/shop/bestellungen', { ...ANFRAGE, personalnummer: 1 })).toEqual({ status: 422, body: { error: 'NotFound', message: 'No Besteller with personalnummer = 1' } });
    // nothing of the failed requests is in the database: the next number is 1003
    expect((await rest('POST', '/shop/bestellungen', ANFRAGE)).body.nummer).toBe(1003);
  });

  it('fork and join: parallel requests get their own answers; an error ends the waiting tokens of its request at the join', async () => {
    // seven requests at the same time: five orders (other customer, supplier, orderer and sum each), a 404 and a 422
    const orders = [
      { kunde: 'K-1', lieferant: 7, besteller: 42, menge: 1 },
      { kunde: 'K-2', lieferant: 8, besteller: 43, menge: 2 },
      { kunde: 'K-3', lieferant: 7, besteller: 43, menge: 3 },
      { kunde: 'K-1', lieferant: 8, besteller: 42, menge: 4 },
      { kunde: 'K-2', lieferant: 7, besteller: 42, menge: 5 },
    ];
    const body = (o: { kunde: string; lieferant: number; besteller: number; menge: number }) => ({
      ...ANFRAGE, kundennummer: o.kunde, lieferantId: o.lieferant, personalnummer: o.besteller, positionen: [{ artikel: `A-${o.menge}`, menge: o.menge, einzelpreis: 1 }],
    });
    const answers = await Promise.all([
      ...orders.map((o) => rest('POST', '/shop/bestellungen', body(o))),
      rest('POST', '/shop/bestellungen', body({ kunde: 'K-99', lieferant: 7, besteller: 42, menge: 6 })),
      rest('POST', '/shop/bestellungen', body({ kunde: 'K-1', lieferant: 99, besteller: 42, menge: 7 })),
    ]);
    expect(answers.slice(5)).toEqual([
      { status: 404, body: { error: 'NotFound', message: "No Kunde with kundennummer = 'K-99'" } },
      { status: 422, body: { error: 'NotFound', message: 'No Lieferant with lieferantenId = 99' } },
    ]);
    // each order: its own sum, and in the database its own customer, supplier and orderer
    const db = new DatabaseSync(join(dataDir, 'relational', 'shop.sqlite'), { readOnly: true });
    try {
      orders.forEach((o, i) => {
        const a = answers[i];
        expect([a.status, a.body.summe], `order ${i}`).toEqual([201, o.menge]);
        expect({ ...db.prepare('SELECT kunde_kundennummer AS kunde, lieferant_lieferanten_id AS lieferant, besteller_personalnummer AS besteller FROM bestellung WHERE nummer = ?').get(a.body.nummer) })
          .toEqual({ kunde: o.kunde, lieferant: o.lieferant, besteller: o.besteller });
      });
    } finally {
      db.close();
    }
    expect(new Set(answers.slice(0, 5).map((a) => a.body.nummer)).size).toBe(5);
    // no token waits at the join any more (the 404 and the 422 ended the other tokens of their request)
    const engine = (await (await api('/api/engine')).json()) as { deployments: Array<{ name: string; joins?: number }> };
    expect(engine.deployments.find((d) => d.name === 'shop-bestellung-anlegen')).toMatchObject({ name: 'shop-bestellung-anlegen' });
    expect(engine.deployments.map((d) => d.joins ?? 0)).toEqual(engine.deployments.map(() => 0));
  });

  it('access and transport: 401 without or with a wrong token, 415 not JSON, 413 too large, 400 not valid JSON, 404 no route', async () => {
    expect(await rest('GET', '/shop/bestellungen/1000', undefined, {})).toEqual({ status: 401, body: { error: 'Unauthorized', message: 'a valid bearer token is required' } });
    expect((await rest('GET', '/shop/bestellungen/1000', undefined, { authorization: 'Bearer falsch' })).status).toBe(401);
    expect((await rest('POST', '/shop/bestellungen', 'kundennummer=K-1', { ...auth, 'content-type': 'text/plain' })).status).toBe(415);
    expect((await rest('POST', '/shop/bestellungen', { ...ANFRAGE, notiz: 'x'.repeat(300 * 1024) })).status).toBe(413);
    expect(await rest('POST', '/shop/bestellungen', '{"kundennummer": ', auth)).toEqual({ status: 400, body: { error: 'BadRequest', message: 'the body is not valid JSON' } });
    expect((await rest('GET', '/shop/kunden')).status).toBe(404);
  });

  it('GET /rest/openapi.json: the three operations with their schemas', async () => {
    const r = await rest('GET', '/openapi.json');
    expect(r.status).toBe(200);
    expect(Object.entries(r.body.paths).map(([p, ops]) => `${Object.keys(ops as object).join(',')} ${p} ${Object.values(ops as Record<string, { operationId: string }>)[0].operationId}`)).toEqual([
      'post /shop/bestellungen bestellungAnlegen',
      'get /shop/bestellungen/{nummer} bestellungLesen',
      'get /shop/lieferanten/{id}/bestellungen offeneBestellungen',
    ]);
    expect(Object.keys(r.body.components.schemas).sort()).toEqual([
      'AdresseDaten', 'BestellAnfrage', 'BestellBestaetigung', 'BestellUebersicht', 'BestellungFuerLieferant', 'Error', 'KundeKurz', 'PositionDaten', 'PositionLieferant',
    ]);
    expect(r.body.paths['/shop/lieferanten/{id}/bestellungen'].get.responses['200'].content['application/json'].schema).toEqual({ type: 'array', items: { $ref: '#/components/schemas/BestellungFuerLieferant' } });
    expect(Object.keys(r.body.paths['/shop/bestellungen'].post.responses)).toEqual(['201', '400', '401', '404', '409', '422', '500', '504']);
  });
});
