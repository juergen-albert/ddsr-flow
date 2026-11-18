# Live-Ansicht: Instanzen, Tokens, innerer Zustand

Stand der Umsetzung: Abschnitt 7.

Stand 2026-11-17. Auftrag Markus: Instanzen und ihren inneren Zustand darstellen; Anleihen bei
BPMN (Punkte/Tokens, die durch den Prozess laufen); anklicken und hineinschauen.

## 1. Was die Engine schon weiß

Die Engine kennt zu jedem Zeitpunkt (Ereignisse in `GET /api/engine`, bald als Strom
`/api/engine/events`):
- **Instanzen** je Box: hinzugekommen, ausgewählt (aktiv), entfernt.
- **Tokens**: jeder laufende Ablauf hat eine Herkunft (Box + Instanz), steht an einem Element
  (wartet im Timer, wartet auf eine Antwort, …) und trägt einen Wert.
- **Aufrufe und Ergebnisse** je Instanz (`call`, `result`, Fehler), Timer (`timer-started`).

Es fehlt nur die Darstellung. Nichts davon gehört ins Modell; es ist Laufzeit-Anzeige.

## 2. Drei Ebenen

**a) Tokens auf der Fläche (BPMN-Token-Simulation / Cockpit).**
- Jeder laufende Ablauf ist ein **Punkt** am Element, an dem er gerade steht; beim Weitergehen
  läuft der Punkt kurz den Draht entlang.
- **Farbe = Instanz** (feste Farbe je Instanz-ID), so sieht man, welche Steckdose gerade wo ist.
- Stehen viele an einem Element: **Zähler** statt vieler Punkte (wie Camunda Cockpit: „3“ am
  Timer). Daneben klein: abgeschlossene Durchläufe, Fehler (rot).
- Timer zeigen die **Restzeit** am Punkt (Ring, der abläuft).

**b) Instanzen an der Box.**
- Statt nur „1 aktiv“: eine **Leiste kleiner Chips** unter dem Kopf, einer je ausgewählter
  Instanz (Farbe wie ihre Tokens, Kurzname `2/1`), Status als Punkt (registriert / weg /
  Fehler). Kurz aufleuchten, wenn sich ihr Zustand ändert.
- Viele Instanzen: die ersten n Chips und „+12“.

**c) Hineinschauen (Klick).**
- **Klick auf einen Instanz-Chip** öffnet die **Instanz-Ansicht** (Seitenleiste rechts):
  - Kopf: ID, Name, Anbieter, Klasse, registriert seit.
  - **Innerer Zustand**: letzter bekannter Zustand als Objekt – bei bekanntem Metamodell als
    Formular aus der `EClass` (Composer, wie der Inspektor), sonst als JSON-Baum. Quelle: letzte
    Ergebnisse lesender Operationen und gepushte Werte. Geänderte Felder markiert.
  - **Laufende Tokens** dieser Instanz: wo sie stehen, Wert, Restzeit; Klick springt hin.
  - **Verlauf**: die letzten Ereignisse (Aufruf, Ergebnis, Fehler, Log) mit Zeit.
- **Klick auf einen Token-Punkt** öffnet die **Token-Ansicht**: Herkunft (Instanz), aktuelles
  Element, getragener Wert, Weg bisher (Elemente mit Zeiten), Restzeit.
- **Instanz hervorheben**: Ist eine Instanz gewählt, werden ihre Tokens und Drähte betont, die
  anderen blass.

## 3. Ergänzungen

- **Log-Knoten** (in Arbeit) füttert dieselbe Ansicht: Log-Einträge erscheinen im Verlauf der
  Instanz.
- **Zeitleiste / Wiedergabe** (später): die Ereignisse sind gespeichert; mit einem Schieber
  lässt sich ein Ablauf nachträglich abspielen (Fehlersuche).
- **Instanzquelle**: ihre Live-Liste (schon da) bekommt dieselben Chips und denselben Klick.

## 4. Technik (kurz)

- Server: Ereignisstrom (SSE) statt Abfrage; je Token eine ID, Ereignisse `token-moved`
  (Element, Wert) und `token-ended`; je Instanz der zuletzt bekannte Zustand.
- Editor: eine Schicht über der Fläche für Punkte und Animation; Zustand der Ansicht getrennt
  vom Modell.

## 5. Entscheidungen Markus (2026-11-17)

