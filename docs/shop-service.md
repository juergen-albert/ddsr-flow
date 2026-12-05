# Shop-Dienst Ende zu Ende (Prototyp, Stand 2026-12-05)

Ein Dienst über dem Shop-Beispiel mit **Schreibzugriff auf eine Datenbank** und einer **Schnittstelle
nach außen**. Entscheidungen Markus: Datenbank **SQLite eingebettet über `node:sqlite`** (keine
npm-Abhängigkeit), Schnittstelle **REST-Routen im Flow-Server** (noch nicht DDSR), Masken als **kleines
eigenes Modell**, die Beispielmasken als XMI (noch keine Editor-Form). Grundlage: `relational-mapping.md`
(O/R-Mapping), `persistence-and-rest.md` (Konzept, §3.3 Route/Antwort, §6 Sicherheit), `engine-spi.md`.

## 1. Das Bild

```
 außen                     Flow-Server (Port 1890)                                     SQLite
 ─────   POST /rest/…   ┌──────────────────────────────────────────────────────────┐
 curl ──────────────▶   │ /rest (rest.ts) → RestHub: Route? Zugriff? Rumpf? Klasse?  │
        ◀──────────────  │   │ Token mit Antwort-Griff                    ▲ Antwort │
         201 JSON        │   ▼                                            │          │
                         │ Anfrage ─▶ Maske→Domäne ─▶ Prüfen ─▶ Objekt→Zeilen ─▶ DB schreiben ─┼─▶ shop.sqlite
                         │                         (DB lesen: existiert?)        Domäne→Maske ─┘
                         └──────────────────────────────────────────────────────────┘
   Vertrag (shop-api.ecore)  ⇄  Masken (shop.masks.xmi)  ⇄  Domäne (shop.ecore)  ⇄  Mapping (shop.orm.xmi)  ⇄  Tabellen
```

Drei Abbildungen der Transformationsschicht arbeiten hintereinander: **Maske** (Vertrag ↔ Domäne),
**relationales Mapping** (Domäne ↔ Zeilen), **Datenbankzugriff** (Zeilen ↔ SQLite). Jede hat ihr
Modell, ihren Prüfer und eine Laufzeit, die nur das Modell liest.

## 2. Der Vertrag `shop.Bestellservice@1.0`

Bezeichner in Code und Modellen ohne Umlaute: `BestellBestaetigung`, `BestellUebersicht`,
`BestellungFuerLieferant` (Klassen in `packages/engine-relational/example/shop-api.ecore`).

| Operation | Eingabe | Ausgabe | REST |
|---|---|---|---|
| `bestellungAnlegen` | `BestellAnfrage { kundennummer, lieferantId, personalnummer, lieferadresse{strasse, plz, ort, land}, positionen[{artikel, menge, einzelpreis}] }` | `BestellBestaetigung { nummer, datum, summe, status }` | `POST /rest/shop/bestellungen` → 201 |
| `bestellungLesen` | `nummer` (Pfad) | `BestellUebersicht { nummer, datum, status, summe, kunde{name}, positionen[{artikel, menge, einzelpreis}] }` | `GET /rest/shop/bestellungen/{nummer}` → 200 / 404 |
| `offeneBestellungen` | `id` (Pfad), `seit` (Query, optional) | `BestellungFuerLieferant[*] { nummer, datum, positionen[{artikel, menge}], lieferadresse{…} }` – kein Kunde, kein Besteller, keine Preise | `GET /rest/shop/lieferanten/{id}/bestellungen?seit=…` → 200 / 404 |

## 3. Masken (`model/mask.ecore`)

nsURI `http://eclipse.org/fennec/flow/mask/1.0`, dynamisches EMF wie das Mapping.

| Klasse | Inhalt |
|---|---|
| `MaskSet` | Wurzel, `masks` |
| `Mask` | `name`, `domainClass` (EClass der Domäne), `targetClass` (EClass des Vertrags), `features` |
| `MaskFeature` | `path` (Folge von Domänen-Features, jeder Schritt außer dem letzten eine einwertige Referenz), `target` (Feature der Zielklasse; ein anderer Name = Umbenennung), `mode`, `mask` (Untermaske) |
| `MaskMode` | `VALUE` (Wert; Enum → Text des Literals), `EMBED` (Referenz über Untermaske in ein Containment), `KEY` (Referenz als Id; zurück ein Stub mit nur der Id), `OMIT` (bewusst nicht im Vertrag) |

