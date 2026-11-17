# Engine – Kern der Modellwelt (2026-11-17)

Umsetzung von Entscheidung 8 (Markus, 17.11.): eine **eigene Engine** führt Instanzquellen und
Instanz-Boxen aus, nicht Node-RED. Vertrag: `models-and-instances.md` Abschnitte 4, 5, 7, 9.

## Was steht

| Teil | Inhalt |
|---|---|
| Metamodell | `flow:InstanceSource` (abstrakt, `classifier`), `flow:InstanceBox` (`SubProcess`: `classifier`, `selector` als `FormalExpression` OCL/JavaScript/Glob, `callTimeout`), `ddsr:DdsrInstanceSource` (`broker`, `pollInterval`). `classifier` ist ein Katalogverweis (`ddsr://contracts#Vertrag`, später auch `nsURI#//Klasse`). Code neu erzeugt (`pnpm generate`), `DdsrInstance` unverändert |
| `packages/engine` (`@ddsr-flow/engine`, nur Node) | `Engine.deploy(defs, name)` / `undeploy(name)`, mehrere Modelle zugleich, `status()`, Ereignisse (`onEvent`). Je Box und passender Instanz eine **Aktivierung** mit eigenem `AbortSignal` |
| Aufrufe | asynchron mit Lieferart **ONCE** (Ergebnis oder Fehler, Zeitlimit), **STREAM** (Werte bis Ende/Abbruch), **NONE** (senden). DDSR: `VALUE`/`PROMISE` → ONCE, `STREAM`/`BROADCAST` → STREAM |
| Elemente in der Box | Start (einmal je Aktivierung, Wert = Instanz), Operations-Eingang (Aufruf; ein Parameter: der Wert, mehrere: Objekt oder je `services:Parameter`), Operations-Ausgang (Ergebnis, Stromwert, Attribut, deklarierte Exception), `ExclusiveGateway` (OCL/JS), Warten (`timeDuration`), `ScriptTask` (OCL/JS), Ende |
| Exception-Ausgang | `BoundaryEvent` + `ErrorEventDefinition` an der Box (`errorCode` leer = alle, sonst Art oder Exception-Name). Arten: `call`, `timeout`, `declared`, `stream`, `script`, `selector`. Ohne Ausgang: Ereignis `unhandled` |
| Strenge Typen | `validate(defs, { types })`: Typ am Draht aus dem Ausgang (Rückgabetyp, Klasse beim Start, Weiche/Warten reichen durch, Skript = beliebig) gegen Parametertyp; kein impliziter Cast. Quelle → Box nur bei gleicher Klasse. `oracleFromCatalog(catalogModel(...))` |
| DDSR-Quelle | `DdsrConnector` über `FlowClient`: Anfangsbestand aus dem Katalog, dann Registry-Ereignisse (MQTT/SSE; ohne: Katalog alle `pollInterval`); Abgleich per Vergleich, `UNREGISTERING`/`RETIRED` entfernen sofort |
| Server | Modelle mit Instanzquelle/Box gehen an die Engine (Typprüfung mit den Katalogen ihrer Broker), alle anderen wie bisher an Node-RED. `GET /api/engine`: Boxen, aktive Instanzen, letzte Ereignisse. `preview` → 409 für Engine-Modelle |
| `messaging/testing` | `startVirtualPlug({ prefix })`: anderer Präfix der Implementierungs-ID (`plug:c`) |

Selektor: `self` ist die Instanz als JSON (`id`, `name` = Implementierungs-ID, `label`,
`provider`, `contracts`, `properties`); `name.startsWith('vplug')` geht in OCL.

Tests: **156 grün** (main vorher 139): 13 Engine-Unit-Tests mit Fake-Quelle, 1 Live-Abnahme,
1 Server-Test, Metamodell-Tests. Live-Tests werden ohne lokalen Stack übersprungen.

## Abnahme (live, lokal)

Beispielmodell `packages/engine/test/fixtures/virtual-plug-box.xmi`: Box „VirtualPlug“,
`changes` → Weiche (`self = true`) → 1 s → Skript `false` → `setOn`. Drei Steckdosen; damit die
`vplug:accept` des Hauptservers nicht geschaltet wird, tragen die IDs ein Lauf-Kennzeichen
(`vplug:e<pid>a`, `vplug:e<pid>b`, `plug:e<pid>c`, Selektor `name.startsWith('vplug:e<pid>')`).

| Schritt | Ergebnis | Zeit |
|---|---|---|
| Deploy → `changes` von a und b abonniert | 2 Aktivierungen, c nicht ausgewählt | 815 ms |
| a, b, c ein | a und b aus, c bleibt an (1,5 s geprüft) | 1065 ms |
| `vplug:…d` zur Laufzeit angemeldet | gefunden, abonniert | 77 ms |
| d ein | d aus | 1043 ms |
| a ein, während des Wartens abgemeldet | Aktivierung endet, Timer abgebrochen, kein Aufruf, keine Exception | 30 ms |

Dazu über den Server auf `:1891` (eigene Instanz): Modell abgelegt (keine Probleme, Typen aus
dem lokalen Katalog), deployt (`engine: true`), Steckdose nach **1033–1043 ms** aus.

## Befunde

- Der Katalog kann einem Registry-Ereignis nachlaufen: die Quelle liest nach jedem Ereignis
  sofort und noch einmal nach 0,5 s und 2 s.
- DDSR kennt keine Lieferart ohne Antwort; NONE ist für Node-RED-Stücke gedacht.
- Ein abgebrochener Aufruf läuft beim Anbieter weiter; die Engine verwirft nur die Antwort.

## Offen

- ~~Editor: Box mit Selektor-Badge, Ports an Operationen, Exception-Ausgang am Rand, Quelle~~ → `editor-boxes.md`.
- Serialisierer/Cast und Node-RED-Adapter; Unterklassen bei der Klassenprüfung (`EClass`).
- Attribut-Typen am Draht (braucht die Pakete der Ergebnisklassen), Anbieter-Seite in der Engine.
- `ddsr:DdsrInstance` beim Öffnen in Box + Quelle umwandeln; Beispiele auf die Engine umziehen.
