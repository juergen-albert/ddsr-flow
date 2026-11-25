# Modelle und Instanzen (Konzept, Entwurf 1)

Stand 2026-11-17. Grundlage: Gespräch mit Markus am 17.11. Ersetzt nach Freigabe den Abschnitt
„Instanzen“ in `metamodel.md` (heute: `ddsr:DdsrInstance`, fest an eine Implementierung).

## 1. Leitgedanke

Der Editor trennt **Modelle** (Klassen, woher auch immer) von **Instanzen** (Objekte dieser
Klassen, die zur Laufzeit kommen und gehen).

- **Modelle** liefern nur Klassen. Sie kommen aus einer **Modellquelle**: DDSR-Katalog,
  Model-Atlas oder manueller Upload (`.ecore`).
- **Instanzen** kommen über einen **Draht** aus einer **Instanzquelle**: DDSR (seine
  Implementierungen), Datenbank/ORM, später weitere.
- Eine **Instanz-Box** steht für eine Klasse. Ein **Selektor** (Badge oben links) wählt aus den
  ankommenden Instanzen die passenden aus. Der Inhalt der Box läuft **je Instanz**.

„Klasse“ heißt hier `EClass` im Sinne von EMF, aus einem beliebigen Metamodell. Ein
DDSR-Vertrag ist ebenfalls ein Metamodell: seine Operationen sind die `EOperation`s der Klasse.
Andere Metamodelle bringen vor allem Attribute und Referenzen mit.

## 2. Begriffe

| Begriff | Bedeutung |
|---|---|
| Modellquelle | liefert `EPackage`s; Editor und Server laden sie in eine gemeinsame Ressource |
| Klasse | `EClass` aus einer Modellquelle |
| Instanzquelle | Knoten mit einem Ausgang, der Instanz-Ereignisse liefert: **hinzugekommen**, **geändert**, **entfernt** (mit Identität und Objekt) |
| Instanz-Box | Knoten für eine Klasse mit Selektor; ein Eingang für Instanzen, Ein-/Ausgänge für das Verhalten |
| Selektor | Ausdruck über der Instanz: OCL, JavaScript oder Muster; leer = alle Instanzen der Klasse |
| Aktivierung | der Inhalt der Box für genau eine Instanz; entsteht, wenn eine passende Instanz kommt, und endet, wenn sie geht |

## 3. Modellquellen

| Quelle | Inhalt | Stand |
|---|---|---|
| DDSR-Katalog | Verträge als Klassen mit Operationen (`ServiceInterface` → Klasse) | Katalog wird schon gelesen (`@ddsr-flow/catalog`); die Sicht als `EClass` fehlt |
| Model-Atlas | Metamodelle aus dem Fennec-Model-Repository | siehe Abschnitt 8 |
| Upload | `.ecore`-Datei, im Flow-Dokument oder im Server-Speicher abgelegt | neu |

Im Editor gibt es dafür eine **eigene Ansicht „Modelle“** (Quellen, darunter Pakete und Klassen,
mit Klassendiagramm). Die Palette zeigt nur noch Klassen, keine Instanzen mehr. Aus einer Klasse
zieht man eine Instanz-Box auf die Fläche.

Im Modell: `ModelSource` (abstrakt) mit `CatalogModelSource` (Verweis auf `Broker`),
`AtlasModelSource` (URL, Auswahl der Pakete) und `EmbeddedModelSource` (enthält das Paket oder
verweist auf eine abgelegte Datei). Die Klasse einer Box ist ein Querverweis
(`href` mit nsURI + Klassenname), wie heute bei Verträgen.