**Zielklassen:** als kleines Ecore geschrieben (`shop-api.ecore`), nicht beim Laden erzeugt. Grund:
die Vertragstypen sind echte EClasses mit Pflichtfeldern und Dokumentation; daraus kommen die
Prüfung der Rümpfe und das OpenAPI-Dokument ohne Sonderweg.

**Prüfer** `checkMasks`: Anker vorhanden, Pfad passt zur Domänenklasse, Modus passt (VALUE:
Attribut → Attribut mit verträglichem Typ; EMBED: Untermaske mit passenden Klassen; KEY: Zielklasse
der Referenz hat genau eine Id), **Warnung** für jedes Domänen-Feature ohne Pfad (dafür `OMIT`),
**Fehler** für ein Pflicht-Feature der Zielklasse ohne Wert. Die Beispielmasken sind ohne Befund.

Flow-Elemente (`masktasks.ecore`, nsURI `http://eclipse.org/fennec/flow/mask/tasks/1.0`, generiert):
`DomainToMaskTask`, `MaskToDomainTask` (`masks` = Ort der Maskendatei, `mask` = Name). Liste rein →
Liste raus. Fehler: Art `cast` an das Fehler-Randereignis der Aufgabe.

**MaskToDomain für `BestellAnfrage`:** gibt eine `Bestellung` mit Positionen und Lieferadresse;
Kunde, Lieferant, Besteller sind **Stubs** mit nur der Id (`KEY`). Der Flow liest mit diesen Ids die
echten Objekte (DB-Box, `READ` FIRST) und baut die Bestellung mit Referenzen auf sie (§7); das Mapping
schreibt die Fremdschlüssel aus den referenzierten Objekten.

## 4. Werte auf den Drähten: Graph-JSON

EMF JSON von EMFTs (`JSONSave`) schreibt eine Querreferenz nur als `href` in eine Resource; ein Stub
oder ein neues Objekt ohne Resource ginge verloren. Darum schreibt das Bündel Objekte als
**Graph-JSON** (`graph-json.ts`): EMF JSON mit `eClass`, dazu Querreferenzen – auf ein Objekt im
Baum als `{"$ref": id}` (das Ziel trägt `"$id"`), auf ein Objekt außerhalb an Ort und Stelle (mit
`eClass`, beim zweiten Verweis `$ref`). Der Leser nimmt diese Form und einfaches EMF JSON. Eine
Antwort nach außen ist JSON ohne `eClass`/`$id`; ein Rumpf mit einem Schlüssel `$…` ist 400.

## 5. Datenbank

**Dienst `flow.relational.databases`** (`SqliteDatabases`, `sqlite.ts`): eine Verbindung je logischem
Namen (Attribut `database` der Aufgabe). Datei `<Datenordner>/relational/<name>.sqlite`, oder
`FLOW_RELATIONAL_DB` (eine Datei für alle, oder `name=datei;name2=datei2`). Beim ersten Öffnen:
`PRAGMA foreign_keys=ON`, WAL, die Tabellen aus der DDL des Mappings mit `CREATE TABLE IF NOT EXISTS`
(keine Migration); eine **neue** Datei bekommt danach `<Modellordner>/<name>.seed.sql`. `node:sqlite`
lädt erst beim ersten Öffnen (die `ExperimentalWarning` kommt nur dann). Modellordner des Servers
(Mapping, Masken, Ecore, Seed): `FLOW_RELATIONAL_DIR`, Vorgabe `<Datenordner>/relational`.

**`DbWriteTask`** (Zeilen aus ObjectToRows → eine Transaktion):
- ObjectToRows nennt in `Row.generated` die Spalten mit **Nummern dieses Aufrufs** für Schlüssel, die
  die Datenbank gibt (Ersatzschlüssel, Id mit Generator ohne Wert), auch in Fremdschlüsseln.
- Eine Zeile mit erzeugtem Schlüssel wird eingefügt (IDENTITY: ohne die Spalte, der Wert kommt aus
  `lastInsertRowid`; UUID: `randomUUID`); die Nummer wird in den Fremdschlüsseln der späteren Zeilen
  durch den echten Wert ersetzt. Andere Zeilen: `INSERT … ON CONFLICT (pk) DO UPDATE` (Upsert).
