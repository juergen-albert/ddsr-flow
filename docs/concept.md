# ddsr-flow – Konzept (Variante 3)

Stand: 2026-11-16, Entwurf nach Phase 0 (Ergebnisse: `phase0-results.md`). Entschieden von Markus: Variante 3.

## 1. Ziel

Ein Flow-Werkzeug, in dem **DDSR-Entitäten direkt als Knoten** erscheinen und verdrahtet werden.
Das Modell gehört uns (EMF/Ecore), Editor und Formulare sind modellgetrieben (EMFTs, UIModel),
die Kommunikation zwischen DDSR-Knoten läuft über EMFTs/DDSR. **Ausgeführt** wird der Flow von
einer **eingebetteten Node-RED-Laufzeit**, damit vorhandene Node-RED-Knoten (über 5000 Pakete)
ohne Nachbau nutzbar bleiben.

Nicht-Ziele: kein Nachbau der Node-RED-Laufzeit oder ihrer `RED.*`-API; kein Fork des
Node-RED-Editors.

## 2. Abgrenzung der drei Varianten

| | 1: Node-RED + DDSR-Nodes | 2: alles eigen | **3: eigenes Modell/Editor, Node-RED führt aus** |
|---|---|---|---|
| Modell | Node-RED-JSON | eigenes Ecore | **eigenes Ecore** |
| DDSR-Entitäten | Gast-Nodes | erstklassig | **erstklassig** |
| Node-RED-Ökosystem | voll | nur mit API-Nachbau | **voll (Laufzeit ist echtes Node-RED)** |
| Aufwand | klein | sehr groß | mittel |

## 3. Architektur

```
 ┌──────────── Editor (Browser) ─────────────┐
 │ EMFTs + UIModel-Composer (Daanse-Welt)     │
 │  - Palette: DDSR-Verträge aus dem Katalog,│
 │    Node-RED-Knotentypen aus der Laufzeit   │
 │  - Formulare generiert (Ecore / defaults)  │
 └───────────────┬───────────────────────────┘
                 │ Flow-Modell (XMI/JSON, EMFTs)
 ┌───────────────▼───────────────────────────┐
 │ ddsr-flow-server (Node.js)                 │
 │  - Modell-Ablage, Validierung              │
 │  - M2T: Flow-Modell -> flows.json          │
 │  - eingebettetes Node-RED: RED.init()      │
 │    ohne Editor, Deploy per Runtime-API     │
 │  - DDSR-Knoten (Kern-Paket) im Node-RED    │
 └───────┬──────────────────────┬────────────┘
         │ REST / Messaging      │ beliebige Node-RED-Knoten
   DDSR-Broker + Runtimes        (mqtt, http, function, …)
```

### 3.1 Flow-Metamodell (`flow.ecore`, Skizze)

- `Flow` (name, nodes, wires, properties)
- `Node` (abstract: id, name, position) mit `ports`
  - `ServiceNode`: referenziert einen DDSR-Vertrag (`ServiceInterface`, per Name + Fingerabdruck)
    und optional eine Implementierung bzw. einen Selektor (ID-Muster, Properties).
    Rolle `CONSUMER` (ruft auf / liest Zustand) oder `PROVIDER` (setzt den Vertrag um).
  - `RedNode`: ein beliebiger Node-RED-Knotentyp (`type`, Konfiguration als typisierte
    Eigenschaften aus den `defaults` des Typs, Fallback JSON).
  - `SubFlow` (später)
- `Port` (name, direction IN/OUT, `eType`): bei `ServiceNode` aus den Operationen abgeleitet
  (eine Operation = ein Port; Parameter/Rückgabe liefern den Typ).
- `Wire` (from Port, to Port) – Validierung: Typen kompatibel (eType-Hierarchie), JSON-Grenze
  bei `RedNode` explizit.
- Parameterbelegung: `Binding` je Parameter (fester Wert, Ausdruck auf Nachricht/Kontext,
  später OCL).

