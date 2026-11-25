# Zustandsautomat (Bündel states, Stand 2026-11-25)

Bündel `@ddsr-flow/engine-states` (`packages/engine-states`), EPackage `states`
(`packages/flow-model/model/states.ecore`, nsURI `http://eclipse.org/fennec/flow/states/1.0`, Präfix
`states`, Einstieg `@ddsr-flow/model/states`). Element **State machine** (`states:StateMachineTask`,
Unterklasse von `flow:Task`), Palette Gruppe „Flow“.

## Modell

| Klasse | Inhalt |
|---|---|
| `StateMachineTask` | `states` (Liste `State`), `transitions` (Liste `Transition`, Reihenfolge = Reihenfolge der Prüfung) |
| `State` | `name` (eindeutig), `initial` (genau einer), `timeout` (ISO-8601-Dauer, leer: keiner) |
| `Transition` | `from`, `to` (Namen der Zustände), `trigger` (`TOKEN`, `TIMEOUT`, `SIGNAL`), `guard` (`FormalExpression`, Rolle CONDITION, jede registrierte Sprache; leer: immer), `signal` (Name, nur bei `SIGNAL`) |

Ausgänge: **ein Ausgang je Zustand**. Ein Draht aus dem Automaten trägt `sourcePort` = Name des
Zustands (wie die Ausgänge eines Node-RED-Knotens). Umbenennen im Inspektor zieht Übergänge und Drähte
mit.

Eingänge: **zwei**, am linken Rand unter dem Kopf. Ein Draht in den Automaten trägt
`targetPort` (neues Attribut `flow:SequenceFlow.targetPort`, Gegenstück zu `sourcePort`):

| `targetPort` | Eingang | Wirkung |
|---|---|---|
| `transition` oder leer | transition | Übergang prüfen (wie bisher der einzige Eingang) |
| `event` | event | Token geht aus dem Ausgang des **aktuellen** Zustands, ohne Übergang |
| anderer Wert | – | Fehler der Prüfung |

Ein Draht ohne `targetPort` geht an `transition`: Modelle von vor dem Eingang `event` laufen unverändert.
Im Editor: Draht auf den Griff „transition“ oder „event“ ziehen (Loslassen auf dem Körper des Knotens =
`transition`).

## Verhalten

- **Je Instanz ein Zustand** (Schlüssel `msg.instanceId`; ein Token ohne Instanz: ein gemeinsamer
  Zustand, Schlüssel `''`). Eine neue Instanz beginnt im Anfangszustand (Ereignis `state-changed`,
  `value: initial`).
- **Token kommt am Eingang `transition` an:** der erste `TOKEN`-Übergang des aktuellen Zustands, dessen Guard `true` ergibt.
  Im Guard: der Wert (OCL `self`, JavaScript `payload`), `msg.instanceId`, `msg.state` (aktueller
  Zustand). Ein Fehler im Guard ist ein Fehler des Tokens (Exception-Ausgang der Box, sonst `unhandled`).
- **Kein Übergang passt:** das Token endet mit Ereignis `filtered` („no transition from state …“),
  wie beim Filter. Kein eigener Ausgang „unverändert“ (Entscheidung dieses Schritts: weniger Ports,
  dasselbe Verhalten wie Filter; wer „unverändert“ braucht, nimmt einen Selbst-Übergang).
- **Token kommt am Eingang `event` an:** es geht aus dem Ausgang des aktuellen Zustands der Instanz
  hinaus. Kein Zustandswechsel, kein Ereignis `state-changed`, kein Neustart des Timeouts, kein
  Speichern; letzter Wert und letztes Token der Instanz (für Timeout und Signal) bleiben unverändert.
  Kennt der Automat die Instanz noch nicht, beginnt sie im Anfangszustand (`state-changed`, `value:
  initial`) und das Token geht aus dem Ausgang des Anfangszustands. Ohne Draht am aktuellen Zustand:
  kein Token (endet still, kein `filtered`). Kein eigenes Live-Ereignis (die Bewegung des Tokens zeigt
  die Live-Ansicht wie sonst).
- **Timeout:** beim Eintritt in einen Zustand mit `timeout` startet ein Timer (Uhr der Engine). Läuft er
  ab, gilt der erste `TIMEOUT`-Übergang dieses Zustands mit wahrem Guard (Guard sieht den letzten Wert
  der Instanz). Jeder Übergang (auch in denselben Zustand) startet den Timer neu, ein Token am Eingang
  `event` nicht.
- **Signal:** ein `SIGNAL`-Übergang wartet auf das Signal mit seinem Namen (Transport des Bündels
  signals, LOCAL). Signal mit Instanz: nur diese Instanz; ohne Instanz: jede Instanz, die der Automat
  kennt. Ohne Bündel signals startet ein Modell mit Signal-Übergängen nicht.