- Ausgabe: RowsToObject der geschriebenen Zeilen, also die Objekte mit den echten Schlüsseln
  (`result` LIST oder FIRST). Fehler → alles zurückgerollt.

**`DbQueryTask`** (Abfrage und RowsToObject in **einer** Aufgabe; so braucht der Flow keine Zeilen zu
sehen): `entity`, `condition`, `fetch`, `orderBy`, `descending`, `limit` (Vorgabe 100, höchstens
1000), `result` LIST, FIRST (oder `null`), EXISTS (Wert des Tokens geht unverändert weiter; keine
Zeile → `NotFound`). Die Bedingung ist eine **kleine Sprache, kein SQL**:
`feature op operand (and …)*`; `feature` = Attribut der Entität (auch Id, auch eingebettet
`kontakt.email`), einwertige Referenz (ihr Fremdschlüssel) oder `referenz.id`; `op` = `= <> < <= > >=`;
`operand` = Parameter `:pfad` aus dem Wert des Tokens, optional `:pfad?` (ohne Wert entfällt der
Vergleich), oder Literal (`'Text'`, Zahl, `true`/`false`). Enum und Datum werden nach dem Mapping
gewandelt; alle Werte als gebundene Parameter. Enthaltene Objekte kommen über ihre Fremdschlüssel mit
(alle Ebenen), die Referenzen in `fetch` samt ihrem Inhalt. Grenze: keine Vererbung, kein ODER.

Fehler beider Aufgaben: `FlowFailure` Art **`persistence`** (neu in `FailureKind`), Code in
`exception`: `NotFound`, `Constraint`, `InvalidQuery`, `Unavailable`. Sie gehen an ein
**Fehler-Randereignis** der Aufgabe (`errorCode` = Art oder Code, z. B. `NotFound`), sonst an den
Exception-Ausgang der Box, sonst `unhandled`.

**ORM-Mapping-Knoten und DB-Box (seit 03.12., die Beispiel-Flows nutzen sie; Mapping-Draht und
Fehlerausgang je Port seit 04.12., eine Box je Klasse seit 04.12.):** Der Knoten **`OrmMappingNode`**
(`location`: die `.orm.xmi`, `database`: der logische Name wie oben) steht für einen Mapping-Satz und
den Ort seiner Daten – wie die DDSR-Quelle für den Broker. Er hat keinen Eingang und einen Ausgang: der
**Mapping-Draht** in den Eingang **„Mapping“** einer DB-Box (oben links, ein `SequenceFlow` ohne
`targetElement`) – dieselbe Logik wie Instanzquelle → Eingang „Instanzen“ einer Instanz-Box. Ein
Knoten kann mehrere Boxen speisen. Die **`DbBox`** ist **eine Klasse** des Mappings als Komponente, wie
eine Instanz-Box je Klasse: `entity` = eine Wurzelklasse; Mapping und Datenbank kommen **nur** über den
Draht (keine Referenz im Modell). Die gewählten **Ports** `DbPort` sind Operationen dieser Klasse
(`CREATE`/`READ`/`UPDATE`/`DELETE`, höchstens einer je Operation; Eingang links, Ausgang rechts,
darunter der **Fehlerausgang des Ports**), unten der Exception-Ausgang der Box. Mehrere Boxen derselben
Klasse sind erlaubt (z. B. zwei verschiedene Reads). Ohne Mapping-Draht, ohne Klasse oder mit einer
Klasse, die keine Wurzelklasse ist, bietet die Box keine Ports; die Prüfung meldet es. Ein Draht endet
an `targetElement` = Port und beginnt an `sourceElement` = Port. Wurzelklassen sind die Entitäten, die
kein Containment der Domäne hält (Shop: `Bestellung`, `Besteller`, `Kunde`, `Lieferant`); enthaltene
Klassen (Positionen, Adressen) gehen mit ihrem Container.
- `READ`: wie `DbQueryTask` (Konfiguration am Port: `condition`, `fetch`, `orderBy`, `descending`,
  `limit`, `result` LIST oder FIRST). READ gibt **immer** Objekte der Klasse: LIST eine Liste (auch
  leer), FIRST ein Objekt, keine Zeile → `NotFound` an den Fehlerausgang des Ports. Kein EXISTS am
  Port (seit 05.12.): ein Port reicht seinen Eingang nicht durch. Braucht ein späterer Schritt die
  Anfrage, führt der Flow sie sichtbar auf einem eigenen Zweig (Fork → Join, §7). Ein **einzelner Wert** als Eingang (Text, Zahl, Wahrheitswert, z. B. der Schlüssel aus
  „Holen“; seit 05.12.) ist der Wert **jedes** Parameters der Bedingung (`kundennummer = :kundennummer`);
  ein Objekt bindet wie bisher über den Pfad (`:kunde.kundennummer`).
