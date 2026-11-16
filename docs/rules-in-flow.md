# Marks Regelsprache im Flow-Editor (Entwurf zur Diskussion)

Stand 2026-11-16. **Entschieden:** eigenes, BPMN-orientiertes Metamodell (`metamodel.md`); Mark
bekommt es zur Ansicht. Der Abschnitt „gemeinsames Metamodell“ unten ist damit erledigt.

Vorgabe von Markus: Die Regelsprache aus `emf.matter/docs/rule-language.md`
muss im Editor abbildbar sein, gegebenenfalls als eigene Knoten.

## Ausgangslage

- Die Regelsprache ist eine **Idee** (Status 2026-10-31). Geplant ist sie in Java (Fennec m2x,
  QVT-O-Interpreter), ein Metamodell gibt es bisher nur als Skizze (`RuleSet`, `Rule`,
  `Trigger`, `Timing`, `Outcome`, `RuleFiring`).
- In TypeScript gibt es schon: `@emfts/ocl.engine` (OCL auswerten), `@emfts/ocl.langium` und
  `@emfts/ocl.lsp.worker` (Parser, Prüfung, Editor im Browser), `@emfts/qvt.langium`
  (QVT-O parsen und gegen Metamodelle prüfen, **kein** Interpreter).
- Eine Regel hat dieselbe Form wie ein kleiner Flow: Auslöser → Bedingung (OCL) → Zeitverhalten
  → Ergebnis.

| Regel | Flow-Gegenstück |
|---|---|
| Trigger `on change`, abgeleitet | `ServiceNode` `OBSERVER` (`ddsr-in`) |
| `every`, `at` | Zeitgeber-Knoten (Node-RED `inject`) |
| `on event(type)` | CloudEvent-Eingang (`ddsr-event-in`) |
| Guard (`when`, OCL) | **OCL-Bedingung** (neuer Knoten, `@emfts/ocl.engine`) |
| `after`, `for`, `throttle` | Zeit-Knoten (Node-RED `delay`/`trigger`, oder eigene) |
| virtueller Sensor (`property`) | **OCL-Ableitung** (neuer Knoten), Wert im Flow-Kontext |
| Outcome Aufruf (`invoke`) | `ServiceNode` `CONSUMER` (`ddsr-call`) |
| Outcome CloudEvent | CloudEvent-Ausgang (`ddsr-event-out`) |
| Outcome Java-Handler | – (nur in der Java-Engine) |

## Vorschlag: drei Stufen, ein gemeinsames Metamodell

**Stufe A – Regelbausteine als Knoten (Phase 3).** OCL-Bedingung, OCL-Ableitung,
Zeit-Knoten und CloudEvent-Ein-/Ausgang werden Knotentypen im Flow. Die Begriffe und Felder
übernehmen wir aus Marks Skizze (`Trigger`, `Timing`, `Outcome`). Ausgeführt wird im
eingebetteten Node-RED, OCL mit `@emfts/ocl.engine`.

**Stufe B – `RuleNode` als zusammengesetzter Knoten.** Ein Knoten, der eine `Rule` enthält
(Instanz des Regel-Metamodells): auf der Fläche ein Kasten, aufgeklappt die Bausteine aus
Stufe A. Die Transformation erzeugt daraus Node-RED-Knoten. Die Regel bleibt ein Modell und
kann auch in Textform (QVT-O, `@emfts/qvt.langium`) gelesen und geschrieben werden.

**Stufe C – Ausführung wahlweise in der Java-Engine.** Sobald Marks Engine läuft, kann ein
`RuleNode` dort ausgeführt werden („deploy to rule engine“). Der Flow ist dann mit der Regel nur
noch über CloudEvents verbunden (`on event` hinein, `emit cloudevent` heraus).

Voraussetzung für B und C: **ein** Regel-Metamodell (`rules.ecore`), das Java und EMFTs beide
laden. Es sollte nicht zweimal entstehen. Vorschlag: Wir schreiben den Entwurf mit Mark
gemeinsam und legen ihn bei ihm ab (m2x), ddsr-flow importiert ihn.

## Was dafür gelöst werden muss

1. **Typisierte Nutzdaten.** OCL braucht EObjects mit Typen. Der Katalog nennt die eTypes nur
   per nsURI, der Broker liefert die `.ecore` nicht (Ticket-Entwurf T5). Bis dahin: Metamodelle
   lokal (z. B. aus emf.matter) einbinden.
2. **Zustand über Zeit.** `@pre`, `changed`, `heldFor`, Fensterfunktionen brauchen den
   vorherigen Wert bzw. eine Historie, im Node-RED-Kontext pro Knoten. Stufe A: nur `@pre`
   und `changed`.
3. **Live-Modell vs. Nachrichten.** Marks Regeln arbeiten auf einem Live-Modell (`inout`), ein
   Flow auf Nachrichten. Für Stufe A ist der Kontext der OCL-Ausdrücke die Nachricht (`self` =
   Payload als EObject); ein Live-Modell aller Geräte kommt mit Messaging (Push).

## Fragen an Mark

- Wann entsteht `rules.ecore`, und dürfen wir den Entwurf mitschreiben?
- Ist `@emfts/qvt.langium` die Textform, die er für Regeln vorsieht (Grammatik `QvtRules`)?
- Soll eine Regel auch ohne Java-Engine (nur im Flow, Stufe A/B) gültig sein?
