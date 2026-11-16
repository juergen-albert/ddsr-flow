# ddsr-flow – Konzept (Variante 3)

Stand: 2026-11-16, Entwurf. Entschieden von Markus: Variante 3.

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

### 3.2 Ausführung: Modell → Node-RED

- Transformation `flow.ecore` → `flows.json` (M2T, deterministisch, eine Richtung).
- Ein `ServiceNode` wird zu einem generischen DDSR-Node im Node-RED (`ddsr-call` / `ddsr-in` /
  `ddsr-provide` / `ddsr-reply` aus dem Kern-Paket). Mehrere Ports → mehrere Ausgänge
  (Node-RED erlaubt dynamische `outputs`, aber nur **einen** Eingang; die Operation steht dann
  in `msg.operation`).
- Node-RED läuft eingebettet (`node-red` als Bibliothek, `RED.init(server, settings)`,
  `httpAdminRoot: false` bzw. nur intern). Deploy über die Runtime-API, kein Neustart.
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
Eintragen neuer Verträge in den Katalog ist eine offene Frage (Abschnitt 6).

## 4. Wiederverwendung (prüfen, nicht neu bauen)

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

0. **Klärung & Spike:** Wiederverwendung prüfen (Abschnitt 4), Node-RED eingebettet starten,
   einen handgeschriebenen `flows.json` mit generischem DDSR-Node gegen den Pi-Broker
   ausführen (lesen + schalten, nur Matter-Node 5 schalten).
1. **Metamodell + M2T:** `flow.ecore`, Transformation nach `flows.json`, Tests.
2. **DDSR-Kern im Node-RED:** `ddsr-call`, `ddsr-in`, Katalog-Auswahl, `callBase`.
3. **Editor:** EMFTs/UIModel, Palette aus Katalog und Node-RED-Typen, Verdrahten, Validierung.
4. **Anbieter-Seite:** `ddsr-provide`/`ddsr-reply`, Anmelden/Zurückziehen.
5. **Messaging:** nach Broker-Update auf aktuellen `emf.services` snapshot.
6. **Betrieb:** eigenes Image (offizielles Node-Basisimage + eingebackene Deps), Pi 3 (armhf)
   neben den anderen Containern.

## 6. Offene Fragen (mit Markus klären)

1. Ort des Codes: privates Repo (`ddsr-flow`) bis zur Reife, oder direkt upstream
   (eclipse-fennec / eclipse-daanse)?
2. Editor: eigene App oder Teil des Daanse Board (Workbench)?
3. Ausdrücke in Parameterbelegungen: JSONata (Node-RED-nah) oder OCL (Modell-nah)?
4. Darf ein Flow neue Verträge in den Katalog eintragen?
5. Verhältnis zu Marks Regelsprache.
6. Messaging-Update des Pi-Brokers vor oder nach Phase 2?

## 7. Regeln für die Umsetzung

- Modellgetrieben: Ecore zuerst, generierte UI, keine Sonderwege je Gerät oder Runtime.
- Code, Kommentare, Ecore-Doku auf Englisch; Gespräch mit Markus auf Deutsch; Nachrichten an
  Agenten in ASD-STE100.
- Eigene Images: offizielles Basisimage + eingebackene Abhängigkeiten.
- Keine Router-Änderungen; auf dem Pi keine fremden Container anfassen; Schalttests nur an
  Matter-Node 5 (Zustand wiederherstellen).
- Sparsam: ein Arbeitsstrang parallel, Berichte max. zehn Zeilen.