- `CREATE`: ein Objekt der Klasse → das gespeicherte Objekt (mit den Schlüsseln der Datenbank). Ein
  Objekt ohne `eClass` (die Ausgabe von „Neu“) gilt als Objekt der Klasse der Box.
  Gibt es den Schlüssel schon → `Constraint`.
- `UPDATE`: ein Objekt mit Schlüssel → das gespeicherte Objekt; ohne Schlüssel → `InvalidQuery`,
  Zeile fehlt → `NotFound`.
- `DELETE`: der Schlüssel (Wert oder Objekt mit den Id-Features) → der Schlüssel; die enthaltenen
  Objekte gehen mit (Fremdschlüssel `ON DELETE CASCADE`); keine Zeile → `NotFound`.

Fehler wie oben (Art `persistence`, Code `NotFound`, `Constraint`, …, `details.operation` =
`Klasse.OPERATION`). Der **Fehlerausgang eines Ports** ist ein Fehler-Randereignis der Box mit
`errorCode` = Name des Ports (`Kunde.READ`); die Engine nimmt als `errorCode` jetzt auch die Operation
des Fehlers an. Weg eines Fehlers: Fehlerausgang des Ports, wenn er einen Draht hat; sonst der
Exception-Ausgang der Box (Randereignis ohne Port-Namen, z. B. ohne `errorCode` oder `NotFound`); sonst
die normale Fehlerbehandlung (`unhandled`). Die Prüfung meldet
eine Klasse, die keine Wurzelklasse des Mappings ist (im Editor, sobald das Mapping geladen ist; im
Server beim Deploy). Die alten Aufgaben (`ObjectToRows`, `DbWrite`, `DbQuery`, `RowsToObject`) bleiben und laufen weiter.

### Ids und Generator (geänderte Ableitungsregel)

Vorher gab die Ableitung jeder Zahl-Id eine SEQUENCE und jeder Text-Id eine UUID – falsch für Ids,
die die Anwendung setzt. **Jetzt:** ein Generator nur, wenn das Id-Feature die Annotation
`http://eclipse.org/fennec/persistence/1.0` mit `generated` = `IDENTITY` | `SEQUENCE` | `UUID` trägt;
ohne sie hat die Id keinen Generator (Kundennummer, Lieferanten-Id, Personalnummer). Ein
Ersatzschlüssel bleibt IDENTITY. Im Beispiel trägt `Bestellung.nummer` `generated=IDENTITY`: in SQLite
`nummer INTEGER PRIMARY KEY AUTOINCREMENT`, in PostgreSQL `GENERATED BY DEFAULT AS IDENTITY`. Die
Datenbank vergibt die Bestellnummer (Seed 1000, 1001 → die nächste ist 1002).

### `summe`

`summe` ist in der Domäne `transient` (nicht gespeichert). Den Wert rechnet der **Flow** aus: eine
Script-Aufgabe „Summe“ (JavaScript, Σ menge × einzelpreis, auf Cent gerundet) vor `DomainToMask`.
Warum nicht ein abgeleitetes Feature: EMFTs hat keine Ableitung über Ausdrücke im Modell; im Flow ist
die Regel sichtbar und änderbar.

## 6. REST-Routen (Bündel `@ddsr-flow/engine-rest`)

EPackage `rest` (Präfix `frest`, `packages/flow-model/model/rest.ecore`, generiert).

| Klasse | Inhalt |
|---|---|
| `RestRequestEventDefinition` („Anfrage“, am Start-Ereignis) | `method`, `path` (Vorlage unter `/rest`, `{param}`), `inputClass`, `parameters` (`RestParameter`: `name`, `in` PATH/QUERY, `type` STRING/INTEGER/NUMBER/BOOLEAN/DATE, `required`), `access` (AUTHENTICATED, PUBLIC), `timeout` (Vorgabe PT10S, höchstens PT60S), `summary`, `operationId` |
| `RestResponseEventDefinition` („Antwort“, am End-Ereignis) | `status` (Vorgabe 200), `outputClass`, `many`, `errorCode`, `message` |

