# Phase 0 – Ergebnisse (2026-11-16)

## 1. Spike: eingebettetes Node-RED gegen den Pi-Broker

Code: `spike/` (`npm install && npm start`). Node-RED 4.0.9 als Bibliothek, `httpAdminRoot: false`,
Deploy des handgeschriebenen `spike/flows.json` per `RED.runtime.flows.setFlows`.
Generischer Knoten `ddsr-call` (`spike/nodes/`): lädt den Katalog (`GET <broker>/catalog`, XMI),
löst `implementationId` + `<Vertrag>.<Operation>` über den RestFlavor auf und ruft auf.

Ablauf: `getState` → `toggle` (Operation per `msg.operation`) → `getState` → Ausgangszustand
wiederherstellen → `getState`. Spike lief an Matter-Node 5 (`matter:5/1`). Ab jetzt nur noch `matter:2/1` (an Node 5 hängt ein Fernseher).

| Weg | Broker | Aufruf | Ergebnis |
|---|---|---|---|
| Relay | `http://192.168.60.106:8096/broker` | `…:8096/runtime/192.168.60.106:8094/nodes/5/1/OnOff…` | OK, ~5 s inkl. 2×2 s Wartezeit |
| direkt | `http://192.168.60.106:8887/ddsr/rest` | `http://192.168.60.106:8094/nodes/5/1/OnOff…` | OK (nach Fix, s. u.) |

Speicher (x64): RSS 100 MB leer, ~140 MB nach dem Lauf.

### Erkenntnisse

1. **`RED.start()` kehrt zurück, bevor die Flows laufen.** Ein Deploy davor geht still verloren.
   Auf `RED.events.once("flows:started")` warten. → gehört in den Server.
2. **String-Werte gleich einer Knoten-ID werden als Referenz gelesen** (`name: "start"` bei
   `id: "start"` → „Circular config node dependency“). → M2T erzeugt IDs, die nie mit
   Werten kollidieren können (z. B. 16-stellig hex wie Node-RED selbst).
3. **`msg.operation` sickert durch.** Eine Operation, die ein vorheriger Knoten gesetzt hat,
   steuerte den nächsten `ddsr-call` mit. Regel: konfigurierte Operation gewinnt, `msg.operation`
   nur am generischen Knoten. → Besser noch: **M2T erzeugt je benutzter Eingangs-Operation
   eines `ServiceNode` einen eigenen `ddsr-call`** (Node-RED hat nur einen Eingang); dann ist
   `msg.operation` im generierten Flow überflüssig.
4. **Direktaufruf: sporadisch `fetch failed`** bei einem GET nach einem POST auf die
   Matter-Runtime (wiederverwendeter Keep-Alive-Socket). Ein Wiederholungsversuch für GET löst
   es. Bei diesem Fehler blieb Node 5 kurz eingeschaltet und wurde von Hand zurückgesetzt;
   der Spike stellt den Zustand jetzt am Ende immer selbst wieder her.
5. Der Pi-Broker bietet **SSE** unter `/ddsr/rest/events` (antwortet mit Keepalive). Damit ist
   Push für Registry-Ereignisse schon vor dem Messaging-Update möglich; Gerätezustand weiter
   per Abfrage (Readings = GET-Operationen ohne Pflichtparameter).
6. Auf dem Pi laufen schon **zwei Node-RED-Container** (`nodered`, `ddsr-tasmota-bridge`);
   frei sind ~390 MB von 920 MB. Ein drittes Node-RED (~100–140 MB) passt, aber knapp.

Nicht getestet: erneutes Deploy im laufenden Betrieb, Installation eines Pakets zur Laufzeit,
Lauf auf armhf.

## 2. Wiederverwendung (Abschnitt 4 des Konzepts)

