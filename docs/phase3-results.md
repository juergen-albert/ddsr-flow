# Phase 3 – Editor (2026-11-16)

Eigene App mit den vorhandenen Mitteln (Entscheidung 2): Vue 3, `@emfts/core`,
`@emfts/uimodel-composer` (Formulare), `@emfts/vue-registry` (Feld-Editoren).

## Wiederverwendung (geprüft)

- **EMFTs `emfts-flow-editor`** (Juni 2026, unveröffentlichter Prototyp, ~950 Zeilen): Vue-Editor
  mit SVG-Fläche, Palette und Inspektor über den Composer, aber fest an sein eigenes Metamodell
  (`emfts-flow`: Node/Port/Wire) und `@emfts/core 0.1.1` gebunden. **Als Vorlage übernommen**
  (Zeichenfläche, `deriveForm`), Änderungen im Code markiert. In Phase 0 übersehen.
- **`@emfts/uimodel-diagram`**: Darstellung mit ELK-Layout, kein Bearbeiten → nicht genutzt
  (später für Auto-Layout denkbar).
- **Composer**: `FormViewComposer` mit aus der EClass abgeleitetem `FormView`, eingerichtet wie
  im Daanse Board (`UimodelPackage` laden, `EmftsRendererPlugin`).

## Was steht (`packages/editor`, `@ddsr-flow/editor`)

| Teil | Inhalt |
|---|---|
| Fläche | ein Reiter je Prozess; BPMN-Formen (Ereignisse rund, Start grün, Ende rot, Weiche mit Raute, DDSR- und Node-RED-Aufgaben farbig); Regeln als Rahmen um ihre Elemente (Verschieben nimmt den Inhalt mit, Ablegen im Rahmen legt in die Regel); Sequenzflüsse mit Bedingung bzw. „sonst“; Verbinden durch Ziehen am Griff; Entf löscht (mit Flüssen und angehängten Ereignissen) |
| Palette | BPMN (Start, Zeitplan, Warten, Ende, Weiche, Skript, Regel), Anbieter (Aufruf, Antwort, Broadcast), **je Vertrag des Katalogs** die Operationen sowie „Zustand ändert sich“ und „Dienst erscheint/geht“ (Selektor vorbelegt, wenn es genau eine Implementierung gibt), **Node-RED-Typen der Laufzeit** |
| Inspektor | generisch aus dem Metamodell: Attribute über den Composer, mehrwertige Attribute zeilenweise, Verweise als Auswahl passender Objekte, enthaltene Objekte verschachtelt (anlegen nach den konkreten Typen des Metamodells, entfernen); Wurzelobjekte (Broker, Anbieter, Modell) über Knöpfe |
| Prüfung | `validate()` live im Browser (Fehler/Warnungen an den Elementen und in der Leiste, Klick wählt aus); nach dem Speichern zusätzlich die Katalogprüfung des Servers |
| Server | Öffnen, Neu, Speichern (Strg+S), Deploy, Zurückziehen, Katalog laden; der Server liefert den Editor unter `/` aus |
| Reaktivität | ein `EContentAdapter` auf allen Modellobjekten zählt einen Vue-Zähler hoch (wie `useModelTick` im Composer) – kein zweiter Zustand neben dem Modell |

Start: `pnpm -r build`, dann `pnpm --filter @ddsr-flow/server start` → http://127.0.0.1:1890/.
Entwicklung: `pnpm --filter @ddsr-flow/editor dev` (Vite auf :5190, `/api` an :1890).

Tests: 106 grün (neu: Editor-Modelllogik ohne Browser: Lesen/Schreiben byte-gleich,
Benachrichtigungen bis in Ausdrücke, Palette → gültiger Flow, Regeln, Löschen, Katalog- und
Node-RED-Einträge).

**Abnahme (Browser, headless Chrome):** `presence` und `night-light` geöffnet (Formen, Regel-Rahmen,
Inspektor mit verschachtelter Ereignisdefinition). Neuer Flow per „Neu“, drei Elemente aus der
Palette gezogen, mit der Maus verbunden, Name im Composer-Formular geändert (Fläche folgt),
„Deploy“ → „deployt: 3 Node-RED-Knoten“, Modell auf dem Server wie erwartet. Speichern eines
geöffneten Modells schreibt es byte-gleich zurück.

## Befunde

- Die Chrome-DevTools-Anbindungen konnten keinen Browser öffnen (Profil schon in Benutzung);
  getestet mit eigenem Headless-Chrome (puppeteer-core im Scratchpad).
- Der Composer beschriftet Felder mit dem Datentyp („name (EString)“) – Beschriftungen aus
  dem Modell (GenModel-Doku, Übersetzung) wären ein nächster Schritt.
- Das Pi-Relay (`:8096`) antwortete während des Tests nicht (connection refused); nichts am Pi geändert.

## Offen

- Auto-Layout (ELK) beim Öffnen von Modellen ohne Koordinaten; Zoom.
- Ausdrucks-Editor mit OCL-Prüfung (`@emfts/ocl.lsp.worker`) statt Textfeld.
- Auswahl von Operationen/Verträgen aus dem Katalog im Inspektor (heute Text).
- Vorschau des erzeugten `flows.json`, Rückgängig/Wiederholen (`emfts-command`).