Die Ports eines `ServiceNode` werden **aus dem Vertrag abgeleitet**, nicht gespeichert
(abgeleitete Features); ändert sich der Vertrag, zeigt die Validierung die Abweichung.

**Ersetzt durch Entwurf 2 (BPMN-orientiert): `metamodel.md`, `model/flow.ecore`, `model/ddsr.ecore`,
`model/red.ecore`.** Entwurf 1 zur Nachvollziehbarkeit:
- Rolle `OBSERVER` zusätzlich zu `CONSUMER`/`PROVIDER` (wird `ddsr-in`: Readings abfragen per
  `pollInterval`, später Push).
- `Broker` (url, callBase, transport) als eigenes Objekt im Flow; jeder `ServiceNode` verweist
  darauf (→ ein `ddsr-broker`-Config-Knoten in `flows.json`).
- `ContractRef` (name, version, fingerprint, transient `resolved` → `services:ServiceInterface`)
  und `ImplementationSelector` (ID oder Glob, LDAP-Filter wie `/references`, `multiple`).
- `Port` ist nur eine abgeleitete Sicht (`Node.ports()`); ein `Wire` speichert Knoten +
  Portname. Damit bleibt ein Flow lesbar, wenn ein Vertrag eine Operation verliert –
  die Validierung meldet den toten Port.
- `Binding` = (operation, parameter, `Expression`); `Expression` abstrakt mit `Literal`,
  `MessagePath`, `Jsonata`, `Ocl` – die Wahl der Ausdruckssprache bleibt offen (Frage 3).
- `RedNode` (type, module, moduleVersion, outputs, `RedProperty`), `RedConfig` für
  Node-RED-Config-Knoten; `RedProperty.config` statt ID-Strings.

### 3.2 Ausführung: Modell → Node-RED

- Transformation `flow.ecore` → `flows.json` (M2T, deterministisch, eine Richtung).
- Ein `ServiceNode` wird zu einem generischen DDSR-Node im Node-RED (`ddsr-call` / `ddsr-in` /
  `ddsr-provide` / `ddsr-reply` aus dem Kern-Paket). Mehrere Ports → mehrere Ausgänge
  (Node-RED erlaubt dynamische `outputs`, aber nur **einen** Eingang; die Operation steht dann
  in `msg.operation`).
- Node-RED läuft eingebettet (`node-red` als Bibliothek, `RED.init(server, settings)`,
  `httpAdminRoot: false` bzw. nur intern). Deploy über die Runtime-API, kein Neustart.
- **Aus dem Spike:** M2T erzeugt je benutzter Eingangs-Operation eines `ServiceNode` einen
  eigenen `ddsr-call` (kein `msg.operation` im generierten Flow); IDs werden erzeugt
  (16 hex), nie aus Namen; Deploy erst nach `flows:started`; GET-Aufrufe mit einem
  Wiederholungsversuch.
- Node-RED-Pakete werden über die Laufzeit installiert (neue Module ohne Neustart; Update
  eines geladenen Moduls braucht Neustart – Node-RED-Eigenschaft).

### 3.3 Kommunikation

- Zwischen DDSR-Knoten: EMF-Objekte (EMFTs), Typen aus den eTypes des Katalogs.
- An der Grenze zu `RedNode`: JSON in `msg.payload` (EMF-JSON-Abbildung, eine Stelle).
- DDSR-Transport: zuerst REST (heutiger Pi-Broker), danach `MessagingFlavor` /
  Broker-Ereignisse (Gecko Messaging) für Push statt Abfrage.

### 3.4 Anbieter-Seite

Ein `ServiceNode` mit Rolle `PROVIDER` meldet eine Implementierung beim Broker an
(REST-Flavor auf dem HTTP-Port des Servers), ein Aufruf wird zur Nachricht am Ausgang der
Operation, `ddsr-reply` liefert Rückgabe oder deklarierte Exception. Zurückziehen beim
Undeploy. Verträge kommen aus dem Katalog oder als `.ecore`/Vertrags-XMI mit dem Flow;
Ein Flow darf neue Verträge in den Katalog eintragen (Entscheidung 4, Abschnitt 6).