Ablauf (`RestHub`, Dienst `flow.rest.routes`; der Server hängt `/rest` vor die anderen Parser,
`packages/server/src/rest.ts`): Route suchen (404, 405) → **Zugriff** (vor dem Lesen des Rumpfs) →
Rumpf lesen (nur JSON 415, höchstens 256 KB 413, gültiges JSON 400) → Parameter wandeln und
Rumpf gegen die Eingabeklasse prüfen (unbekannte Felder, Typen, Pflichtfelder: 400) → Token von außen
mit Antwort-Griff (`msg.restReply`). **Genau eine Antwort:** die erste „Antwort“ gewinnt; ein Fehler
im Flow ohne Randereignis → 500 `the flow failed`; Token endet ohne Antwort → 500; Zeitlimit → 504;
Undeploy → 503. Fehlerantworten immer `{ "error": code, "message": text }`, ab 500 ohne Text des
Fehlers. Wert des Tokens: der Rumpf (EMF JSON mit `eClass`) oder, ohne Eingabeklasse, ein Objekt mit
den Parametern (Prototyp: nicht beides).

Deploy/Undeploy registriert bzw. entfernt die Routen; gleiche Methode und gleiche Pfadform in zwei
Deploys → das zweite Deploy scheitert; zweimal im selben Modell → Prüffehler.

**Sicherheit (§6 des Konzepts, Stufe 1):** Vorgabe `AUTHENTICATED` mit **einem** Bearer-Token aus
`DDSR_FLOW_REST_TOKEN` (Vergleich mit gleicher Laufzeit). Kein Token konfiguriert → 503 für jede nicht
öffentliche Route. `PUBLIC` nur ausdrücklich, mit Warnung der Prüfung. Keine Interna in Antworten,
kein CORS. `GET /rest/openapi.json` braucht ebenfalls das Token.

**OpenAPI 3.1** (`GET /rest/openapi.json`): Pfade, Parameter, `requestBody` aus der Eingabeklasse,
Antworten aus den „Antwort“-Ereignissen, die von der Anfrage aus erreichbar sind (über Drähte und
Randereignisse), dazu 400/401/500/504; Schemas aus den EClasses (Attribute nach Typ, Containments
als `$ref`, `required`, `additionalProperties: false`); Sicherheitsschema `bearer`.

## 7. Die drei Flows

`packages/engine-relational/example/service/` (XMI + `.flowdi`, links nach rechts; `try.sh`, `README.md`):

Jeder Flow hat einen ORM-Mapping-Knoten „Shop-Mapping“ (`shop.orm.xmi`, Datenbank `shop`), dessen
Mapping-Draht in den Eingang „Mapping“ jeder DB-Box geht (§5). Eine DB-Box je Klasse.

