# Phase 1 – Ergebnisse (2026-11-16)

## Was steht

| Paket | Inhalt |
|---|---|
| `packages/flow-model` (`@ddsr-flow/model`) | `flow.ecore` (BPMN-orientiert), `ddsr.ecore`, `red.ecore`; Code mit `@emfts/codegen 0.0.2-next.14` auf `@emfts/core 0.3.0-next.6` (wie das Board); `saveXmi`/`loadXmi` |
| `packages/m2t` (`@ddsr-flow/m2t`) | `validate(defs)` → Probleme; `toFlows(defs)` / `toFlowsJson(defs)` → `flows.json`, deterministisch, browsertauglich |

Tests (`pnpm test`, 52 grün):
- XMI-Rundlauf und deterministisches XMI;
- Schutztest gegen die Generatorfehler (Feature-IDs, Listen) für alle 41 konkreten Klassen;
- Golden-Files `packages/m2t/test/golden/*.flows.json` (von Hand geprüft), XMI-Rundlauf ergibt
  dieselben Flows, Verdrahtung nur auf vorhandene Knoten, keine ID gleich einem Wert,
  `catch` auf den angehängten Task begrenzt, ungültiges Modell wird mit Gründen abgelehnt.

**Abnahme:** der generierte `toggle-twice.flows.json` lief im eingebetteten Node-RED
(`spike/run.mjs`) gegen den Pi über das Relay: lesen, umschalten, prüfen (Gateway),
zurückschalten, lesen → `FLOW DONE OK`, `matter:2/1` wie vorgefunden.

## Abbildung (umgesetzt)

| Modell | Node-RED |
|---|---|
| `Process` | `tab` |
| `Rule` / `SubProcess` | `group` im selben Tab (`enabled = false` → Gruppe deaktiviert) |
| `ddsr:Broker` | Config-Knoten `ddsr-broker` |
| `StartEvent` ohne / mit Timer (`timeDuration`, `timeCycle R/PTn`) | `inject` (einmal bzw. wiederholt) |
| `StartEvent` + `DdsrStateEventDefinition` (+ `ConditionalEventDefinition`) | `ddsr-in` (+ Bedingung) |
| `CatchEvent.throttle` | `delay` (rate, verwirft) |
| `IntermediateCatchEvent` + Timer | `delay` |
| `DdsrServiceTask` | `ddsr-call` (eine Operation) mit `inputs` aus den Bindings |
| `ScriptTask` JS / OCL | `function` / `flow-script` |
| `ExclusiveGateway` JS / JSONata / OCL | `function` mit n Ausgängen / `switch` / `flow-switch` |
| Bedingung JS / JSONata / OCL | `function` / `switch` / `flow-condition` |
| `BoundaryEvent` + Error (`errorCode`) | `catch` mit `scope` (+ `switch` auf `msg.ddsrException`) |
| `EndEvent` ohne Definition | – |
| `red:RedTask`, `red:RedConfig` | der Knotentyp mit seinen Eigenschaften |

Noch nicht abgebildet (Validierung meldet es): Message-/Signal-/Lifecycle-/Change-Ereignisse,
`SendTask`, `BusinessRuleTask`, `ParallelGateway`, `EventBasedGateway`, `timeDate`, `holdFor`,
End-Ereignisse mit Definition. `JavaServiceTask` läuft grundsätzlich nicht in Node-RED.

## Änderungen am Metamodell in Phase 1

- `FlowNode.incoming/outgoing` entfernt (der Generator speichert abgeleitete Merkmale, C3).
- `FlowElementsContainer` ohne Oberklasse (Rauten-Vererbung bricht die Feature-IDs, C2).
- `BaseElement.id` optional wie in BPMN; Pflicht für Definitions, Root- und Flow-Elemente.
- `ContractRef.resolved`, `DdsrProvider.ownContract` als `EObject` (T6).

## Probleme / offen

- **Generator:** C1 per `pnpm patch` behoben, C2/C3 im Modell umgangen
  (`tickets-emfts-codegen.md`, noch nicht angelegt).
- **Laufzeit-Knoten fehlen:** `ddsr-in`, `flow-condition`, `flow-switch`, `flow-script` (OCL mit
  `@emfts/ocl.engine`) und Bindings in `ddsr-call` → Phase 2. `spike/nodes` kann nur
  `ddsr-broker` + `ddsr-call` (Body `{}`).
- **Prüfung gegen den Katalog** (Vertrag/Operation vorhanden, Fingerabdruck) → Phase 2 mit
  `@ddsr/catalog`.
- Layout (`x`/`y`) steht noch im Modell (BPMNDI später).