- **Ausgabe:** bei jedem Übergang geht ein Token aus dem Ausgang des Zielzustands. Bei `TOKEN` ist es
  das ankommende Token; bei Timeout und Signal eine Kopie des letzten Tokens der Instanz (gleiche
  Herkunft: an einer Box ruft es dieselben Instanzen), sonst (keins, oder seine Instanz ist weg) ein
  Token von außen mit `msg.instanceId`/`msg.instance`. Ohne Draht am Zielzustand: kein Token.
- **Wert (payload) des Tokens:**

  ```json
  { "state": "an", "from": "aus", "trigger": "token", "instanceId": "matter:1/2", "value": { "occupancy": { "occupied": true } } }
  ```

  Am Eingang `event`: `trigger` = `event`, `from` = `state` = aktueller Zustand, `value` = Wert des Tokens:

  ```json
  { "state": "an", "from": "an", "trigger": "event", "instanceId": "matter:1/2", "value": { "watt": 5 } }
  ```

  `trigger`: `token`, `timeout`, `signal`, `event`; `instanceId` fehlt beim gemeinsamen Zustand; `value`: der
  Wert des Tokens bzw. des Signals, beim Timeout der letzte Wert der Instanz (nach einem Neustart
  `null`). Ein Box-Eingang mit einem Parameter bekommt diesen Wert; für `setOn(on)` also davor ein
  Skript `true`/`false` (siehe Beispiel).
- **Ereignis `state-changed`** (neu im Spurmodell, `engine.ecore` `StateChanged`): `element`,
  `instance`, `name` (neuer Zustand), `from`, `value` (`token`, `timeout`, `signal`, `initial`,
  `restored`), `message` (z. B. `aus → an`).

## Persistenz

Dienst `flow.states.store` (`StateStore`: `load`, `save`, `remove`). Der Server gibt einen
`FileStateStore`: **`<Datenordner>/states/<deployment>.json`**

```json
{ "version": 1, "deployment": "licht", "saved": "2026-11-25T12:00:00.000Z",
  "machines": { "sm": { "matter:1/2": { "state": "nachlauf", "since": 1795608716425 } } } }
```

- Geschrieben bei Änderung, entprellt (`SAVE_DELAY_MS` = 1 s, Uhr der Engine), und beim Stopp des Deploys
  (Undeploy, neues Deploy, Stopp des Servers). Schreiben über Temp-Datei + Umbenennen.
- Gelesen beim Deploy (auch nach einem Neustart des Servers). Ein Zustand, den es im Modell nicht mehr
  gibt: Anfangszustand (Ereignis `state-changed` `restored` mit Meldung). Ein Automat, den es nicht mehr
  gibt: seine Zustände entfallen beim nächsten Schreiben. Ein laufender Timeout läuft mit der Restzeit
  weiter (`since` + Dauer).
- `DELETE /api/flows/:name` löscht die Datei mit. Undeploy behält sie (ein neues Deploy setzt fort).
- Ohne Dienst (Tests, andere Engine): Zustände nur im Speicher.

## Live-Ansicht

`LiveState.states` (`engine/src/live.ts`, aus `state-changed`): je Element, je Instanz der Zustand.
Der Editor zeigt in jeder Zustandszeile die Chips der Instanzen, die gerade dort sind (Farbe der
Instanz, Aufleuchten bei Wechsel, „+n“); Klick öffnet die Instanz-Ansicht, wenn eine Box die Instanz
kennt. Der gemeinsame Zustand heißt „all“.

## Prüfung

Mindestens ein Zustand; genau ein Anfangszustand; Namen nicht leer und eindeutig; Timeout eine
gültige Dauer > 0; `from`/`to` existieren; `TIMEOUT` nur aus einem Zustand mit Timeout; `SIGNAL` braucht
einen Namen; Guards: Sprache registriert und Syntax (über `ValidationContext.expression`); jeder Draht
aus dem Automaten beginnt am Ausgang eines bestehenden Zustands; jeder Draht in den Automaten endet an
`transition` (oder ohne `targetPort`) oder `event`. Warnung: Timeout ohne Timeout-Übergang. Im Editor:
Draht nur aus einem Zustandsausgang und nur an einen der beiden Eingänge.

## Beispiel: Bewegungslicht je Melder

1. Quelle der Melder → Box (Klasse des Melders, Ausgang `occupancy`/`changes`) → **State machine**.
2. Zustände: `aus` (Anfang), `an`, `nachlauf` (Timeout `PT30S`).
3. Übergänge: `aus → an` Guard `self.occupancy.occupied = true`; `an → nachlauf` Guard
   `self.occupancy.occupied = false`; `nachlauf → an` Guard `self.occupancy.occupied = true`;
   `nachlauf → aus` Trigger timeout.
4. Ausgang `an` → Skript `true` → Box der Steckdose `setOn`; Ausgang `aus` → Skript `false` → `setOn`.

Getestet in `packages/engine-states/test/states.test.ts` (virtuelle Zeit, Fake-Quelle) und
`packages/server/test/states.test.ts` (Neustart des Servers).