1. **`shop-bestellung-anlegen`** (sichtbarer Datenfluss seit 05.12., ohne Datenassoziationen und ohne
   Script „Bestellung bauen“):

   ```
                                              ┌▶ Holen kunde     ─▶ Kunde.read     ─┐ Kunde
   Anfrage ─▶ Maske→Domäne ─▶ gültig? ─▶ Fork ─┼▶ Holen lieferant ─▶ Lieferant.read ─┤ Lieferant
                                │ nein          ├▶ Holen besteller ─▶ Besteller.read ─┤ Besteller ─▶ Join ─┐
                                ▼ 400           └────────────────────────────────────┘ Anfrage           │
   ┌────────────────────────────────────────────────────────────────────────────────────────────────────┘
   └▶ Neu: Bestellung ─▶ Bestellung.create ─▶ Summe ─▶ Domäne→Maske ─▶ 201
      (Fehlerausgänge: Kunde.read → 404, Lieferant.read / Besteller.read → 422, Bestellung.create → 409)
   ```

   Anfrage POST → Maske→Domäne (`BestellAnfrage`, ergibt eine `Bestellung` mit Stubs für Kunde,
   Lieferant, Besteller) → Weiche „Positionen gültig?“ (leer oder Menge ≤ 0 → 400 `InvalidOrder`) →
   **Fork** in vier Zweige. Drei Zweige: **„Holen“** (`ops:GetTask`, getypter Pfad `kunde.kundennummer`
   → `string`, `lieferant.lieferantenId` → `int`, `besteller.personalnummer` → `int`) → READ-Port der
   Box (FIRST, Bedingung `kundennummer = :kundennummer` usw.: der einzelne Wert ist der Parameter) → Join.
   Der vierte Zweig trägt die Anfrage selbst zum Join. Die eingehenden Drähte des **Joins** (BARRIER)
   haben Namen: `kunde`, `lieferant`, `besteller`, `anfrage` (benannte Eingänge,
   `wires-and-messaging.md` §10.1). Der Join gibt darum das Objekt `{kunde, lieferant, besteller,
   anfrage}`; der Editor zeigt den Typ `{kunde: Kunde, lieferant: Lieferant, besteller: Besteller,
   anfrage: any}` (die Masken-Aufgabe gibt `any`) und die Namen an den Drähten. **„Neu: Bestellung“**
   (`ops:NewTask`, Klasse `Bestellung`) setzt die Felder mit **Pfaden** über dieses Objekt (Sprache
   „Pfad“, im Editor getypt): `kunde ← kunde`, `lieferant ← lieferant`, `besteller ← besteller`
   (Referenzen auf die gelesenen Objekte; „Neu“ setzt seit 05.12. auch Querverweise), `lieferadresse ←
   anfrage.lieferadresse`, `positionen ← anfrage.positionen`; mit JavaScript: `status = 'OFFEN'`,
   `datum = new Date().toISOString()`, `nummer = 0` (Pflicht-Feature; 0 heißt: die Datenbank vergibt die
   Nummer, IDENTITY). → `Bestellung.CREATE` (die
   Fremdschlüssel aus den Referenzen; die gelesenen Objekte werden nicht neu geschrieben; die
   Lieferadresse ist eine neue `Adresse` mit Ersatzschlüssel) → Summe → Domäne→Maske
   (`BestellBestaetigung`) → 201. Fehlerausgänge der Ports: `Kunde.READ` → 404, `Lieferant.READ` und
   `Besteller.READ` → je eine Antwort 422, `Bestellung.CREATE` → 409. Ein Fehler in einem Zweig
   beantwortet die Anfrage; die Tokens derselben Anfrage, die am Join warten, enden (Fall je Anfrage,
   `wires-and-messaging.md` §10). Layout: Zweige übereinander, der Anfrage-Zweig unten um die Boxen
   herum zum Join; die Mapping-Drähte laufen von oben über eine senkrechte Linie zu den drei Boxen
   (sie kreuzen nur die Drähte Holen → read von Kunde und Lieferant).
2. **`shop-bestellung-lesen`**: Anfrage GET `{nummer}` → Box **Bestellung** (`Bestellung.READ`,
   `nummer = :nummer`, `fetch` kunde, FIRST) → Summe → Domäne→Maske (`BestellUebersicht`) → 200.
   Keine Bestellung: Fehlerausgang von `Bestellung.READ` → 404 (seit 05.12.; vorher Weiche auf `null`).
3. **`shop-lieferant-bestellungen`**: Anfrage GET `{id}`, `seit` → **Fork**: Box **Lieferant**
   (`Lieferant.READ`, `lieferantenId = :id`, FIRST; NotFound → 404) → Join; der zweite Zweig trägt die
   Anfrage zum Join. Die Eingänge des Joins heißen `lieferant` und `anfrage`; der Join gibt
   `{lieferant, anfrage}` → **„Holen anfrage“** (Pfad `anfrage`: der Wert dieses Eingangs) → Box **Bestellung**
   (`Bestellung.READ`: `lieferant = :id and datum >= :seit? and status <> 'GELIEFERT'`, `fetch`
   lieferadresse, nach Datum) → Domäne→Maske (`BestellungFuerLieferant`, Liste) → 200. Keine
   Datenassoziationen mehr (vorher `anfrage = payload` an Lieferant und `payload = msg.anfrage` an Bestellung).