**ddsr-ts-client** (`emf.services/ddsr-ts-client`): ESM, tsc/ES2022, `@emfts/core 0.3.0-next.4`.
`@ddsr/client` zieht `node:crypto`/`node:http` (Fingerprint, TLS) → nur serverseitig.
- Wiederverwenden (Server): `@ddsr/client` (Provider-Publish `api/ddsr-provider.ts:31`,
  Broker-HTTP, SSE `RestEventSource`), `@ddsr/flavor-rest` (`buildRequest`
  `request-builder.ts:39`, `restDispatcher` `operation-dispatch.ts:116` für die Anbieter-Seite),
  `@ddsr/model` (services-EPackage).
- `emitProvider` (`ddsr-codegen/src/emit.ts:307`) ist nur Build-Zeit-Codegenerierung → für
  dynamische Knoten nicht nutzbar; Muster für `ddsr-provide`: `examples/payment/provider.ts:70-141`.
- Fehlt: Browser-taugliche Einstiegsstelle, dynamischer Aufruf per Operationsname mit JSON,
  JSON-Body (flavor-rest sendet XMI, die Runtimes erwarten JSON).

**datasource-ddsr** (`daanse-board-ddsr/packages/datasource-ddsr`): browser-tauglich.
`readCatalog()` (`catalog/catalog.ts:35`), `servicesPackage()` lädt services.ecore zur Laufzeit
(`catalog/services.ts:52`), `operationCallsVia`/`buildRequest`/`invoke`
(`catalog/operations.ts:93,133,157`), `viaCallBase` (`:80`), Readings (`catalog/readings.ts:38`).
Doppelt zum TS-Client: Request-Bau (JSON vs. XMI), Katalog-Lesen, services-EPackage.

→ **Gemeinsamer Kern** (Vorschlag `@ddsr/catalog`, browser-tauglich, ohne `node:`-Importe):
services-EPackage, `readCatalog`, Operationsaufrufe mit callBase und JSON-/XMI-Body, Readings.
Nutzer: datasource-ddsr, ddsr-flow-Editor (Palette), ddsr-flow-Knoten (Server).

**Daanse Board** (nur gelesen): `@emfts/core ^0.3.0-next.6`, `@emfts/uimodel-composer
0.0.2-next.2`. Formulare aus EClass: `formFor(eClass)` (`buildForm.ts:83`), Composer
`packages/ui/vue/uimodel/src/composer.ts:68,84`. Ereignis-Aktionen `packages/lib/events`
(Ausdrücke als `new Function`, also JS). **Kein Graph-/Knoten-Editor** vorhanden → Canvas neu
(Vorschlag `@vue-flow/core`), Formulare aus dem Composer im Seitenpanel.
EMFTs-Versionen zwischen Board (`next.6`) und TS-Client (`next.4`) angleichen.

**Marks Regelsprache** (`emf.matter/docs/rule-language.md`): QVT-O-Syntax mit OCL über
Live-Modelle, beim Laden gegen das Metamodell geprüft; Trigger (`on change`, `on event`,
`every`), Timing (`after`, `for`, `throttle`), Outcome (Handler, CloudEvent, ChangeSet); Regeln
sind selbst Modellinstanzen; grafischer Editor auf emf.ts/Composer geplant.
Überschneidung: Binding-Ausdrücke ↔ OCL, Trigger ↔ `ddsr-in`, Timing ↔ delay/trigger-Knoten,
Outcome-Invoke ↔ `ddsr-call`.

## 3. Broker-REST (aus Code, am Pi geprüft wo markiert)

| Zweck | Aufruf |
|---|---|
| Katalog + Implementierungen (geprüft) | `GET {base}/catalog` → XMI, `RemoteServiceRegistry` + `ServiceProvider`-Wurzeln |
| Vertrag | `GET {base}/catalog/{name}?fingerprint=`, `POST {base}/catalog/` (`X-DDSR-Requestor`) |
| Anmelden / Ändern / Zurückziehen | `POST` / `PUT {base}/implementations/`, `POST {base}/implementations/withdraw` (XMI) |
| Suche | `GET {base}/references?interface=&filter=&flavors=` |
| Ereignisse (geprüft) | `GET {base}/events` (SSE) |
| Operationsaufruf (geprüft) | `{host}{basePath}{path}`, via Relay `{callBase}/runtime/{host:port}{basePath}{path}` |
