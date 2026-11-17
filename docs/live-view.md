# Live-Ansicht: Instanzen, Tokens, innerer Zustand (Entwurf 1, zur Diskussion)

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
