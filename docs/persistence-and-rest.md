# Persistenz und REST-Schnittstellen (Konzept, Entwurf 1, 2026-11-26)

Wartet auf Freigabe durch Markus. Noch nichts davon ist gebaut.

Ziel: Ein Flow soll (A) **Objekte eines Domänenmodells speichern, suchen, ändern und löschen**,
(B1) **fremde REST-APIs aufrufen** und (B2) **selbst REST-Endpunkte anbieten**. Werte bleiben dabei
typisiert (EObjects der Klassen aus den Modellquellen), wie auf jedem anderen Draht.

Grundlage: Erkundung der Repositories von [eclipse-fennec](https://github.com/eclipse-fennec) am
26.11. (README, Ecore-Modelle und Doku per `gh api`, nichts geklont) und der lokalen Projekte in
`~/dev2` (nur gelesen).

## 0. Kurzfassung

- **Fennec hat fast alles schon – aber in Java/OSGi.** Persistenz (`emf.persistence-jpa`: JPA und
  MongoDB, neutrales Abfrage-Modell, Repository-API), REST-Server aus einem Bindungsmodell
  (`emf.jakarta.rest`), OpenAPI-Client mit EObjects (`emf.util`), OData-Server (`emf.odata`),
  Codecs (`emf.codec`). In TypeScript gibt es nur `@emfts/core`, den JSON-Schema-Codec und den
  DDSR-Client (`restDispatcher`).
- **Vorschlag:** zwei neue Bündel, **`@ddsr-flow/engine-rest`** und
  **`@ddsr-flow/engine-persistence`**, in TypeScript im Flow-Server. Sie übernehmen die **Modelle
  und Konventionen** von Fennec (Anfrage als ein EObject mit `in`-Annotation, `Secured`/`access`,
  Abfrage-IR aus `expression.ecore`/`query.ecore`, Repository-Operationen), nicht den Java-Code.
- **Persistenz auf dem Pi:** eingebettet im Flow-Server (zuerst Datei, dann SQLite über das in Node
  eingebaute `node:sqlite`, keine npm-Abhängigkeit). Große oder gemeinsame Daten (Verlauf,
  TimescaleDB) über die schon begonnene `db-runtime` (DDSR, `database-provider.md`) oder einen
  Fennec-Dienst über OData auf einem stärkeren Rechner – als austauschbare Backends desselben
  Elements.
- **Erster Schritt:** Speichern und Abfragen in einer Datei-Ablage plus eine eingehende Route mit
  Antwort. Beispiel: jede Belegung des Melders speichern, `GET /rest/protokoll/belegung` liefert die
  letzten 24 h.

## 1. Ausgangslage in ddsr-flow

| Was | Stand | Bezug |
|---|---|---|
| Werte auf Drähten | JSON; ein EObject als EMF-JSON mit `"eClass": "nsURI#//Name"` | `codecs.md`, `engine-spi.md` §3.7 |
| Objekt bauen | Knoten „Neu“ (`ops:NewTask`), Holen/Setzen (`ops:GetTask`/`SetTask`) | `metamodel.md` |
| Typprüfung gegen EClass | Cast (`codecs:CastTask`), Codec `decode(text, classKey)` | `codecs.md` |
| Persistenz-Muster | `FileStateStore` (Dienst `flow.states.store`, eine JSON-Datei je Deploy, entprellt, Temp-Datei + Umbenennen) | `states.md` |
| Datenbank | Weg 2: `db-runtime` (Java, JDBC) als DDSR-Anbieter; Phase 1 lokal fertig (`insert`, `query`, `Measurement`) | `database-provider.md`, `~/dev2/db-runtime` |
| Anbieter-Seite | „Aufruf kommt an“ / „Antwort“ (`DdsrOperationEventDefinition`/`DdsrReplyEventDefinition`) über MQTT, nur im Node-RED-Pfad; über REST offen (`restDispatcher`) | `phase4-results.md`, `status.md` §5 |
| HTTP-Server | express 4.21.2, nur `/api/*` (Editor, Engine), **ohne Anmeldung**, Standard `127.0.0.1` | `packages/server/src/server.ts` |
| Rechte fremder Bündel | `net:<origin>`, `storage:own`, Sandbox | `bundle-store.md` §5 |
| Ausdrücke | OCL (Vorgabe), JavaScript; Rollen VALUE, CONDITION, SELECTOR | `engine-spi.md` §3.6 |

Was fehlt: kein Element ruft HTTP auf, kein Element nimmt HTTP an, kein Element speichert
Domänenobjekte (der Zustandsautomat speichert nur seine eigenen Zustände).

## 2. Bestand: Fennec und lokale Projekte

Alle Fennec-Repositories stehen unter EPL-2.0 (auf GitHub teils als `NOASSERTION` erkannt, README
und `LICENSE` sagen EPL-2.0). Entwicklung auf `snapshot`, Releases auf `main` (Maven Central bzw.
npm `@emfts`). Die alten Repos unter `geckoprojects-org` (`org.gecko.emf.persistence`,
`org.gecko.codec`, `org.gecko.jaxrs.whiteboard`, …) sind seit Oktober 2026 als veraltet markiert und
verweisen auf eclipse-fennec.

### 2.1 Persistenz

| Repo | Sprache | Reife | Inhalt | Für uns |
|---|---|---|---|---|
| [emf.persistence-jpa](https://github.com/eclipse-fennec/emf.persistence-jpa) (Mark Hoffmann, Jürgen Albert) | Java 21, OSGi | aktiv, Releases auf Maven Central, TCK für beide Backends | JPA/EclipseLink **ohne** Entity-Klassen (dynamische Typen aus Ecore), Mapping `eorm.ecore`, **MongoDB**-Backend (BSON über den Codec), Ressourcen `jpa://` und `mongodb://`, **Repository-API** (`ReadRepository`, `WriteRepository`, `PreparedQuery`), **neutrales Abfrage-Modell** (`expression.ecore`, `query.ecore`) mit Übersetzung nach JPQL bzw. Mongo-Filter, Schreib-Befehle (`command.ecore`: Insert/Update/Delete mit `UpdateTemplate`), Brücke OCL ↔ Ausdrucksmodell (`expression.ocl`), Reverse Engineering von Ecore aus einem DB-Schema | **Muster** (Repository-Operationen, Abfrage-IR, ID-Regel) und **entfernter Dienst** (Java) |
| [emf.odata](https://github.com/eclipse-fennec/emf.odata) | Java, OSGi | hoch (OASIS-Konformität 4.0/4.01, 899 ABNF-Tests) | OData-v4-Server für jedes EPackage: `$metadata` (Ecore ↔ CSDL), `$filter`, `$expand`, `$apply`, **Schreiben** (POST/PATCH/PUT/DELETE, ETags), Backends: Speicher/Datei, Fennec-Persistenz (JPA/Mongo) | **entfernter Dienst**: Standardprotokoll, aus TS mit `fetch` erreichbar |
| [data.atlas](https://github.com/eclipse-fennec/data.atlas) | Java, OSGi, Docker-Images | in Arbeit, Images `file-snapshot`/`atlas-snapshot` | Instanzdaten aus Datei/JPA als REST, GeoJSON, OData, OGC Features; Konfiguration als Modell (`configuration.ecore`); **nur lesen** | Muster „CRUD-Ressource aus Konfiguration“ (`RestDataService`: `GET /{path}`, `GET /{path}/{id}`, Seiten) |
| [emf.streaming](https://github.com/eclipse-fennec/emf.streaming) | Java | Inkubation | Änderungsströme (`ChangeSet`, `ChangeEntry`), Projektion auf ein Repository, SensorThings | später: Format für Änderungs-Ereignisse |
| [emf.search](https://github.com/eclipse-fennec/emf.search) | Java | früh | Lucene als Backend/Sekundärindex, spricht dieselbe Abfrage-IR | nicht nötig |
| `~/dev2/db-runtime` | Java (ohne OSGi, JDBC, Jackson) | Phase 1 lokal | DDSR-Anbieter `db.<alias>.<Entity>`, `insert`/`query`, Paket `urn:fennec:db:1.0` (`QueryRequest`, `Condition`) | **schon unser Weg 2**; nutzt Fennec-Persistenz noch nicht |

Wichtige Konventionen aus `emf.persistence-jpa` und `data.atlas`:
- **Identität:** das Attribut mit `iD=true` (`eIDAttribute`), oder mehrere Attribute über die
  Annotation `http://eclipse.org/fennec/persistence/1.0`, Detail `idFeatures="a,b"`; Schlüssel als
  Text `a=…,b=…`.
- **Ehrliche Fähigkeiten:** eine Abfrage läuft im Backend oder wird mit Diagnose abgelehnt, nie still
  im Speicher nachgefiltert.

### 2.2 Abfrage-Modelle

| Modell | nsURI | Inhalt |
|---|---|---|
| `expression.ecore` | `https://eclipse.org/fennec/expression/1.0.0` | `And`, `Or`, `Not`, `Comparison` (EQ … GE), `IsNull`, `Between`, `In`, `StringMatch` (CONTAINS, LIKE, FUZZY), `Exists`/`ForAll`, `PropertyPath`, `ParameterRef`, Literale, Arithmetik, Zeit- und Geo-Funktionen |
| `query.ecore` | `https://eclipse.org/fennec/query/2.0.0` | `Query`: `from`, `predicate`, `orderBy`, `select`, `expand`, `top`, `skip`, `countOnly`, `parameters`; Pipeline (`FilterStage`, `GroupByStage`, `Aggregate` SUM/MIN/MAX/AVG/COUNT) |
| `command.ecore` | `https://eclipse.org/fennec/command/1.0.0` | `InsertCommand`, `UpdateCommand` (`selector` + `UpdateTemplate`: SET/UNSET/ADD/REMOVE/MOVE), `DeleteCommand` |
| `repository-api.ecore` | `https://eclipse.org/fennec/persistence/repository/api/1.0.0` | `getEObject(eClass, id)`, `getAllEObjects`, `count`, `find(query, parameters)`, `prepare`, `save`, `saveAll`, `delete`, `execute(command)` |
| `urn:fennec:db:1.0` (db-runtime) | – | `QueryRequest` (UND-Liste von `Condition` feature/op/value, `orderBy`, `limit`, `offset`) – eine einfache Teilmenge davon |

### 2.3 REST nach außen (Client, B1)

| Repo | Sprache | Inhalt | Für uns |
|---|---|---|---|
| [emf.util](https://github.com/eclipse-fennec/emf.util) `docs/openapi-user-guide.md`, `service-clients.md` | Java | **OpenAPI 3.0/3.1/3.2 → Ecore + aufrufbare Operationen.** `components/schemas` → EPackage; je Operation eine **Anfrage-Klasse** `<Name>Request`, deren Features eine Annotation `in=path\|query\|header\|cookie\|body` tragen (Quelle `http://eclipse.org/fennec/openapi`); Antworttyp aus der ersten 2xx-JSON-Antwort (`responseMany` bei Array). `OpenApiServiceClient.invoke/invokeMany/invokeValue`. Auth je Schema-Name: apiKey, basic, bearer, OAuth2 client_credentials. HTTP ≥ 400 → `HttpStatusException` (`status`, `body`). Ohne `_type` auf der Leitung (reines JSON) | **Muster** für das Aufruf-Element: genau diese Konventionen übernehmen |
| [emf.codec](https://github.com/eclipse-fennec/emf.codec) | Java (Jackson 3) | JSON/BSON/CBOR/YAML, Erweiterungen `jsonschema`, `openapi` (Modell `oas`) | Muster; Typ-Feld dort `_type`, bei uns `eClass` (§4.6) |
| [emf.ts.codec.jsonschema](https://github.com/eclipse-fennec/emf.ts.codec.jsonschema) (lokal `~/dev2/EMFTs/emfts-codec-jsonschema`) | **TypeScript**, npm `@emfts/codec.jsonschema` 0.0.1-next.3 | JSON Schema 2020-12 ↔ EPackage (`$ref`, `allOf`/`anyOf`/`oneOf`, Enums) | **direkt nutzbar** für `components/schemas`; Peer `@emfts/core ^0.1.0` (wir: 0.3.0-next.6) → prüfen; neue Abhängigkeit, braucht Freigabe |
| `ddsr-ts-client` (`@ddsr/flavor-rest`, `@ddsr/client`) | **TypeScript** | `buildRequest`: DDSR-Operation als REST-Aufruf | schon genutzt (über `@ddsr-flow/messaging`) |

Einen OpenAPI-Importer in TypeScript gibt es nicht (Code-Suche in eclipse-fennec: kein Treffer).

### 2.4 REST nach innen (Server, B2)

| Repo | Sprache | Inhalt | Für uns |
|---|---|---|---|
| [emf.jakarta.rest](https://github.com/eclipse-fennec/emf.jakarta.rest) | Java, Jakarta-RS-Whiteboard (Jersey) | **Bindungsmodell `rest.ecore`** (`https://eclipse.org/fennec/rest/1.0.0`): `RestApplication` (`basePath`) → `RestResource` (`path`, `target: EClass`) → `RestMethod` (`httpMethod`, `path`, `operation: EOperation`, `successStatus`, `consumes`/`produces`) → `ParameterBinding` (`source`: QUERY, PATH, HEADER, COOKIE, BODY, PRINCIPAL, MATRIX, FORM, CONTEXT; `defaultValue`). **`Secured`** (`access`: INHERIT/PUBLIC/AUTHENTICATED/DENY, `rolesAllowed`; das genaueste Element entscheidet; 401/403). Antwort-Regeln (200/204, Liste als JSON-Array, 400/404 bei Parameterfehlern, 500, 503). **OpenAPI → Anwendung** (Java und als QVT-O). Repo vom 19.11.2026, sehr neu | **Muster**: Bindungsmodell, Antwort-Regeln, Zugriffsregeln übernehmen |
| `@ddsr/flavor-rest` `restDispatcher` (`~/dev2/emf.services/ddsr-ts-client/packages/ddsr-flavor-rest/src/operation-dispatch.ts:116`) | **TypeScript**, ohne Framework | `(DispatchRequest) → DispatchResult \| undefined`; liest Argumente nach dem `RestFlavor`, prüft Bearer-Token bzw. mTLS **vor** dem Lesen der Argumente, 400 bei fehlendem Pflichtparameter | **direkt nutzbar** für „DDSR-Vertrag über REST anbieten“ (offener Punkt aus Phase 4) |
| [emf.odata](https://github.com/eclipse-fennec/emf.odata), [emf.ogc.features](https://github.com/eclipse-fennec/emf.ogc.features) | Java | Standard-APIs aus Ecore (OData, OGC Features) | nur, wenn ein Java-Dienst läuft |

### 2.5 Modelle ↔ Schnittstellenbeschreibungen

| Richtung | Wo | Sprache |
|---|---|---|
| JSON Schema ↔ Ecore | `emf.ts.codec.jsonschema` | TS ✔ |
| OpenAPI → Ecore + Operationen | `emf.util` (`OpenApiImporter`), `emf.codec` (`oas`) | Java |
| OpenAPI → REST-Anwendung | `emf.jakarta.rest` (`OpenApiRestImporter`, QVT-O) | Java |
| CSDL (OData) ↔ Ecore | `emf.odata` (Java); `~/dev2/EMFTs/emfts-odata` (TS, „early scaffold“, nur Metamodell, nicht auf npm) | Java, TS (früh) |
| WSDL, Protobuf/gRPC → Ecore + Client | `emf.util` | Java |

### 2.6 Weitere lokale Projekte (geprüft, für dieses Thema wenig)

- `~/dev2/EMFTs/emfts-esb-*`: ESB in TS (Routen, Prozessoren, Transporte WebSocket/AMQP/NATS); kein
  HTTP-Transport, keine Persistenz.
- `~/dev2/EMFTs/emfts-flow*`: Vorläufer unserer Engine (Codec JSON, Handler); nichts zu Persistenz/REST.
- `~/dev2/EMFTs/org.gecko.emf`: EMF-OSGi (Java), Grundlage, nicht für uns.
- `~/dev2/emf.odata`, `~/dev2/emf.services`: lokale Stände der GitHub-Repos.

### 2.7 Bewertung

| Thema | Direkt in TS nutzbar | Als Muster | Als entfernter Dienst (Java) |
|---|---|---|---|
| Speichern/Abfragen | – | Repository-API, `query.ecore`/`expression.ecore`, ID-Regel | `emf.odata` über Fennec-Persistenz (JPA/Mongo), `db-runtime` (DDSR) |
| REST aufrufen | `@emfts/codec.jsonschema` (Schemas) | `emf.util` OpenAPI-Client (Anfrage-Klasse, `in`, Auth, Fehler) | – |
| REST anbieten | `restDispatcher` (DDSR über REST) | `emf.jakarta.rest` (`rest.ecore`, `Secured`, Antwort-Regeln), Data Atlas (CRUD-Ressource) | – |
| Abfrage aus OCL | unser `@ddsr-flow/ocl` (Parser) | `expression.ocl` (OCL ↔ IR) | – |

Folge: Die Java-Teile laufen nicht im Node-Server. Wir bauen schmale TS-Teile, die **dieselben
Modelle und Konventionen** nutzen. Dann bleibt ein Flow auch auf einer späteren Java-Engine
ausführbar (`engine-spi.md`: zweite Engine im Fennec-Stack), und die Daten passen zu Fennec-Diensten.

## 3. Bündel `@ddsr-flow/engine-rest`

Aufbau wie `engine-states`: `tsm.json`, `src/tsm.ts`, Handler, `src/editor/`. EPackage
`rest` (nsURI `http://eclipse.org/fennec/flow/rest/1.0`, Präfix `frest`, damit es nicht mit dem
Präfix `rest` des Fennec-Bindungsmodells zusammenstößt), Datei `packages/flow-model/model/rest.ecore`.

### 3.1 Gemeinsame Konvention: die Anfrage ist ein EObject

Wie bei `emf.util`: **eine Anfrage = ein Objekt.** Entweder die Klasse des Rumpfs selbst (nur Rumpf),
oder eine Anfrage-Klasse, deren Features die Annotation `http://eclipse.org/fennec/openapi`,
Detail `in` = `path | query | header | cookie | body` tragen. Damit:
- baut der Knoten „Neu“ (oder ein Formular) die Anfrage, und die Prüfung der Drähte kennt den Typ;
- gilt dieselbe Form für ausgehende Aufrufe (B1) und eingehende Routen (B2);
- passen importierte OpenAPI-Dokumente ohne Umbau (die Java-Seite erzeugt genau diese Klassen).

### 3.2 B1: REST aufrufen – `frest:RestCallTask`

| Klasse | Inhalt |
|---|---|
| `RestApi` (`flow:RootElement`) | `name`; `document` (URL oder Modellquelle eines OpenAPI-Dokuments, optional); `schemas` (nsURI des daraus erzeugten EPackage). Basis-URL und Anmeldedaten **nicht hier**, sondern in der Bindung (§3.5). |
| `RestCallTask` (`flow:Task`) | `api` (→ `RestApi`, optional) + `operationId` **oder** frei: `method` (`HttpMethod`), `path` (Vorlage `/pets/{id}`, Werte aus den `path`-Features der Anfrage oder aus gleichnamigen Feldern des Werts); `requestClass`, `responseClass` (`EObject`, `href="nsURI#//Name"` wie bei Cast/Neu), `responseMany`, `responseFormat` (JSON \| TEXT \| NONE); `timeout` (ISO-8601, Vorgabe: `callTimeout` der Engine); `successStatus` (leer: jede 2xx) |

Verhalten:
- Eingang: der Wert des Tokens ist die Anfrage. Die Engine verteilt die Features nach `in` (ohne
  Annotation: alles in den Rumpf, bei GET/DELETE in die Query). Rumpf als reines JSON (Codec JSON,
  ohne Typ-Feld, §4.6).
- Ausgang (Standard): die Antwort, geprüft gegen `responseClass` (wie Cast: unbekannte Features,
  Typen, Pflichtfelder). Ohne Klasse: untypisiertes JSON, danach ist ein Cast nötig (strenge Typen).
- **Ausnahme-Ausgang** (`sourcePort = exception`, wie die Box): `FlowFailure` Art `http` mit
  `status`, `message`, `body` (gekürzt, z. B. 4 KB). Art `timeout`, `network`, `decode` für die
  anderen Fehler. Ohne Draht am Ausnahme-Ausgang: `ctx.fail` → Exception-Ausgang der Box, aus der das
  Token kam, sonst `unhandled` (wie heute, nie still).
- Kein Wiederholen von Haus aus; `retry` (Anzahl, nur für GET/PUT/DELETE, nur Netz/5xx) als
  Option für später.
- Live-Ansicht: Ereignis `http-called` (Methode, Ursprung, Pfad ohne Query, Status, Dauer). Keine
  Header, keine Rümpfe im Log.

OpenAPI-Import (Editor/Server): `components/schemas` → EPackage über `@emfts/codec.jsonschema`;
je Operation Anfrage-Klasse und Antworttyp wie `emf.util`; das EPackage kommt als **Modellquelle**
in die Ansicht „Modelle“ (dann gibt es die Klassen für „Neu“, Cast und Prüfung). Der Import ist
eigener TS-Code (~300 Zeilen); siehe offene Frage 7.

### 3.3 B2: REST anbieten – Route als Start-Ereignis, Antwort als End-Ereignis

Gleiches Muster wie der DDSR-Anbieter („Aufruf kommt an“ / „Antwort“), aber mit HTTP:

| Klasse | Inhalt |
|---|---|
| `RestRequestEventDefinition` (`flow:EventDefinition`, an einem `StartEvent`) | `method`, `path` (Vorlage `/belegung/{raum}`), `requestClass` (Klasse des Rumpfs oder Anfrage-Klasse mit `in`), `access` (`INHERIT`, `PUBLIC`, `AUTHENTICATED`, `DENY`) und `rolesAllowed` – Bedeutung wie `Secured` in `emf.jakarta.rest`; `timeout` (Vorgabe 30 s) |
| `RestResponseEventDefinition` (`flow:EventDefinition`, an einem `EndEvent`) | `status` (leer: 200 mit Wert, 204 ohne), `responseClass` (Prüfung beim Deploy: der Typ des Drahts passt), `contentType` (Vorgabe `application/json`), `headers` (Name → Ausdruck, optional) |
| `RestApplication` (`flow:RootElement`, optional) | `basePath` (Vorgabe: Name des Deploys), Vorgaben `access`/`rolesAllowed` für alle Routen des Flows |

Verhalten:
- Der Server leitet `/<präfix>/<basePath>/<path>` an die Engine. Reihenfolge: Route suchen → **Zugriff
  prüfen** (401/403, bevor irgendetwas gelesen wird) → Rumpf lesen (Größenlimit) → Anfrage-Objekt
  bauen und gegen `requestClass` prüfen (400 mit kurzer Meldung) → Token von außen
  (`ctx.outside`) mit einem **Antwort-Griff** am Token.
- Das Token erreicht ein End-Ereignis mit `RestResponseEventDefinition`: der Wert geht als Antwort
  zurück. **Endet das Token anders** (Filter, Ende ohne Antwort): 204, wenn der Flow das erlaubt
  (Option `emptyOnEnd`), sonst 500 sofort. **Fehler** (`unhandled`): 500 sofort mit allgemeiner
  Meldung (keine Interna); `FlowFailure` Art `http` mit `status` (z. B. aus einem Skript): dieser
  Status. Zeitlimit: 504.
- Das löst auch den offenen Punkt „Fehler im Flow beantworten den Aufruf erst nach dem Zeitlimit“:
  derselbe Antwort-Mechanismus im Kern (`CoreHost.reply(token, …)`, Griff wandert mit Kopien des
  Tokens, die erste Antwort gewinnt) dient der DDSR-Anbieter-Seite in unserer Engine.
- Mehrere Routen gleicher Methode und gleichen Pfads im selben Deploy: Prüffehler. Zwei Deploys mit
  gleichem `basePath`: das zweite Deploy wird abgelehnt.

**Variante „DDSR-Vertrag über REST“:** Hat ein Flow einen `DdsrProvider` mit REST-Flavor, bedient
der Server ihn mit `restDispatcher` aus `@ddsr/flavor-rest` (Bearer/mTLS kommen dort schon mit).
Vorteil: der Endpunkt steht im Broker-Katalog, Verbraucher finden ihn. Für fremde Aufrufer ohne
DDSR (Webhooks, Apps, Skripte) ist die freie Route (oben) besser.

**CRUD-Ressource aus dem Modell (später):** kein eigenes Element, sondern eine Kurzform im Editor:„Klasse als REST-Ressource anbieten“ legt vier Routen an (`GET` Liste mit
`limit`/`offset`, `GET {id}`, `PUT {id}`, `DELETE {id}`), jeweils mit dem passenden
Persistenz-Element dahinter (§4). So bleibt alles sichtbar und änderbar (Prüfung, Umformung
vor dem Speichern), wie `RestDataService` von Data Atlas, nur als Flow.

**OpenAPI der eigenen Routen:** `GET /<präfix>/<basePath>/openapi.json`, erzeugt aus den Routen und
ihren Klassen (EPackage → JSON Schema mit `@emfts/codec.jsonschema`). Damit kann ein Fennec-Dienst
(`emf.util`) die Routen eines Flows wieder als typisierte Operationen aufrufen.

### 3.4 Server

| Pfad | Zweck |
|---|---|
| `/<präfix>/<basePath>/…` | die Routen der Deploys; Präfix Vorgabe `rest` (wie Data Atlas `/rest{urlContext}`) |
| `GET /api/rest/routes` | alle aktiven Routen (Deploy, Methode, Pfad, Zugriff) für den Editor |
| `GET/PUT /api/secrets` (nur Admin) | Anmeldedaten für ausgehende Aufrufe und Token für eingehende (§6) |

Der Server gibt dem Bündel einen Dienst **`flow.http.routes`** (`mount(deployment, routes, handler)`,
`unmount(deployment)`), wie heute `flow.states.store`. Das Bündel kennt express nicht. Eigener Port
für die Routen (`DDSR_FLOW_REST_PORT`) als Option, damit Editor-API und öffentliche Routen getrennt
erreichbar sind (offene Frage 1).

### 3.5 Bindung (`.flowbind`)

Neues Paket `restbind` (wie `ddsrbind`):
- `RestEndpoint` → `RestApi` oder `RestCallTask`: `baseUrl`, `credential` (Name eines Eintrags im
  Geheimnis-Speicher), `headers` (feste, nicht geheime Header).
- `RestExposure` → `RestApplication`: `listener` (Haupt-Port oder eigener Port), `cors` (Ursprünge,
  Vorgabe: keine).

Geheimnisse stehen **nie** im Flow-Modell und nie in `.flowbind`, nur ihr Name. Ein exportiertes
Flow-Modell verrät also keine Zugangsdaten.

### 3.6 Editor

- Palette Gruppe „REST“: „REST aufrufen“, „Anfrage kommt an“, „Antwort senden“.
- Inspektor „REST aufrufen“: API wählen (aus importierten Dokumenten) → Operation (Liste mit
  Methode und Pfad) → Anfrage-/Antwortklasse sind dann gesetzt; oder frei: Methode, URL-Vorlage,
  Klassen aus den Modellquellen (wie beim Cast).
- „OpenAPI importieren“ in der Ansicht „Modelle“ (URL oder Datei) → Modellquelle + `RestApi`.
- Inspektor „Anfrage kommt an“: Methode, Pfad, Anfrage-Klasse, Zugriff/Rollen; zeigt die volle URL
  und einen Knopf „curl kopieren“.
- Die Formulare für Anfrage-Objekte macht das Formular-Bündel (anderer Strang, `forms-bundle.md`);
  hier nichts Eigenes.

## 4. Bündel `@ddsr-flow/engine-persistence`

EPackage `persistence` (nsURI `http://eclipse.org/fennec/flow/persistence/1.0`, Präfix `pers`).

### 4.1 Metamodell

| Klasse | Inhalt |
|---|---|
| `Store` (`flow:RootElement`) | `name` (logischer Name; mehrere Flows mit gleichem Namen teilen die Ablage, offene Frage 3); `classes` (EClasses, `href`); Backend und Ort **in der Bindung** (§4.4) |
| `SaveTask` (`flow:Task`) | `store`, `mode` (`UPSERT` Vorgabe, `INSERT`, `UPDATE`); Eingang: ein Objekt oder eine Liste; Ausgang: das gespeicherte Objekt (mit erzeugter ID) |
| `LoadTask` (`flow:Task`) | `store`, `classifier`, `id` (`FormalExpression`, Rolle VALUE); `onMissing` (`DROP`, `EXCEPTION`, `NULL`) wie `ops:GetTask` |
| `QueryTask` (`flow:Task`) | `store`, `classifier`, `condition` (`FormalExpression`, **neue Rolle `QUERY`**: `self` = gespeichertes Objekt, `input` = Wert des Tokens; leer: alle), `orderBy` (Pfad), `descending`, `limit` (Pflicht, Vorgabe 100, höchstens `maxRows` der Ablage), `offset` (Ausdruck), `result` (`LIST`: ein Token mit Liste; `EACH`: ein Token je Objekt, `ctx.fork`; `FIRST`; `COUNT`) |
| `DeleteTask` (`flow:Task`) | `store`, `classifier`, `id` **oder** `condition` (QUERY); Ausgang: Anzahl |
| `StoreChangeEventDefinition` (an `StartEvent`) | `store`, `classifier`, `kinds` (`INSERTED`, `UPDATED`, `DELETED`); Wert: `{ kind, id, value, at }` (wie `Change` in `urn:fennec:db:1.0`) |
| später `StoreInstanceSource` (Unterklasse `inst:InstanceSource`) | jedes gespeicherte Objekt einer Klasse als Instanz einer Box (kleine Stammdaten, wie `rowsAsInstances` in `database-provider.md` §10) |

Typen der Drähte: `QueryTask` gibt `Klasse[]` (LIST) bzw. `Klasse` (EACH, FIRST), `int` (COUNT);
`SaveTask` gibt den Eingangstyp weiter; `LoadTask` die Klasse. Fehler (Art `persistence`, Code
`NotFound`, `Constraint`, `InvalidQuery`, `Unavailable` – gleiche Namen wie `db-runtime`) gehen an
den Ausnahme-Ausgang des Elements.

ID: wie Fennec – `eIDAttribute` der Klasse, sonst Annotation
`http://eclipse.org/fennec/persistence/1.0` `idFeatures`. Ohne beides: die Ablage erzeugt eine UUID
und schreibt sie in ein Feld nur, wenn die Klasse eines hat; sonst Prüffehler „Klasse hat keine ID“.

### 4.2 Dienst `flow.persistence.backend`

Schnittstelle nach dem Vorbild von `ReadRepository`/`WriteRepository` (nur, was die Elemente brauchen):

```ts
interface PersistenceBackend {
  capabilities(): Capabilities;                 // welche Ausdrücke, Sortierung, Zählen, Änderungen
  get(cls: string, id: string): Promise<Json | undefined>;
  find(q: Query): Promise<Json[]>;              // q: Fennec query.ecore als JSON (from, predicate, orderBy, top, skip, countOnly)
  count(q: Query): Promise<number>;
  save(cls: string, value: Json, mode: SaveMode): Promise<Json>;
  delete(cls: string, id: string): Promise<boolean>;
  deleteWhere?(q: Query): Promise<number>;
  watch?(cls: string, l: ChangeListener): Closable;
}
```

Eine Ablage (`Store`) bekommt beim Deploy ihr Backend aus der Bindung. Backends sind eigene kleine
Bündel oder Teile des Bündels; der Server gibt die eingebauten (Datei, SQLite).

### 4.3 Abfragen

- Im Editor schreibt man die Bedingung in **OCL** (Vorgabe, wie überall):
  `self.time > input.since and self.resource = 'occupancy.occupied'`.
- Beim Deploy übersetzt das Bündel den OCL-Ausdruck in die **Fennec-Abfrage-IR**
  (`expression.ecore`: `And`, `Or`, `Not`, `Comparison`, `IsNull`, `In`, `StringMatch`,
  `PropertyPath`, Literale; `input.x` wird `ParameterRef`, je Token gebunden). Gleiche Idee wie
  `org.eclipse.fennec.expression.ocl`, aber in TS mit unserem OCL-Parser (`@ddsr-flow/ocl`).
- Was nicht übersetzbar ist (`->exists` über Listen, Operationen, eigene Funktionen): **Prüffehler**
  mit Name des Konstrukts, außer das Backend kann im Speicher auswerten (Datei). Kein stilles
  Nachfiltern (Fennec-Grundsatz).
- JavaScript als Abfragesprache: nur beim Datei-Backend (im Speicher). Kein SQL vom Benutzer, nie.
- Jedes Backend übersetzt die IR: Datei → Auswertung im Speicher; SQLite → `json_extract` mit
  gebundenen Parametern; OData → `$filter`/`$orderby`/`$top`; DDSR `db-runtime` →
  `QueryRequest` (nur UND aus einfachen Vergleichen; mehr → `InvalidQuery` bei der Prüfung).

### 4.4 Backends

| Backend | Wo | Für | Grenzen |
|---|---|---|---|
| **FILE** | `<Datenordner>/persistence/<store>/<Klasse>.json` (EMF-JSON-Liste), alles im Speicher, Schreiben entprellt mit Temp-Datei + Umbenennen (wie `FileStateStore`) | Konfiguration, Stammdaten, kleine Protokolle (bis einige Tausend Objekte) | ganze Datei je Änderung; RAM |
| **SQLITE** | `<Datenordner>/persistence/<store>.sqlite`; eine Tabelle `objects(class, id, data JSON, updated, PRIMARY KEY(class, id))`; Indizes auf `json_extract(data, '$.f')` je nach Abfragen des Deploys; über **`node:sqlite`** (in Node ≥ 22.5 eingebaut, keine npm-Abhängigkeit; lokal mit v22.22.2 geprüft: läuft, mit `ExperimentalWarning`) | Protokolle, Verlauf mittlerer Größe (10⁵–10⁶ Zeilen), Änderungs-Ereignisse aus dem eigenen Schreiben | Schema-los (JSON); SD-Karte (WAL, seltene Syncs); Modul noch „experimentell“ |
| **DDSR** | Vertrag `db.<alias>.<Klasse>` der `db-runtime` (`insert`, `save`, `query`, `get`, `delete`, `changes`) | gemeinsamer Verlauf in PostgreSQL/TimescaleDB, andere Verbraucher (Node-RED, Daanse Board) | Abfragen nur UND-Vergleiche; Runtime muss laufen |
| **ODATA** | ein `emf.odata`-Server (Fennec-Persistenz JPA oder Mongo dahinter) | zentrale Datenhaltung im Fennec-Stack | Java-Dienst auf einem anderen Rechner; Klassen müssen dort bekannt sein |
| später **FENNEC** | Repository-Fassade (`find(query)`, `execute(command)`) über REST, falls Fennec sie anbietet | volle Abfrage-IR ohne Umweg über OData | gibt es heute nicht als REST |

Das Verhältnis zu `database-provider.md`: Die DB-Runtime bleibt Weg 2 und ist **ein Backend** dieses
Bündels. Wer lieber mit Boxen arbeitet (Instanzquelle `db.history.Measurement`), kann das weiter
tun; die Persistenz-Elemente sind die einfachere Form („Speichern“, „Abfragen“) mit einheitlicher
Abfrage für alle Backends.

### 4.5 Editor

- Palette Gruppe „Daten“: „Speichern“, „Laden“, „Abfragen“, „Löschen“, „Bei Änderung“.
- Ansicht „Ablagen“ (wie „Modelle“): Ablage anlegen, Klassen zuordnen, Backend in der Bindung
  wählen; Inhalt ansehen (Tabelle je Klasse, erste 100 Objekte, über `GET /api/persistence/...`,
  nur lesen; Löschen einzelner Objekte nur Admin).
- Inspektor „Abfragen“: Bedingung im Code-Feld (OCL, mit `self` = Klasse der Ablage und `input` = Typ
  des Eingangs), Sortierung (Feature-Auswahl), Grenze, Ergebnisart. Meldung der Prüfung, wenn das
  gewählte Backend die Bedingung nicht kann.

## 5. Persistenz-Optionen im Vergleich

| | Eingebettet im Flow-Server (FILE, SQLITE) | DDSR-Datenbank-Anbieter (`db-runtime`) | Fennec-Dienst (Java: emf.odata + emf.persistence-jpa) |
|---|---|---|---|
| Sprache, Prozess | TS, im selben Node-Prozess | Java-Prozess + PostgreSQL/TimescaleDB | Java/OSGi-Prozess + DB (PostgreSQL, H2, MongoDB) |
| RAM zusätzlich | FILE: Daten im Speicher; SQLITE: wenige MB | JVM (~100–150 MB) + PostgreSQL (~50–100 MB) | OSGi + EclipseLink (~250–400 MB) + DB |
| Abfragen | volle IR (FILE im Speicher), SQLite gut | UND-Vergleiche | volle IR / OData |
| Schreiben | ja | ja (`insert`, später `save`, `delete`) | ja |
| Teilen mit anderen | nur über Routen des Flows (§3.3) | ja, über DDSR (Katalog, Node-RED, Board) | ja, über OData/REST |
| Zeitreihen | mittel (SQLite) | sehr gut (TimescaleDB) | gut (PostgreSQL) |
| Betrieb | nichts Neues | Container, Freigabe nötig (`database-provider.md` §8) | Container, Freigabe nötig |
| Offline-Fähigkeit | ja | ja, wenn lokal | ja, wenn lokal |

**Empfehlung für den Pi (armv7, 920 MB RAM, laut Phase 0 etwa 390 MB frei, seitdem kam der
Container `ddsr-flow` dazu):**

1. **Eingebettet** ist die Vorgabe: FILE sofort, SQLITE als zweiter Schritt. Kein neuer Container,
   kein neuer Prozess, keine neue npm-Abhängigkeit. Zu prüfen: Node-Version im Image
   `ddsr-flow-runtime` (`node:sqlite` ab 22.5, ohne Schalter ab 22.13).
2. **Kein Fennec-Java-Dienst auf dem Pi.** Zu viel RAM neben Broker, Matter-Runtime, Node-RED und
   Flow-Server. **MongoDB geht auf armv7 gar nicht** (MongoDB braucht 64-Bit-ARM). Ein Fennec-Dienst
   gehört auf einen stärkeren Rechner und wird über das Backend ODATA erreicht.
3. **`db-runtime` mit TimescaleDB** für den langen Verlauf ebenfalls besser auf einem stärkeren
   Rechner; auf dem Pi nur mit Freigabe und nach einer Messung (ob es ein TimescaleDB-Image für
   armv7 gibt, ist offen).

## 6. Sicherheit

**Eingehende Routen (B2):**
- Der Server hat heute keine Anmeldung und hört auf `127.0.0.1` (Pi: im Container). **Ohne
  Anmeldung gibt es keine Route außer `PUBLIC`, und `PUBLIC` nur nach ausdrücklicher Wahl im
  Inspektor (Warnung der Prüfung).** Vorgabe einer Route: `AUTHENTICATED`.
- Anmeldung, Stufe 1: **API-Token** (Bearer), vom Admin angelegt, mit Rollen; der Server speichert nur
  einen Hash (`/data/secrets/tokens.json`). Stufe 2: Token des DDSR-Brokers (Modus `bearer`) bzw.
  OIDC – gleiche Frage wie beim Admin-Schutz des Bündel-Shops (`bundle-store.md` §9), eine Lösung
  für beide.
- Prüfung des Zugriffs **vor** dem Lesen des Rumpfs (wie `restDispatcher` und `emf.jakarta.rest`).
- Grenzen: Rumpfgröße (Vorgabe 256 KB), Zeitlimit je Anfrage, gleichzeitige Anfragen je Route
  (Postfach-Regeln der Engine, `concurrency`), einfache Ratenbegrenzung je Token.
- Eingaben: Prüfung gegen die Anfrage-Klasse (unbekannte Felder abgelehnt, Typen, Pflichtfelder).
  Antworten bei Fehlern ohne Interna (kein Stack, keine Pfade).
- CORS aus; nur in der Bindung je Route freischaltbar. Eigener Port für Routen als Option (Editor-API
  und öffentliche Routen getrennt erreichbar, z. B. nur Routen-Port ins LAN).

**Ausgehende Aufrufe (B1):**
- Das Recht **`net:<origin>`** (`bundle-store.md` §5.1) passt für fremde Bündel. Beim Bündel
  `engine-rest` kommen die Ziele aber aus den **Flow-Modellen**. Deshalb zusätzlich eine
  **Freigabeliste der Ursprünge im Server** (`/data/net-allow.json`, Admin): ein `RestCallTask` mit
  einem nicht freigegebenen Ursprung ist ein Prüffehler beim Deploy. Läuft `engine-rest` später als
  fremdes Bündel in der Sandbox, prüft die `fetch`-Hülle zusätzlich `net:`.
- Schutz vor SSRF: Ziele auf `127.0.0.0/8`, `::1`, `169.254.0.0/16` und die Ports des Pi (Broker,
  Editor) nur nach ausdrücklicher Freigabe; Weiterleitungen (3xx) nur innerhalb freigegebener
  Ursprünge.
- Anmeldedaten im Geheimnis-Speicher (`/data/secrets/credentials.json`, Rechte `0600`), Arten wie
  `emf.util`: `apiKey`, `basic`, `bearer`, `clientCredentials` (Token abholen und bis kurz vor Ablauf
  zwischenspeichern). Nie im Log, nie in der Live-Ansicht, nie im Modell.

**Persistenz:**
- Daten unter `<Datenordner>/persistence` (eigener Ordner wie `storage:own`). Abfragen nur über die
  IR mit gebundenen Parametern: keine SQL-Injektion. Zugang zu entfernten Backends über den
  Geheimnis-Speicher (DDSR: eine Datenbank-Benutzerin bzw. ein -Benutzer je Runtime, wie entschieden).
- Löschen eines Flows löscht die Ablage nicht (sie kann geteilt sein); eigener Admin-Knopf.

## 7. Schritte

| Schritt | Inhalt | Prüfung |
|---|---|---|
| **1 (Durchstich)** | `engine-persistence` mit Backend FILE: `Store`, `SaveTask`, `QueryTask` (OCL → IR → Auswertung im Speicher, `LIST`). `engine-rest` nur eingehend: `RestRequestEventDefinition` (nur GET, Query-Parameter), `RestResponseEventDefinition`, Antwort-Griff im Kern, Dienst `flow.http.routes`, Zugriff `AUTHENTICATED` mit **einem** Token aus der Umgebung (`DDSR_FLOW_REST_TOKEN`). Keine neue Abhängigkeit. | Beispiel **„Belegungsprotokoll“**: Melder `stateChanges` → Neu(`Measurement`) → Speichern; `GET /rest/protokoll/belegung?since=…` → Abfragen → Antwort JSON. Engine-Test mit virtueller Zeit, Server-Test über HTTP (401 ohne Token, 200 mit), Neustart behält die Daten. Nur lokal, nicht am Pi. |
| 2 | REST aufrufen, frei (Methode, URL-Vorlage, Klassen), Ausnahme-Ausgang, Freigabeliste der Ursprünge, Geheimnis-Speicher (`apiKey`, `basic`, `bearer`) | Aufruf gegen einen lokalen Test-Server; 4xx/5xx/Zeitlimit am Ausnahme-Ausgang |
| 3 | Backend SQLITE (`node:sqlite`), `LoadTask`, `DeleteTask`, `StoreChangeEventDefinition`, Ansicht „Ablagen“ | 10⁵ Objekte, Abfrage mit Index; Änderungs-Ereignis startet einen Flow |
| 4 | OpenAPI-Import (TS, Schemas über `@emfts/codec.jsonschema` – nach Freigabe der Abhängigkeit), Anfrage-Klassen mit `in`, `clientCredentials` | Petstore-Dokument wie in `emf.util`: gleiche Klassen und Annotationen |
| 5 | Routen: POST/PUT/DELETE mit Rumpf-Klasse, Token-Verwaltung mit Rollen, eigener Port, `openapi.json` der Routen, Kurzform „Klasse als REST-Ressource“ | Flow-Routen mit `emf.util` (Java) aufrufen |
| 6 | Backends DDSR (`db-runtime`) und ODATA (`emf.odata`); DDSR-Vertrag über REST mit `restDispatcher` | `melder-licht` schreibt über dieselben Elemente in TimescaleDB |

## 8. Offene Fragen an Markus

1. **Wo hören die Routen?** Gleicher Port 1890 mit Präfix `/rest`, oder eigener Port? Sollen sie
   nur im LAN erreichbar sein oder auch von außen (dann TLS, Reverse-Proxy)?
2. **Anmeldung:** eigene API-Token im Flow-Server (Stufe 1), oder gleich Token des DDSR-Brokers bzw.
   OIDC? Eine Lösung auch für den Admin-Schutz des Bündel-Shops?
3. **Ablagen:** je Deploy getrennt oder von mehreren Flows geteilt (gleicher `Store.name`)? Wer darf
   Daten im Editor ansehen und löschen?
4. **SQLite auf dem Pi:** in Ordnung, obwohl `node:sqlite` noch als experimentell gilt? Welche
   Node-Version hat das Image `ddsr-flow-runtime`?
5. **Fennec-Dienst:** Ist ein Java-Dienst (emf.odata mit Fennec-Persistenz) auf einem anderen
   Rechner geplant? Dann bekommt das Backend ODATA Vorrang vor DDSR.
6. **Verhältnis zur `db-runtime`:** Persistenz-Elemente als einheitliche Form für alle Backends (DDSR
   ist eines davon), oder Datenbank nur über Boxen wie in `database-provider.md`?
7. **OpenAPI in TypeScript:** eigenen kleinen Importer in ddsr-flow bauen (mit `@emfts/codec.jsonschema`
   als neuer Abhängigkeit; Peer `@emfts/core ^0.1.0` gegen unser 0.3.0-next.6 prüfen), oder Jürgen
   bitten, ein TS-Gegenstück zu `emf.util` OpenAPI in `emf.ts` anzulegen?
8. **JSON an den REST-Grenzen:** reines JSON ohne Typ-Feld (Vorschlag, wie `emf.util`), EMF-JSON mit
   `eClass` (wie unsere Drähte) oder Fennec-Codec mit `_type`? Die Klasse ist an Route und Aufruf ja
   bekannt.
9. **Abfragen im Editor:** OCL-Teilmenge (Vorschlag) oder zusätzlich ein Formular nach `query.ecore`
   (Bedingungen anklicken)?
10. **Kompatibilität mit Fennec `rest.ecore`:** Sollen die Routen eines Flows als `RestApplication`
    exportierbar sein (dann könnte eine Java-Engine sie mit `emf.jakarta.rest` bedienen)?