Testdaten `shop.seed.sql`: 3 Kunden mit 4 Adressen, 2 Lieferanten, 2 Besteller, 2 Bestellungen (1000
bestätigt, 1001 geliefert). Tests: `engine-relational/test/database.test.ts` (temporäre SQLite-Datei:
Schema, Schreiben, Zurücklesen gleich, Upsert, erzeugte Nummer, Constraint mit Rollback, Bedingungen,
Seed), `masks.test.ts`, `flow.test.ts`, `engine-rest/test/rest.test.ts`,
`server/test/shop-service.test.ts` (die Aufrufe von `try.sh` gegen einen Server mit leerem Datenordner;
sieben gleichzeitige POSTs: jede Antwort passt zu ihrer Anfrage, danach wartet kein Token am Join).

## 8. Offen

- **DDSR statt REST:** der Vertrag als DDSR-Provider (Flavor REST/MQTT, `restDispatcher`), Eintrag im
  Broker-Katalog; die Routen hier sind die freie Variante.
- **PostgreSQL** (und andere Backends): `SqlConnection` ist eine Schnittstelle, die SQL ist aber SQLite
  (`ON CONFLICT`, keine Schemanamen, `lastInsertRowid`); SEQUENCE wird in SQLite abgelehnt.
- **Masken-Editor:** keine eigene Form; Masken und REST-Definitionen nur als XMI bzw. generisches Formular.
- **Migrationen:** nur `CREATE TABLE IF NOT EXISTS`; eine geänderte Spalte braucht eine neue Datei.
- Optimistisches Sperren (`version`) wird nur geschrieben, nicht geprüft; kein Update/Löschen über
  REST; Objekte mit Ersatzschlüssel tragen ihren Schlüssel nicht (ein gelesenes, nicht enthaltenes
  Objekt mit Ersatzschlüssel gälte beim Zurückschreiben als neu).
- Abfragen: kein ODER, keine Vererbung, `fetch` nur eine Ebene, keine Join-Tabellen (n:m).
- REST: ein Token ohne Rollen; keine Ratenbegrenzung; Antwort-Typ wird nicht gegen `outputClass`
  geprüft; eine Route mit Rumpf hat keine Parameter. (Erledigt 05.12.: Antwort nach Fork/Join;
  jede Anfrage ist ein Fall der Engine, ein Join paart nur Tokens derselben Anfrage, eine Fehler-Antwort
  beendet die wartenden Tokens der Anfrage, 500 erst, wenn alle Tokens ohne Antwort endeten;
  `wires-and-messaging.md` §10.)
- Typen der Drähte: die Ports der DB-Box sind getypt (die Klasse der Box, nur im Editor); die alten
  Aufgaben und die Masken-Aufgaben geben `any`. Die Engine prüft die Typen der Ports nicht. Darum ist
  der Anfrage-Zweig am Join `any` (`{…, anfrage: any}`), und „Holen“ ist nur über die
  `feature`-Verweise seines Pfads getypt.
- Fork/Join (05.12., benannte Eingänge): in „Neu: Bestellung“ sind `kunde`, `lieferant`, `besteller`
  getypt geprüft (Typ des Join-Eingangs gegen das Merkmal). `anfrage.lieferadresse` und
  `anfrage.positionen` prüft der Editor nicht (der Anfrage-Zweig ist `any`); ebenso keine Schritte in
  eine Klasse einer DB-Box (`kunde.kundennummer`: die Box kennt nur den Namen ihrer Klasse, nicht den
  Classifier). `status`, `datum`, `nummer` bleiben JavaScript ohne Typprüfung. `nummer = 0` ist ein Feld, weil `nummer` Pflicht ist (0 = die Datenbank vergibt). Beim ersten Deploy
  meldet der Server für „Neu“ eine Warnung „package … not loaded“ (das Paket `shop` lädt erst das
  Mapping beim Compile); ohne Paket gibt „Neu“ ein Objekt nur aus seinen Feldern, ohne Prüfung (für
  diesen Flow dasselbe Ergebnis, alle nötigen Features haben ein Feld).
- DB-Box: der Fehlerausgang eines Ports nimmt **jeden** Fehler des Ports (vorher filterte
  `errorCode="NotFound"` am Exception-Ausgang; z. B. `Unavailable` bei `Kunde.READ` gibt jetzt 404
  statt `unhandled`); `UPDATE` löscht
  entfernte enthaltene Objekte nicht (kein Orphan-Removal); die Prüfung der Klasse im Server braucht
  den Deploy (das Mapping wird erst dann geladen);
 `FileMappingSource` hält das Mapping nach dem
  ersten Laden (eine geänderte Datei braucht einen Neustart).