### 3.5 Paketschnitt (Vorschlag)

pnpm-Workspace, ESM, TypeScript, Vitest – wie `ddsr-ts-client`.

| Paket | Inhalt | läuft in |
|---|---|---|
| `@ddsr/catalog` | gemeinsamer Kern aus datasource-ddsr: services-EPackage, `readCatalog`, Aufrufe mit callBase, JSON-/XMI-Body, Readings | Browser + Node |
| `@ddsr-flow/model` | `flow.ecore`, generierter EMFTs-Code, Validierung (Ports, Typen, Verträge) | Browser + Node |
| `@ddsr-flow/m2t` | Flow-Modell → `flows.json`, deterministisch | Browser + Node |
| `node-red-contrib-ddsr` | `ddsr-broker` (Config), `ddsr-call`, `ddsr-in`, später `ddsr-provide`/`ddsr-reply` | Node-RED |
| `@ddsr-flow/server` | eingebettetes Node-RED, Modellablage, Deploy, Palette-API (Knotentypen aus `RED.runtime.nodes`), Paketinstallation | Node |
| `@ddsr-flow/editor` | Canvas (`@vue-flow/core`) + Composer-Formulare (`formFor`), als Bibliothek + kleine App | Browser |

`@ddsr/catalog` gehört fachlich nach `emf.services/ddsr-ts-client`; bis zur Entscheidung (Frage 1)
entsteht es hier und wird später verschoben.

## 4. Wiederverwendung (prüfen, nicht neu bauen)

Ergebnis der Prüfung: `phase0-results.md`, Abschnitt 2.


- **DDSR-TS-Client** (`emf.services/ddsr-ts-client`): `@ddsr/client`, `@ddsr/flavor-rest`,
  `@ddsr/transport-mqtt`, `@ddsr/model`, `@ddsr/codegen` (hat schon eine Anbieter-Seite:
  `emitProvider`).
- **daanse-board-ddsr / datasource-ddsr**: Katalog laden (services.ecore zur Laufzeit),
  Aufrufe aus REST-Flavors, `callBase`-Relay. Ziel: ein gemeinsamer Kern statt zwei.
- **Daanse Board**: UIModel-Composer, generierte Formulare, Regeln/Aktionen
  (`packages/lib/events`).
- **emf.matter `docs/rule-language.md`** (Mark): Regelsprache auf QVT-O/OCL über Live-Modelle
  mit Streaming über Gecko Messaging. Klären: ist ein Flow ein grafischer Zugang zu solchen
  Regeln, oder stehen beide nebeneinander? Ausdrücke in `Binding` könnten OCL sein.

## 5. Phasen (Vorschlag)

0. ~~Klärung & Spike~~ – erledigt (`phase0-results.md`).
1. **Metamodell + M2T:** `flow.ecore` final (Ausdrücke OCL + JavaScript), EMFTs-Codegen, Validierung, `flows.json`-Erzeugung
   mit Golden-File-Tests; der Spike-Flow als erster Testfall (aus dem Modell erzeugt statt
   handgeschrieben). EMFTs-Version mit dem Board angleichen.
2. **DDSR-Kern:** `@ddsr/catalog` aus datasource-ddsr herauslösen; `node-red-contrib-ddsr` mit
   `ddsr-broker`, `ddsr-call`, `ddsr-in` (Abfrage); Server mit eingebettetem Node-RED,
   Deploy ohne Neustart, Paketinstallation. Abnahme: Flow aus Modell schaltet `matter:2/1` über Relay.
3. **Editor:** Canvas, Palette (Katalog + Node-RED-Typen), Formulare aus Composer,
   Verdrahten mit Live-Validierung, Deploy-Knopf.