1. **Bewegung: ja**, Punkte wandern animiert über die Drähte.
2. **Verlauf je Feld: später**, aber jetzt schon vorsehen (Ereignisse mit Zeit speichern).
3. **Kein eigenes Abfragen durch die Engine**: lesende Operationen nur, wenn der Flow sie
   auslöst; ggf. mit einem eigenen Draht dafür. Der innere Zustand zeigt, was dabei ankommt.

## 6. Ursprüngliche Fragen

1. Punkte animiert wandern lassen, oder reichen Punkte/Zähler an den Elementen?
2. Innerer Zustand: nur der letzte bekannte Stand, oder auch Verlauf je Feld (kleine Kurve bei
   Zahlen, z. B. Leistung der Steckdose)?
3. Soll die Engine dafür lesende Operationen selbst regelmäßig aufrufen (wie heute die
   Live-Anzeige der alten Instanz-Knoten), oder nur zeigen, was der Flow ohnehin abfragt?

## 7. Stand (2026-11-18)

Umgesetzt nach Abschnitt 5:
- **Engine**: jedes Token hat eine feste ID (`<Modell>#n`, manueller Start: die ID aus `trigger`);
  Ereignisse `token-moved` (von, Draht, Element, Wert, Box, Instanz, Zeit) und `token-ended`
  (Grund `end`, `filtered`, `aborted`, `error`, `cast-failed`). Eine Verzweigung und jeder
  Stromwert ist ein neues Token. `timer-started` trägt das Token (Restzeit-Ring).
  Neu `packages/engine/src/live.ts` (`applyLive`): ein Reduzierer über die Engine-Ereignisse,
  derselbe im Server und im Editor. Je Instanz: Kopf (Daten der Quelle), letzter bekannter
  Zustand (Ergebnisse lesender Aufrufe – Aufrufe ohne Argumente – und gepushte Werte; Objekte
  feldweise, sonst unter dem Operationsnamen), je Feld Quelle und Zeit, die letzten 50
  Ereignisse mit Zeit. Kein eigenes Abfragen.
- **Server**: `GET /api/engine/live?deployment=` (Schnappschuss mit `seq`); Token-Ereignisse
  laufen im Strom `/api/engine/events`, aber nicht im Puffer (das Log bleibt lesbar).
- **Editor**: `LiveOverlay.vue` über der Fläche (nur wenn die Engine das Modell ausführt):
  Punkte laufen in ~420 ms den Draht entlang (Farbe = Instanz) und warten kurz vor der
  Pfeilspitze; mehr als 3 an einer Stelle: ein Zähler; Ring mit Restzeit im Timer; an den
  Elementen ✓ beendet, ⊘ gefiltert, ✕ Fehler, ↯ abgebrochen. Chips der aktiven Instanzen in der
  Zeile „Instanzen“ der Box (erste n, „+k“), Aufleuchten bei Änderung. Klick auf Chip:
  Instanz-Ansicht rechts (Kopf, Zustand, laufende Tokens, Verlauf); Klick auf Punkt:
  Token-Ansicht (Herkunft, Element, Wert, Weg mit Zeiten, Restzeit). Gewählte Instanz betont,
  andere blass. Nach Neuladen: Schnappschuss, dann Ereignisse mit größerer `seq`.

Nachtrag 2026-11-19:
- **Drähte der gewählten Instanz betont**: `LiveView.flows` merkt je Instanz die Drähte ihrer
  Tokens (Wege der laufenden Tokens im Schnappschuss, dann `token-moved`); diese Drähte dicker,
  die anderen blass.
- **Zustand als Formular** (`state-form.ts`): je Ergebnisklasse ein Abschnitt mit allen Attributen
  (geerbte zuerst), Felder typisiert wie im Inspektor, nur lesend; primitive Ergebnisse unter
  „Ergebnisse“ (Name der Operation). Quelle der Typen: Katalog des Brokers und „Modelle“ (Atlas,
  Upload) als `TypeInfo`, kein Composer-`FormView` (eine echte `EClass` gibt es nur für geladene
  Pakete). Befund: der Broker liefert die Pakete der Ergebnisklassen nicht (Matter `OnOffCluster`,
  T5) – dann bleibt der JSON-Baum, mit Hinweis „Paket nicht geladen“. Die virtuelle Steckdose hat
  nur `boolean`-Ergebnisse.

Offen: Verlauf je Feld (die Ereignisse mit Zeit sind gespeichert); Node-RED-Ströme (`RedTask` STREAM)
geben jedem Wert noch dieselbe Token-ID.
