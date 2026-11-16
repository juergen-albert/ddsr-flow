# Phase 2 – Ergebnisse (2026-11-16)

## Was steht

| Paket | Inhalt |
|---|---|
| `packages/catalog` (`@ddsr-flow/catalog`) | Katalog-Kern aus datasource-ddsr übernommen (Änderungen markiert): Katalog lesen (services.ecore eingebettet, Byte-Gleichheit zu emf.services geprüft), Vertrag/Implementierung per Name und Glob, REST-Aufruf mit Relay, JSON-Body (ein modelliertes Argument = Body), Readings; `Broker` mit Katalog-Cache, `invoke` (GET einmal wiederholt, POST nie), `state` |
| `packages/ocl` (`@ddsr-flow/ocl`) | OCL aus `@emfts/ocl.langium` + `ocl.engine`, mit esbuild gebündelt (die Pakete laden in Node nicht); `now()` → Variable `now`, `self.x@pre` → `previous.x` |
| `packages/node-red-contrib-ddsr` | `ddsr-broker`, `ddsr-call` (Bindings JS/JSONata/OCL, `multiple`, `msg.ddsrException`), `ddsr-in` (Abfrage, meldet erste Lesung und jede Änderung mit `msg.previous`), `flow-condition`, `flow-switch`, `flow-script` (OCL) |
| `packages/server` (`@ddsr-flow/server`) | eingebettetes Node-RED, REST-API (Ablage, Prüfung inkl. Katalog, Vorschau, Deploy/Undeploy mehrerer Modelle ohne Neustart, Palette, Paketinstallation, Katalog-Sicht); `pnpm --filter @ddsr-flow/server start` |

Tests: 83 grün (`pnpm test`); Node-RED-Knoten und Server gegen eingebettetes Node-RED mit
gefälschtem Netz.

**Abnahme (live, Pi über Relay):** Server lokal gestartet, `toggle-twice.xmi` per `PUT` abgelegt
(Katalogprüfung: keine Probleme), per `POST …/deploy` deployt → `FLOW DONE OK`, `matter:2/1`
vorher und nachher `false`. Laufzeit-Installation von `node-red-node-random` ohne Neustart.

## Befunde

- **Node-RED 4.0.9, erneutes Full-Deploy:** fügt das neue Flow einem laufenden Tab einen
  `catch` mit `scope` hinzu, hat der Tab danach keine Knoten (`Flow.start`, `diff.rewired`).
  Der Server deployt deshalb zweistufig (leer, dann neu). Upstream noch nicht gemeldet.
- **OCL-Pakete** (`docs/tickets-ocl.md`, nicht angelegt): Importe ohne Dateiendung, fest
  gepinnte Abhängigkeiten (zwei Kopien → jedes Ergebnis ungültig; per `pnpm.overrides`
  vereinheitlicht), keine Bibliotheksoperationen (`now()`), keine Typprüfung, kein `@pre`;
  `pre` ist Schlüsselwort (Variable heißt `previous`).
- `callBase` bedeutet jetzt wie in datasource-ddsr das volle Relay-Präfix
  (`http://pi:8096/runtime`).
- Matter-Metamodelle: `clusters.ecore` (125 Unterpakete, eigene nsURIs `…/1.6.1/cluster/<name>`)
  in emf.matter bzw. `matter-model/`; der Katalog verweist aber auf `…/clusters#//onoff/X` –
  diese Form löst `@emfts/core` nicht auf. OCL arbeitet deshalb vorerst auf JSON (ohne Typen).

## Offen für die nächsten Phasen

- OCL-Typprüfung gegen die eTypes (braucht Metamodelle vom Broker, T5, und Typprüfung, O4).
- `ddsr-in` per Push (SSE `/events`, später Messaging) statt Abfrage.
- Selektor-Filter (LDAP) noch nicht unterstützt (Fehler zur Laufzeit).
- Server ohne Authentifizierung, nur `127.0.0.1` – vor jedem Betrieb im Netz klären.