4. **Anbieter-Seite:** `ddsr-provide`/`ddsr-reply` mit `restDispatcher` + Provider-Publish aus
   `@ddsr/client`; Zurückziehen beim Undeploy.
5. **Push:** `ddsr-in` über SSE (`/events`, schon am Pi), Messaging (MQTT,
   `@ddsr/transport-mqtt`) sobald der Pi-Broker aktualisiert ist – **vorziehen**, wenn das
   Update früher kommt (Entscheidung 6).
6. ~~Betrieb auf dem Pi~~ – entfällt vorerst: Node-RED läuft lokal (Entscheidung 7).

## 6. Entscheidungen (Markus, 2026-11-16) und Restfragen

1. **Ort des Codes:** alles bleibt in `ddsr-flow`, auch `@ddsr/catalog`. Lücken im DDSR-Client
   werden dort als Ticket gemeldet, nicht selbst eingebaut; wenig Logik in den Client
   (Entwürfe: `tickets-ddsr-client.md`).
2. **Editor:** eigene App mit den vorhandenen Mitteln (EMFTs, EMFTs UI/Composer, …).
   Daanse Dashboard/Workbench nur als Anregung. Kandidat für die Fläche:
   `@emfts/uimodel-diagram` (modellgetriebene Diagramme, ELK-Layout) – auf Bearbeiten prüfen.
3. **Ausdrücke:** **OCL ist gesetzt** (`@emfts/ocl.engine`, `ocl.langium`, `ocl.lsp.worker`).
   Zusätzlich **JavaScript** (wie Node-RED-`function`). **JSONata** optional.
4. **Neue Verträge in den Katalog:** **ja**, ein Flow darf eigene Verträge veröffentlichen
   (`POST /catalog/`, Phase 4 mit der Anbieter-Seite). Hintergrund siehe unten.
5. **Marks Regelsprache:** muss im Editor abbildbar sein. Solange Mark nichts festlegt, bauen wir
   ein **eigenes Metamodell, orientiert an BPMN**; Mark bekommt es zur Ansicht und übernimmt es
   oder wir bauen um. Regeln = Event-Sub-Prozesse in `flow.ecore` (`metamodel.md`).
6. **Messaging:** so früh wie möglich. Der Pi-Broker kennt heute nur `RestFlavor`; dafür braucht
   es das Broker-Update auf dem Pi (Container dort fassen wir nicht an).
7. **Laufort:** Node-RED läuft **lokal**, nicht auf dem Pi (dort keine weitere Node-RED-Last).
   Phase 6 (Image für den Pi) entfällt vorerst.

**Zu Frage 4, ausführlicher:** Ein Flow kann selbst einen Dienst anbieten (Rolle `PROVIDER`),
z. B. „Abwesenheit“ mit `activate()`/`deactivate()`, den dann Board oder andere Flows aufrufen.
Dazu braucht der Broker einen Vertrag (`ServiceInterface`). Gibt es ihn noch nicht, müsste der
Flow ihn **neu in den Katalog eintragen** (`POST /catalog/`). Entschieden: ddsr-flow darf das.

## 7. Regeln für die Umsetzung

- Modellgetrieben: Ecore zuerst, generierte UI, keine Sonderwege je Gerät oder Runtime.
- Code, Kommentare, Ecore-Doku auf Englisch; Gespräch mit Markus auf Deutsch; Nachrichten an
  Agenten in ASD-STE100.
- Eigene Images: offizielles Basisimage + eingebackene Abhängigkeiten.
- Keine Router-Änderungen; auf dem Pi keine fremden Container anfassen; Schalttests nur an
  Matter-Node 2 (`matter:2/1`, leere Steckdose; Zustand wiederherstellen). **Node 5 nie schalten** (Fernseher).
- Sparsam: ein Arbeitsstrang parallel, Berichte max. zehn Zeilen.
