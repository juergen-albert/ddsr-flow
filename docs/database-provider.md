# Datenbank als DDSR-Provider (Weg 2) – Entwurf 1, 2026-11-19

Wartet auf die Freigabe durch Markus. Nichts davon ist gebaut.

## 1. Ziel

Eine relationale Datenbank (zuerst PostgreSQL/TimescaleDB) wird über DDSR erreichbar, wie ein Matter-Gerät oder ein Shelly. Eine **Runtime in Java** (`db-runtime`) liest eine Konfiguration und macht aus jeder freigegebenen Entity einen DDSR-Vertrag. Sie meldet die Verträge am Broker an und führt die Aufrufe über JDBC aus.

Ein Flow nutzt die Datenbank dann mit den Mitteln, die es schon gibt: `DdsrInstanceSource`, `InstanceBox`, Get/Set, Typprüfung, Ausnahme-Ausgang, Live-Ansicht. Node-RED (`ddsr-call`) und andere DDSR-Verbraucher bekommen sie ebenso. **In ddsr-flow braucht es keinen Sonderweg**, nur die offenen Punkte in §9.

Nicht Ziel: Transaktionen über mehrere Aufrufe, ein allgemeiner SQL-Editor, Schemamigration.

## 2. Bausteine

| Baustein | Herkunft | Aufgabe |
|---|---|---|
| JDBC-DataSource | daanse `daanse.jdbc.datasource.<driver>` (wie Data Atlas `JdbcDataSource`, Modus MATERIALIZE oder BIND) | Verbindungspool |
| Mapping | fennec persistence `eorm` (`EntityMappings`), wie `JPADataInput.persistenceConfig` in Data Atlas | Tabelle ↔ EClass, Spalte ↔ Feature, Primärschlüssel |
| Persistenz | EclipseLink (JPA) über das eorm-Mapping | lesen **und schreiben** von EObjects |
| Payload-Modell | das EPackage der Entities | Typ der Werte; am Vertrag gepinnt (`<models nsURI fingerprint>`, DDSR #256) |
| DDSR-Client | wie die anderen Runtimes | Verträge und Implementierungen anmelden, REST-API, MQTT für BROADCAST |

Data Atlas hat Mapping und DataSource schon. Es liest aber nur (`ReadRepository`). §8 sagt, wo die Runtime leben kann.

## 3. Konfiguration (Modell)

Eigenes kleines Modell `urn:fennec:db-runtime:config:1.0`, eine Datei pro Runtime:

```
DbRuntimeConfiguration
  alias: EString                 -- Teil der Vertragsnamen: db.<alias>.<Entity>; Teil der Implementierungs-ID
  dataSource: JdbcDataSource     -- aus Data Atlas configuration.ecore (wiederverwendet, nicht kopiert)
  mappings: EntityMappings       -- eorm
  entities: ExposedEntity[*]
ExposedEntity
  eClass: EClass                 -- die Entity (muss im Mapping stehen)
  operations: DbOperation[*]     -- QUERY, GET, INSERT, SAVE, DELETE, CHANGES (Freigabe pro Entity)
  changeDetection: ChangeDetection = NONE   -- NONE | NOTIFY | POLL
  changeColumn: EString          -- POLL: die Spalte mit der Änderungszeit
  pollInterval: EString          -- POLL: ISO-8601, Standard PT5S
  maxRows: EInt = 1000           -- Obergrenze für query
```

Nur die Entities in `entities` werden sichtbar. Schreibende Operationen gibt es nur, wenn sie freigegeben sind. Eine Verlaufstabelle bekommt z. B. nur `INSERT` und `QUERY`.

## 4. Verträge

**Ein Vertrag pro Entity:** `db.<alias>.<Entity>`, Version aus dem EPackage. Beispiel `db.history.Measurement@1.0.0`.

**Eine Implementierung pro Datenbank und Entity**, nicht pro Zeile: Implementierungs-ID `db:<alias>`. Begründung: Ein Broker mit einer Implementierung pro Zeile wächst mit den Daten. Bei einer Verlaufstabelle wären das Millionen. Zeilen sind **Werte** (Payload), keine Instanzen.

Ausnahme für später (§10): kleine Stammdaten-Tabellen (Räume, Geräte-Zuordnungen) könnten jede Zeile als eigene Instanz zeigen (`rowsAsInstances`). Dann füllt eine Instanzquelle Boxen mit Zeilen.

### Operationen

`E` ist die Entity-Klasse, `K` der Typ ihres Primärschlüssels.

| Operation | Parameter | Rückgabe | Delivery | Ausnahmen |
|---|---|---|---|---|
| `query` | `request: QueryRequest` | `E[*]` | VALUE | `InvalidQuery`, `Unavailable` |
| `get` | `id: K` | `E` | VALUE | `NotFound`, `Unavailable` |
| `insert` | `value: E` | – | NONE | (keine Antwort; Fehler nur im Log der Runtime) |
| `save` | `value: E` | `E` (wie gespeichert, mit generierten Werten) | VALUE | `Constraint`, `Unavailable` |
| `delete` | `id: K` | – | VALUE | `NotFound`, `Constraint` |
| `changes` | – | `Change[*]` | BROADCAST | – |

- `insert` ist für Massendaten (Verlauf): Der Aufrufer wartet nicht. `save` meldet zurück und wirft Ausnahmen, die der Ausnahme-Ausgang einer Box sieht.
- `changes` gibt es nur bei `changeDetection` ≠ NONE.
- Die Typen `QueryRequest`, `Change` und die Ausnahmen stehen in einem gemeinsamen Paket `urn:fennec:db:1.0` (§5). Es ist ebenfalls am Vertrag gepinnt.

### Flavors

- REST: `POST /db/<alias>/<Entity>/query`, `GET …/<id>`, `POST …` (insert, save), `DELETE …/<id>`.
- MQTT für `changes` (BROADCAST, wie Zigbee `actions`): Topic `ddsr/rpc/db/<alias>/<Entity>/changes`. Als Fallback REST-SSE, wie der Broker es für Matter macht.

## 5. Gemeinsames Paket `urn:fennec:db:1.0`

```
QueryRequest
  conditions: Condition[*]      -- verbunden mit UND
  orderBy: EString              -- Feature-Name
  descending: EBoolean
  limit: EInt                   -- ≤ maxRows
  offset: EInt
Condition
  feature: EString              -- Feature der Entity (nicht Spalte: das Mapping übersetzt)
  op: ConditionOp               -- EQ NE LT LE GT GE LIKE IN IS_NULL
  value: EJavaObject            -- IN: Liste
Change
  kind: ChangeKind              -- INSERTED UPDATED DELETED
  id: EString                   -- Primärschlüssel als Text
  value: EObject                -- die Zeile nach der Änderung (DELETED: leer)
  at: EDate
Ausnahmen (ServiceException.type): NotFound, Constraint, InvalidQuery, Unavailable
```

Die Runtime prüft `feature` gegen die EClass. Ein unbekanntes Feature ergibt `InvalidQuery`. SQL kommt nie vom Aufrufer, die Runtime erzeugt es aus Mapping und Bedingungen über JPA Criteria. Damit gibt es keine SQL-Injektion.

Später möglich: OCL als Filter (`ServiceOperation.preconditions` kennt OCL schon), übersetzt in Criteria. Das kommt nicht in Phase 1.

## 6. Änderungen erkennen

| Art | Wie | Wann |
|---|---|---|
| NOTIFY | Die Runtime legt pro Tabelle einen Trigger an, der `pg_notify('db_<alias>_<table>', id)` ruft. Sie hört mit `LISTEN` mit und liest die Zeile nach. | eigene Schemata, PostgreSQL |
| POLL | `SELECT … WHERE changeColumn > letzte Zeit`, alle `pollInterval` | fremde Schemata ohne Trigger-Recht (z. B. SensiNact-Verlauf) |
| NONE | kein `changes` | reine Verlaufstabellen, die nur geschrieben werden |

Gelöschte Zeilen sieht nur NOTIFY.

## 7. Beispiel: Belegung protokollieren (`melder-licht`)

Entity `Measurement` in einer TimescaleDB-Hypertable:

```
Measurement (urn:example:history:1.0)
  id: ELong (generiert)
  time: EDate
  source: EString      -- Implementierungs-ID, z. B. matter:1/2
  resource: EString    -- z. B. occupancy.occupied
  value: EString       -- als Text; numerische Werte zusätzlich in valueNum
  valueNum: EDouble
```

Konfiguration: `alias = history`, `Measurement` mit `INSERT` und `QUERY`, `changeDetection = NONE`.

Im Flow sieht das so aus:
- Instanzquelle `db.history.Measurement` → Box „History“ mit dem Eingang `insert(value)`.
- Den Wert baut ein Knoten aus `stateChanges` des Melders: Zeit, Quelle, Ressource, Wert (siehe §9, Punkt 1).
- Eine zweite Box mit `query` liest z. B. die letzten 24 h für eine Auswertung.

## 8. Wo die Runtime lebt (Entscheidung offen)

| Variante | Für | Gegen |
|---|---|---|
| **A: eigenes Repo `db-runtime`**, nutzt Data-Atlas-Bundles (`configuration.model`, `datasource`) und fennec persistence als Abhängigkeiten | frei vom Data-Atlas-Grundsatz „nur lesen“; klein | zweite Stelle mit Mapping-Konfiguration |
| **B: Modul in Data Atlas** (`output.ddsr` + schreibbare `input.jpa`) | eine Konfiguration für REST, OData und DDSR | ändert ein fremdes Projekt; das Schreiben muss mit dem Data-Atlas-Team geklärt werden |

Empfehlung: zuerst **A** als Prototyp. Wenn er sich bewährt, mit dem Data-Atlas-Team über **B** sprechen.

Betrieb: ein Container `db-runtime` und ein Container `timescaledb` auf dem Pi. Das ist eine neue Änderung am Pi und braucht eine Freigabe. Für Phase 1 geht es auch lokal mit Docker auf dem Laptop. Die angemeldete Adresse muss vom Verbraucher aus erreichbar sein (siehe 19.11.: VLAN 50 ist vom Laptop aus nicht erreichbar).

## 9. Was ddsr-flow dafür braucht

1. **Ein Objekt der Klasse `Measurement` bauen.** Set kopiert nur einen vorhandenen Wert. Es fehlt ein Knoten „Neu“ (Klasse wählen, Felder aus Pfaden oder Ausdrücken), oder der Cast-Knoten nimmt ein Objekt-Literal an. Ohne ihn geht es nur, wenn `insert` einzelne Parameter hat. Entscheidung: Knoten „Neu“ im Bundle operators, modellgetrieben über die EClass (Formular aus den Features).
2. **Payload-Modell im Editor:** Der Pi-Broker hat noch kein `GET /models`. Bis dahin kommt das EPackage über `DDSR_FLOW_MODELS` lokal.
3. **Ausnahmen:** `ServiceException`-Typen laufen schon über den Ausnahme-Ausgang einer Box (`kind`, `message`). Nichts Neues nötig.
4. **Delivery NONE an einem Box-Eingang:** gibt es schon (ein Aufruf ist fertig, wenn er gesendet ist).

## 10. Phasen

| Phase | Inhalt | Prüfung |
|---|---|---|
| 1 | `db-runtime` lokal (Docker), PostgreSQL/TimescaleDB, eine Entity `Measurement`, `insert` und `query` über REST, Anmeldung am Broker | `melder-licht` schreibt jede Belegung; `query` liefert sie zurück |
| 2 | `get`, `save`, `delete`, Ausnahmen; Knoten „Neu“ in ddsr-flow | Ausnahme-Ausgang bei Constraint-Fehler |
| 3 | `changes` mit NOTIFY und POLL über MQTT | eine Box reagiert auf eine geänderte Zeile |
| 4 | Pi-Betrieb (Freigabe), `rowsAsInstances` für Stammdaten, Entscheidung A/B | |

## 11. Offene Fragen an Markus

1. Variante A (eigenes Repo) oder gleich B (Data Atlas)?
2. Zuerst nur PostgreSQL/TimescaleDB, oder auch H2 (eingebettet, ohne eigenen DB-Container)?
3. Knoten „Neu“ (§9.1) in ddsr-flow bauen, unabhängig von der Datenbank?
4. Sicherheit: Reicht für Phase 1 eine Datenbank-Benutzerin pro Runtime, oder sollen die DDSR-`security`-Angaben pro Operation schon greifen?