**Nutzlastmodelle im Editor (DDSR #256, 2026-11-18).** Der Katalog nennt die Rückgabetypen der
Operationen nur über nsURI (z. B. `https://iwoms.org/emf/matter/1.6.1/clusters#//occupancysensing/OccupancySensingCluster`).
Das Paket hat zunächst nur der Server (`DDSR_FLOW_MODELS`, sonst Broker `GET /models`; siehe
wires-and-messaging.md, „Nutzlastmodell“). Der Server gibt es dem Editor:

- `GET /api/models`: die Pakete der lokalen Ecore-Dateien (auch Unterpakete) mit Dateinamen;
- `GET /api/models/content?nsUri=&url=`: das Ecore der Datei, die das Paket definiert (ein Unterpaket:
  die ganze Datei), sonst `GET <url>/models?nsURI=` des Brokers; 404, wenn keiner es hat.

Beide antworten nur auf Anfragen von diesem Rechner (Loopback; sonst 403): `clusters.ecore` hat eine
CSA-Lizenz, das Modell geht nicht an andere Rechner und nicht ins Repo. Der Editor lädt nach dem
Katalog die Pakete, auf die Katalog und Flow-Modell verweisen und die nicht registriert sind
(`models.ts` `loadPayloadModels`; abhängige Pakete zuerst), registriert sie mit Unterpaketen und
erhöht `rev`. Dann lösen die Typverweise auf (`classifierOf`, `registeredObject` in
`@ddsr-flow/engine`: Pfad durch Unterpakete, Klasse, Feature): der Holen-Knoten bietet die Features
als Schritte an (`occupancy ▸ occupied: boolean`), die Ausgabe ist typisiert. Hat der Server kein
Modell, bleibt es wie vorher: freie Namen, Typ „beliebig“.

**DDSR-Tags in der Ansicht „Modelle“ (2026-11-25).** Der Tag-Dienst des Brokers (Vertrag `Tags`,
`<broker>/tags`, emf.services `docs/TAGS.md`) kommt über den Server (`packages/server/src/tags.ts`), der die
XMI-Antworten als JSON gibt:

| Route | Broker | Antwort |
|---|---|---|
| `GET /api/tags/tree?url=` | `GET /tags/tree` | `{ tags: [{ id, path, name?, description?, selfAssignable, formerPaths?, children }] }` |
| `GET /api/tags/of?url=&kind=&key=` | `GET /tags/of` | `{ target, tags: [{ path, origin }] }` (ohne `origin` im XMI: `SOURCE`) |
| `POST /api/tags/of?url=` `{ targets, refresh? }` | je Ziel `GET /tags/of` (höchstens 4 gleichzeitig) | `{ results: [{ kind, key, tags } \| { kind, key, error }] }` |
| `GET /api/tags/find?url=&path=…&mode=&kind=` | `GET /tags/find` | `{ kind, keys }` |
| `GET /api/tags/requests?url=` | `GET /tags/requests` | `{ requests: [{ path, requestedBy?, requestedAt?, target }] }` |
| `PUT /api/tags/tag?url=&parent=&id=&name=&description=&selfAssignable=` | `PUT /tags/tag` | `{ path }` |
| `DELETE /api/tags/tag?url=&path=` | `DELETE /tags/tag` | `{ ok }` |
| `PUT`/`DELETE /api/tags/assignment?url=&path=&kind=&key=` | zuweisen / Zuweisung entfernen | `{ ok }` |
| `PUT`/`DELETE /api/tags/request?url=&path=&kind=&key=` | Anfrage annehmen / verwerfen | `{ ok }` |

Ein Broker ohne Tag-Dienst: 404 `{ error, noService: true }`; eine Ablehnung des Brokers (409 `InvalidTag` …) kommt
mit ihrem Status zurück. Baum und Tags je Ziel hält der Server 30 s je Broker; `refresh` und jede Änderung über den
Server lesen neu. Alle Routen gelten für alle Rechner, wie Speichern, Deploy und `POST /api/invoke`: der Editor läuft
auf dem Laptop, der Server auf dem Pi (anders als `/api/models`, das nur wegen der Lizenz auf Loopback beschränkt ist).
Ein `Authorization`-Kopf der Anfrage geht an den Broker weiter.

Im Editor (Ansicht „Modelle“, Abschnitt „DDSR catalog“, `ModelsPanel.vue`, `tags.ts`, `tag-store.ts`):

- **Liste „Tags at the broker“**: alle Tags des Brokers (Baum), je Tag die Zahl der Implementierungen, die ihn
  oder einen Tag darunter tragen; ein Klick filtert (noch ein Klick hebt den Filter auf).
- **Tag-Filter** (Auswahlliste): nur Implementierungen, die den Tag oder einen Tag darunter tragen, und die
  Verträge, die sie bedienen oder die den Tag selbst tragen.
- **Chips** an Verträgen und Implementierungen; der Tooltip nennt die Herkunft (ADMIN, SOURCE, RULE). Die Tags
  einer Implementierung sind die Vereinigung über ihre Ziele `<provider>/<vertrag>`.
- Neuer Unterabschnitt **„Implementations“**: `+` weist einen Tag zu (allen Zielen der Implementierung), `×` an
  einem ADMIN-Chip nimmt die Zuweisung zurück (SOURCE/RULE kann man hier nicht entfernen).
- **Last am Broker**: der Editor liest Baum und Tags aller gelisteten Ziele in zwei Anfragen an den Server, nur wenn
  die Ansicht offen ist und der Katalog neu ist, oder mit dem Knopf „Read the tags again“ (dann `refresh`).
- **Tag-Verwaltung** (Knopf mit Etikett, Overlay über der Fläche, `TagsAdmin.vue`, Esc schließt): Baum mit
  „Root tag“, Kind anlegen (id, Name, self-assignable), Namen ändern, self-assignable umschalten, entfernen (mit
  Rückfrage; Teilbaum und Zuweisungen gehen mit); offene Anfragen mit Accept / Discard und „Accept all“. Jede
  Änderung geht sofort an den Broker; danach liest der Editor Baum, Tags und Anfragen neu.

## 4. Instanzquellen

Eine Instanzquelle ist ein Knoten mit **einem Ausgang vom Typ „Instanzen von X“**. Er meldet
den Anfangsbestand als „hinzugekommen“ und danach jede Änderung. Instanzen können **jederzeit**
kommen und gehen: eine DDSR-Implementierung meldet sich ab, ein Datensatz wird gelöscht, eine
Tabelle verschwindet (dann gehen alle ihre Instanzen).

| Quelle | Ereignisse aus | Stand |
|---|---|---|
| DDSR | Registry-Ereignisse (SSE oder MQTT) + Katalog als Anfangsbestand | Grundlage da (`FlowClient`, `ddsr-registry`) |
| Datenbank / ORM | Abfrage oder Änderungsstrom (z. B. EMF-Persistenz, OData) | neu, später |
| Model-Atlas | falls er Instanzen liefert | offen (Abschnitt 8) |

**Detailansicht der Quelle:** Ein Klick auf eine Instanzquelle zeigt live, welche Entitäten
gerade verfügbar sind, und markiert die, die eine angeschlossene Box gerade auswählt. Das
ersetzt die heutige Instanzliste in der Palette.

## 5. Instanz-Box (Entwurf 2, Markus 2026-11-17)

Die Box ist eine **Komponente**, kein Unterprozess: sie steht für eine Klasse und die Instanzen,
die ihr Selektor wählt. **Logik (Weiche, Warten, Skript, …) liegt außen** und wird an die
Anschlüsse der Box gedrahtet. (Entwurf 1 – Logik innen, Anschlüsse gespiegelt – ist verworfen.)

```
                     ┌[name.startsWith('vplug')] VirtualPlug  ⚙┐
 [Instanzquelle] ───▶│ Instanzen                                │
                  ┌─▶│ setOn(on)                       changes  │──▶ [an?] ──▶ [1 s] ──▶ [off] ─┐
                  │  │                            setOn → bool  │                               │
                  │  └──────────────●─ Exception ───────────────┘                               │
                  └─────────────────────────────────────────────────────────────────────────────┘
```

- **Selektor** als Badge oben links (OCL, JavaScript, Muster; leer = alle Instanzen der Klasse).
  Er allein legt fest, welche Instanzen zur Box gehören. Andere Instanzen = zweite Box daneben.
  Keine weiteren Regeln an den Eingängen.
- **Links Eingänge:** oben „Instanzen“ (Draht von einer Instanzquelle, Typ „Instanzen von X“),
  darunter **Aufrufe** (Operationen; Parameter = Typ des Eingangs).
- **Rechts Ausgänge:** alles, was herauskommt – gepushte Werte (`BROADCAST`/`STREAM`),
  **Ergebnisse von Aufrufen** (`setOn → boolean`), später Attributänderungen.
- **Unten** der Exception-Ausgang.
- **Welche Anschlüsse** die Box hat, ist **konfigurierbar**: ein Icon (⚙) im Kopf der Box öffnet
  das Klassendiagramm der Klasse; dort werden Eingänge und Ausgänge angehakt. Neue Box: nur
  „Instanzen“ und „Exception“. Kein Doppelklick.
- **Drähte** sind typisierte Kanäle; ein Ausgang passt nur an einen Eingang seines Typs.

**Wer wird aufgerufen?**
- Ein **Wert von außen** (Ablauf nicht von dieser Box ausgelöst) geht an einem Eingang an **alle**
  Instanzen, die der Selektor gerade wählt.
- Ein **Ablauf, den eine Instanz der Box ausgelöst hat** (z. B. `changes` von `vplug:a`), läuft
  **für diese Instanz**: führt er zurück in dieselbe Box, trifft er nur sie. Die Engine trägt die
  Herkunft (Box + Instanz) im Token mit; sie ist nicht modelliert und nicht sichtbar.
- Geht eine Instanz weg (oder passt nicht mehr), brechen ihre laufenden Abläufe ab (Timer,
  offene Aufrufe, Abos) – ohne Fehlermeldung.

## 6. Metamodell (Skizze)

```
flow:ModelSource            (abstract, RootElement)
  CatalogModelSource        broker: Broker
  AtlasModelSource          url, packages: EString[*]
  EmbeddedModelSource       ePackage (contained) | location
flow:InstanceSource         (abstract, FlowNode)   classifier: EClass (Querverweis)
  ddsr:DdsrInstanceSource   broker: Broker, contract
  db:QueryInstanceSource    (später)
flow:InstanceBox            (SubProcess)           classifier: EClass, selector: Expression,
                                                   flowElements (Inhalt je Aktivierung)
SequenceFlow                targetElement/sourceElement zeigen auch auf EOperation,
                            EAttribute, EParameter der Klasse und auf den Instanz-Eingang
```

**Umgesetzt (17.11., `engine-results.md`), Abweichungen von der Skizze:**

```
flow:InstanceSource         (abstract, FlowNode)   classifier: EObject (Katalogverweis)
  ddsr:DdsrInstanceSource   broker: Broker, pollInterval   (Vertrag = classifier)
flow:InstanceBox            (SubProcess)           classifier: EObject, selector: FormalExpression,
                                                   callTimeout, flowElements (Inhalt je Aktivierung)
```

- `classifier` ist ein Querverweis vom Typ `EObject` mit Katalog-Annotation; heute ein Vertrag
  (`ddsr://contracts#flow.test.VirtualPlug`), später jede `EClass` (`nsURI#//Name`).
- Selektor-Sprachen: OCL (Vorgabe), JavaScript, Glob auf die Identität
  (`http://eclipse.org/fennec/flow/glob`), Tag auf die DDSR-Tags
  (`http://eclipse.org/fennec/flow/tag`: Komma-Liste von Tag-Pfaden; ein Pfad wählt auch alle Tags
  darunter, `haus` wählt `haus/eg/flur`). `self` ist die Instanz als JSON.
- DDSR-Instanz als JSON: `id`, `name` = `implementationId`, `label`, `provider`, `contracts`,
  `properties`, `tags`. `tags` sind die wirksamen Tag-Pfade der Implementierung (Vereinigung über
  ihre Verträge, sortiert, ohne Doppelte), vom Tag-Dienst des Brokers:
  `GET <broker>/tags/of?kind=implementation&key=<provider>/<vertrag>`. Je Schlüssel höchstens eine
  Abfrage in 60 s (`DdsrConnectorOptions.tagTtlMs`). 404 (Broker ohne Tag-Dienst) oder Fehler: `[]`;
  ein Fehler steht nur einmal im Log. Ändern sich die Tags, meldet die Quelle die Instanz als geändert.
- Draht Quelle → Box (ohne `targetElement`) = Eingang „Instanzen“.
- Ports innen: ein Draht in der Box mit `sourceRef`/`targetRef` = die Box selbst und
  `sourceElement`/`targetElement` = Operation (wie an `DdsrInstance`).
- Start-Ereignis ohne Definition in der Box: feuert einmal je Aktivierung (Wert = Instanz).
- **Exception-Ausgang** = `BoundaryEvent` mit `ErrorEventDefinition` an der Box (BPMN), keine
  eigene Klasse; `errorCode` leer = alle, sonst Art (`timeout`, `call`, …) oder Exception-Name.

**Umgesetzt Entwurf 2 (17.11., `engine-results.md` „Entwurf 2“, `editor-boxes.md`):**

```
flow:InstanceBox            (Activity, kein Container) classifier, selector, callTimeout,
                                                   inputs/outputs: InstancePort[*]
flow:InstancePort           operation (Katalogverweis), feature (später: Attribut)
```

Drähte an der Box liegen im Prozess; die Box hat keinen Inhalt mehr, kein Start je Aktivierung.

Übergang: `ddsr:DdsrInstance` bleibt lesbar und wird beim Öffnen in eine Box mit Selektor
`name = '<implementationId>'` und eine DDSR-Instanzquelle umgewandelt (oder bleibt als
Sonderfall stehen, bis alle Beispiele umgestellt sind).

## 7. Ausführung: eigene Engine, Node-RED als Adapter

**Entscheidungen Markus, 2026-11-17** (ändern Entscheidung 7 und Abschnitt 3.2 in `concept.md`):

1. **Eigene Engine** führt die Modellwelt aus: Modell- und Instanzquellen, Instanz-Boxen mit
   Aktivierungen, Verzweigungen, Warten/Timer, Ausdrücke (OCL, JavaScript), DDSR-Aufrufe,
   Fehlerbehandlung. Die Bausteine dafür sind modelliert (`flow.ecore`, `ddsr.ecore`) bzw.
   vorhanden (`@ddsr-flow/messaging`, `catalog`, `ocl`).
2. **Node-RED ist optional**, ein Adapter: man nutzt ihn für vorhandene Knoten (Datenbanken,
   Protokolle, Dienste). Die Engine ruft Node-RED-Stücke auf; Node-RED kennt weder Instanzen
   noch Typen. Sender und Empfänger stehen im Modell; die Zuordnung einer Antwort zu ihrem
   Aufruf ist eine technische Aufruf-ID der Engine, nicht modelliert und nicht sichtbar.
3. **Aufrufe sind asynchron (Promise), keine Funktionen.** Vorbild ist das DDSR-Messaging. Jedes
   Aufrufziel (DDSR-Operation, Node-RED-Stück) hat eine Lieferart:
   - **einmal**: das Promise erfüllt sich mit einem Ergebnis oder schlägt fehl (auch Zeitlimit);
   - **Strom** (`STREAM`): viele Werte zu einem Aufruf, bis Ende oder Abbruch;
   - **ohne Antwort**: absenden und weiter.
   Reihenfolge und Verzögerung der Antworten sind egal; Rennen und Zeitbedingungen behandelt
   die Engine (Zeitlimit, Abbruch bei Ende der Aktivierung).
4. **Exception-Ausgang an der Box**: empfängt fehlgeschlagene Casts, Zeitlimits, abgelehnte
   Promises und deklarierte Exceptions der Operationen.
5. **Strenge Typen, keine impliziten Casts.** In die untypisierte Welt (Node-RED) geht ein
   Objekt nur über einen sichtbaren **Serialisierer** (XMI oder JSON, unsere Codecs), zurück nur
   über einen sichtbaren **Cast / Deserialisierer** mit Zieltyp (primitiv oder `EClass`).
   Der Editor lehnt einen Draht ohne passenden Typ ab; er darf anbieten, den Knoten einzufügen.

**Grenze zu Node-RED:**

```
 Modellwelt (Engine, typisiert)                 │ Node-RED (untypisiert)
 Objekt ─▶ [Serialisieren JSON] ─▶ Aufruf ──────┼─▶ node-in ─▶ … Knoten … ─▶ node-out
 Promise ◀─ [Cast → Klasse X] ◀─ Antwort ◀──────┼──────────────────────────────┘
          └─ Fehler ─▶ Exception-Ausgang der Box
```

- Hinein: `msg.payload` = Wert (primitiv oder serialisierter Text); die Aufruf-ID reist in
  einer Eigenschaft, die die Engine setzt und wieder liest (`msg._flowCall`).
- Heraus: der Ausgangsknoten des Stücks liefert das Ergebnis an die Engine zurück; ohne
  Aufruf-ID kann die Antwort keinem Aufruf zugeordnet werden → Fehler am Aufruf.
- Node-RED-Knoten mit Gedächtnis (`rbe`/`filter`, `join`, `trigger`) teilen es über alle Aufrufe.
  Wer Zustand je Instanz braucht, modelliert ihn in der Engine (z. B. „nur bei Änderung“).

**Stand der Umsetzung (17.11.):** `@ddsr-flow/engine` führt Instanzquellen und Boxen aus
(Punkte 1, 3 und 4; Lieferarten ONCE/STREAM/NONE, Zeitlimit je Box, Abbruch per `AbortSignal`
am Ende der Aktivierung). Punkt 5: die Engine prüft die Drahttypen streng gegen den Katalog
(`validate` mit `types`); Serialisierer/Cast fehlen noch. Der Server schickt Modelle mit Box an
die Engine, alle anderen weiter an Node-RED. Ergebnis und Zeiten: `engine-results.md`.
**Node-RED-Adapter (Punkt 2, 17.11.):** `RedTask` in Engine-Modellen läuft im eingebetteten
Node-RED (Stück je Knoten, `msg._flowCall`, Lieferart `RedTask.delivery`, Zeitlimit
`RedTask.timeout`, Quellen ohne Eingang); Ausgang untypisiert („Cast nötig“), Objekt hinein nur
über Serialisierer. Details: `red-adapter.md`.
**Serialisierer und Cast (Punkt 5, 17.11.):** `flow:SerializeTask` (JSON/XMI → `string`) und
`flow:CastTask` (Zieltyp primitiv oder Klasse; Fehler Art `cast` an den Exception-Ausgang, ohne
Box Ereignis `cast-failed`). Editor: Palette „Ablauf“, Inspektor, „Cast einfügen“ /
„Serialisierer einfügen“ bei einem abgelehnten Draht. Details: `codecs.md`.

**Folgen für den Bestand:** `node-red-contrib-ddsr` (`ddsr-call`, `ddsr-in`, `ddsr-registry`,
Anbieter-Knoten) wandert in die Engine; `m2t` erzeugt nur noch die Node-RED-Stücke. Weiter
nutzbar: `FlowClient`, Katalog, OCL, Metamodell, Editor. Die Beispiele (`auto-off`,
`presence`, …) ziehen auf die Engine um.

## 8. Model-Atlas

Ergebnis der Erkundung vom 17.11. (Quelltext `modelatlasEclipseWS/model.atlas`, abgekürzt `MA`).

**Schnittstelle** (Basis `<host>/atlas/rest`; die Doku nennt nur `/rest`):
- `GET /scopes` – Scopes sind Mandanten im Baum `atlas` → `platform` → `dimcity`.
- `GET /{scope}/schema` – freigegebene Pakete inkl. der Eltern-Scopes; `?nsUri=` für eines.
- `GET /{scope}/schema/content?nsUri=` – das Paket selbst. Format über `Accept` oder
  `?mediaType=`: XMI (`application/xml`), `application/ecore+xml`, EMF-JSON u. a. **XMI nehmen**
  (mit EMFTs erprobt, Gene macht es so).
- `GET /{scope}/schema/search?classifier=&featureName=…` – Suche (Lucene), seitenweise.
- Adressieren immer über `nsUri`; `objectId` ist undurchsichtig. ETag/`If-None-Match` → 304.

**Instanzen:** liegen in typisierten Registries (`GET /{scope}/registries/{reg}`, Inhalt per
`…/content?objectId=`), jede mit einer Wurzel-`EClass` (`objectType`). Kein Endpunkt „alle
Instanzen der Klasse X“. **Keine Push-Ereignisse** (kein SSE/MQTT/WebSocket): eine
Atlas-Instanzquelle muss abfragen und Listen vergleichen (mit ETag billig) – so macht es auch
der Java-Client des Atlas (`AtlasObjectSync`). Laufzeitdaten mit Ereignissen liefern Data Atlas
(OData/OGC) und Event Atlas (sensiNact/MQTT) – eigene Quellen, nicht Teil dieser API.

**Wiederverwendung:** `gene-features_cwm/packages/storage-model-atlas/src` (`@emfts/core
0.3.0-next.6` wie ddsr-flow): `ModelAtlasClient.ts` (fetch, browsertauglich: Scopes, Schemas,
Inhalt, Suche, Objekte), `auth.ts` (Bearer/Basic, Geheimnis nur im Speicher),
`schemaResolver.ts` (nsURI über die Scope-Kette auflösen, auch ältere Server). Nur diese
Dateien übernehmen; `index.ts` zieht `storage-core` und `@eclipse-daanse/tsm` mit.
UI-Vorlage für die Ansicht „Modelle“: `gene-features_cwm/packages/atlas-browser`.

**Betrieb:** öffentlich `https://model.modelatlas.cloud/atlas/rest` (Lesen ohne Anmeldung,
CORS offen; am 17.11. geprüft: antwortet, `dimcity` liefert Pakete). Schreiben braucht
Basic-Auth. Lokal: `docker compose -f MA/docker/dockercompose/docker-compose-file.yml up -d`
→ `http://localhost:8080/atlas/rest`; `INITIAL_MODELS_FOLDER` lädt `.ecore` beim Start.

**Folgen für das Konzept:** Model-Atlas ist zuerst eine **Modellquelle** (gut geeignet). Als
Instanzquelle nur mit Abfrage-Intervall; das ist für Registries mit Konfigurationen in
Ordnung, für Gerätezustand nicht.

## 9. Durchstich (Vorschlag)

0. ✔ Engine-Kern: Aktivierungen, Promise-Aufrufe mit Lieferart, Warten/Timer, Weiche, Exception-Ausgang (17.11.).
1. Modellquelle DDSR-Katalog als `EClass`-Sicht, Ansicht „Modelle“.
2. ✔ DDSR-Instanzquelle mit Detailansicht (live), `editor-boxes.md`.
3. Instanz-Box mit Selektor (OCL und Muster), je Instanz, Hinzukommen und Wegfallen –
   ✔ in Metamodell und Engine (17.11.), ✔ im Editor mit Detailansicht der Quelle (17.11., `editor-boxes.md`).
4. Abnahme: drei virtuelle Steckdosen (`vplug:a`, `vplug:b`, `plug:c`), Box „VirtualPlug“
   mit Selektor `name.startsWith('vplug')`, Verhalten „nach 1 s aus“. Erwartet: `a` und `b`
   gehen aus, `c` nicht; eine vierte Steckdose `vplug:d` kommt zur Laufzeit dazu und wird
   ebenfalls erfasst; `vplug:a` meldet sich ab, ihre Aktivierung endet ohne Fehler.
   ✔ live bestanden (17.11., Engine-Test; IDs mit Lauf-Kennzeichen), Zeiten in `engine-results.md`.
5. Danach: Serialisierer/Cast und Node-RED-Adapter, Upload-Quelle, Model-Atlas, Hineinzoomen in die Box.

## 10. Offene Fragen

- Identität einer Instanz bei Datenbanken (Primärschlüssel, URI) – mit der ersten DB-Quelle klären.
- Verschachtelte Boxen (eine Box innerhalb einer Box, z. B. Gerät → Endpunkte)?
- Selektor auch über Referenzen (`self.room.name = 'Küche'`) – braucht die Objekte samt
  Nachbarn, bei DDSR nicht vorhanden.
