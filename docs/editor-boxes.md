# Editor: Instanz-Boxen und Instanzquellen (2026-11-17)

Umsetzung von `models-and-instances.md` Abschnitte 4–5 im Editor (`packages/editor`).

## Anlegen
- **Ansicht „Modelle“**: eine DDSR-Klasse (Vertrag) auf die Fläche ziehen → Instanz-Box der
  Klasse (`classifier` = Katalogverweis, Selektor leer = alle Instanzen). Gibt es für Broker und
  Klasse noch keine `ddsr:DdsrInstanceSource`, legt der Editor sie links daneben an und
  verdrahtet sie mit dem Eingang „Instanzen“. Eine zweite Box derselben Klasse nutzt die Quelle mit.
- **Bausteine → Instanzen → „Instanzquelle DDSR“**: Quelle ohne Klasse; Klasse im Inspektor wählen.
- Elemente, die man in den Rahmen zieht, gehören zur Box (Inhalt je Aktivierung).

## Darstellung der Box
- Rahmen mit Klassenname im Kopf; **Selektor-Badge** oben links (Ausdruck oder „alle“). Klick auf
  das Badge wählt die Box und setzt den Fokus in das Selektor-Feld des Inspektors (Sprache: OCL,
  JavaScript, Muster/Glob; OCL wird nicht ins XMI geschrieben, leer = kein Selektor).
- **Regel der Ports (Entscheidung 17.11.): Sicht von innen, wie ein BPMN-Unterprozess.**
  - linker Rand oben: äußerer Eingang **„Instanzen“** (Draht von der Quelle), abgesetzt;
  - linker Rand darunter: was von der Instanz in die Box kommt – Ergebnisse, Strom-/Broadcast-Werte,
    Attribute, deklarierte Exceptions (`isOn → boolean`, `changes → boolean`);
  - rechter Rand: Aufrufe der Instanz (`setOn(on)`, Parameter-Eingänge);
  - unterer Rand: **Exception-Ausgang** (`BoundaryEvent` + `ErrorEventDefinition`; entsteht beim
    ersten Draht von dort).
  Drähte innen laufen also von links nach rechts. Im XMI: `sourceRef`/`targetRef` = Box,
  `sourceElement`/`targetElement` = Operation, der Draht liegt in der Box (wie im Engine-Fixture).

## Typen
- Draht Quelle → Box hat den Typ **„Instanzen von X“** (Farbe „Klasse“). Abgelehnt: Quelle in eine
  Box einer anderen Klasse, Quelle in ein anderes Element, anderer Wert in den Eingang „Instanzen“,
  Box-Port zu einem Element außerhalb der Box, Draht in eine Quelle.
- Modelle mit Quelle/Box prüft der Editor mit der Strukturprüfung der Engine
  (`@ddsr-flow/engine/validate`), nicht mit der Node-RED-Transformation.

## Live
- **Quelle wählen**: Inspektor zeigt alle Implementierungen der Klasse (Katalog, alle 3 s neu
  gelesen, `GET /api/catalog?refresh=1`), registriert oder nicht, und je angeschlossener Box, ob sie
  ausgewählt ist: nach dem Deploy laut Engine (`● aktiv`), vorher als Vorschau (Glob, JavaScript,
  OCL nur `name.startsWith/endsWith('…')` und `name = '…'`, sonst „?“).
- Läuft das Modell in der Engine: an der Box „n aktiv“ (Abfrage `GET /api/engine` alle 1,5 s),
  Statuszeile „deployt: Engine“, Zustand „läuft (Engine)“.
