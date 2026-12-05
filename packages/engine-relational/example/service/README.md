# Beispiel-Dienst `shop.Bestellservice@1.0`

Drei Flows über dem Shop-Beispiel (Domäne `../shop.ecore`, Mapping `../shop.orm.xmi`, Masken
`../shop.masks.xmi`, Vertragstypen `../shop-api.ecore`, Testdaten `../shop.seed.sql`). Beschreibung:
`docs/shop-service.md`. Die Datenbank-Zugriffe sind DB-Boxen, **eine Box je Klasse** (Ports
`Klasse.OPERATION`); ein Draht vom ORM-Mapping-Knoten „Shop-Mapping“ (`shop.orm.xmi`, Datenbank `shop`)
geht in den Eingang „Mapping“ jeder Box (`docs/relational-mapping.md` §9.1). `shop-bestellung-anlegen` zeigt den Datenfluss
sichtbar (seit 05.12., keine Datenassoziationen): nach „Positionen gültig?“ teilt ein **Fork** in vier Zweige;
drei holen den Schlüssel („Holen“: `kunde.kundennummer`, `lieferant.lieferantenId`, `besteller.personalnummer`)
und lesen damit Kunde, Lieferant, Besteller (READ, FIRST), der vierte trägt die Anfrage. Die eingehenden Drähte
des **Joins** haben Namen (`kunde`, `lieferant`, `besteller`, `anfrage`); der Join gibt das Objekt
`{kunde, lieferant, besteller, anfrage}` (benannte Eingänge, `docs/wires-and-messaging.md` §10.1). „Neu: Bestellung“
setzt die Felder mit Pfaden über dieses Objekt: `kunde`, `lieferant`, `besteller` (Referenzen), `anfrage.lieferadresse`,
`anfrage.positionen`; dazu Status `OFFEN`, Datum jetzt; `Bestellung.CREATE`
schreibt sie (Fremdschlüssel aus den Referenzen). Fehlerausgänge: 404, 422, 422, 409; ein Fehler beendet auch die
wartenden Tokens derselben Anfrage am Join. `shop-bestellung-lesen`: keine Bestellung → Fehlerausgang von
`Bestellung.READ` → 404. `shop-lieferant-bestellungen`: Fork → Lieferant (FIRST, sonst 404) und Anfrage → Join
(Eingänge `lieferant`, `anfrage`) → „Holen anfrage“ (Pfad `anfrage`) → Bestellung (READ, Liste).

| Flow | Route | Antwort |
|---|---|---|
| `shop-bestellung-anlegen` | `POST /rest/shop/bestellungen` (Rumpf `BestellAnfrage`) | 201 `BestellBestaetigung`; 400, 404, 409, 422 |
| `shop-bestellung-lesen` | `GET /rest/shop/bestellungen/{nummer}` | 200 `BestellUebersicht`; 404 |
| `shop-lieferant-bestellungen` | `GET /rest/shop/lieferanten/{id}/bestellungen?seit=…` | 200 `BestellungFuerLieferant[]`; 404 |

## Starten

Aus der Wurzel des Repos, nach `pnpm build`:

```sh
DDSR_FLOW_DATA=/tmp/shop-data \
FLOW_RELATIONAL_DIR=$PWD/packages/engine-relational/example \
DDSR_FLOW_REST_TOKEN=geheim \
node packages/server/dist/main.js
```

Dann `packages/engine-relational/example/service/try.sh` (speichert und deployt die drei Flows und
ruft die Routen; `BASE`, `TOKEN` als Umgebung). Die Datenbank ist `/tmp/shop-data/relational/shop.sqlite`;
beim ersten Deploy legt der Server sie an (Tabellen aus dem Mapping, dann `shop.seed.sql`). Neu
anfangen: die Datei löschen.

## Erwartete Ausgabe (gekürzt, frische Datenbank)

```
### POST /shop/bestellungen
{"nummer":1002,"datum":"2026-11-27T16:45:11.103Z","summe":40,"status":"OFFEN"}
-> 201

### GET /shop/bestellungen/1000
{"nummer":1000,"datum":"2026-11-20T09:00:00.000Z","status":"BESTAETIGT","summe":17,"kunde":{"name":"Erika Muster"},
 "positionen":[{"artikel":"Schraube M6","menge":100,"einzelpreis":0.12},{"artikel":"Mutter M6","menge":100,"einzelpreis":0.05}]}
-> 200

### GET /shop/bestellungen/4711
{"error":"NotFound","message":"no order with this number"}
-> 404

### GET /shop/lieferanten/7/bestellungen
[{"nummer":1000,"datum":"2026-11-20T09:00:00.000Z","positionen":[{"artikel":"Schraube M6","menge":100},{"artikel":"Mutter M6","menge":100}],
  "lieferadresse":{"strasse":"Nebenweg 2","plz":"99423","ort":"Weimar","land":"DE"}},
 {"nummer":1002,"datum":"…","positionen":[{"artikel":"Schraube M8","menge":200},{"artikel":"Mutter M8","menge":200}],
  "lieferadresse":{"strasse":"Am Markt 3","plz":"01067","ort":"Dresden","land":"DE"}}]
-> 200

### GET /shop/lieferanten/7/bestellungen?seit=2026-11-21
[{"nummer":1002, …}]
-> 200

### GET /shop/lieferanten/99/bestellungen
{"error":"NotFound","message":"No Lieferant with lieferantenId = 99"}
-> 404

### POST /shop/bestellungen   (Feld rabatt)
{"error":"BadRequest","message":"rabatt: BestellAnfrage has no feature rabatt"}
-> 400

### POST /shop/bestellungen   (keine Positionen)
{"error":"InvalidOrder","message":"an order needs at least one line, each with menge > 0"}
-> 400

### POST /shop/bestellungen   (Kunde K-99)
{"error":"NotFound","message":"No Kunde with kundennummer = 'K-99'"}
-> 404

### POST /shop/bestellungen   (Lieferant 99)
{"error":"NotFound","message":"No Lieferant with lieferantenId = 99"}
-> 422

### GET /shop/bestellungen/1000 (no token)
{"error":"Unauthorized","message":"a valid bearer token is required"}
-> 401

### GET /openapi.json (paths)
POST /shop/bestellungen bestellungAnlegen 201,400,401,404,409,422,500,504
GET /shop/bestellungen/{nummer} bestellungLesen 200,400,401,404,500,504
GET /shop/lieferanten/{id}/bestellungen offeneBestellungen 200,400,401,404,500,504
```

Die Bestellung 1001 ist `GELIEFERT` und fehlt deshalb in der Liste des Lieferanten. Der Test
`packages/server/test/shop-service.test.ts` macht dieselben Aufrufe gegen einen Server mit leerem
Datenordner.
