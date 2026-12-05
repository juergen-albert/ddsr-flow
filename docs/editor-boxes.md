# Editor: Instanz-Boxen und Instanzquellen (2026-11-17, Entwurf 2)

Umsetzung von `models-and-instances.md` Abschnitte 4–5 (Entwurf 2, Markus 17.11.) im Editor
(`packages/editor`). Entwurf 1 (Logik in der Box, Ports gespiegelt) ist ersetzt.

## Anlegen
- **Ansicht „Modelle“**: eine DDSR-Klasse (Vertrag) auf die Fläche ziehen → Instanz-Box der
  Klasse (`classifier` = Katalogverweis, Selektor leer = alle Instanzen). Gibt es für Broker und
  Klasse noch keine `ddsr:DdsrInstanceSource`, legt der Editor sie links daneben an und
  verdrahtet sie mit dem Eingang „Instanzen“. Eine zweite Box derselben Klasse nutzt die Quelle mit.
- Eine neue Box hat nur „Instanzen“ und „Exception“.
- **Bausteine** enthält keine Instanzen mehr (Markus: Instanzen zeigt die Live-Liste der Quelle).
  Geblieben: „Instanzquelle DDSR“ (Klasse im Inspektor wählen). Ältere Modelle mit
  `ddsr:DdsrInstance` öffnen und laufen weiter (Doppelklick dort: Vertrag als Klassendiagramm).

## Darstellung der Box
- Die Box ist ein **Knoten** (Komponente), kein Rahmen: sie hat keinen Inhalt. Weiche, Warten,
  Skript usw. liegen außen und werden an ihre Anschlüsse gedrahtet.
- Kopf: Klassenname, rechts **⚙** (Anschlüsse wählen) und während des Laufs „n aktiv“.
  **Selektor-Badge** oben links auf dem Rand (Ausdruck oder „alle“); Klick wählt die Box und setzt
  den Fokus in das Selektor-Feld des Inspektors (OCL, JavaScript, Muster/Glob, Tag; OCL wird nicht ins
  XMI geschrieben, leer = kein Selektor). Das Selektor-Feld ist das Ausdrucksfeld `CodeField`
  (`engine-spi.md`, Editor-Teile): Hervorhebung, Vervollständigung der Instanzdaten (`self.`, `name`,
  `tags` …), bei Glob der bekannten Instanz-IDs, bei Tag der Tag-Pfade; Prüfung von OCL und JavaScript.
- **Links Eingänge:** oben „Instanzen“ (Draht von der Quelle), darunter die gewählten Aufrufe
  (`setOn(on)`; bei mehreren Parametern zusätzlich je Parameter `← name`).
- **Rechts Ausgänge:** die gewählten Ergebnisse (`setOn → boolean`) und gepushten Werte
  (`changes → boolean`, BROADCAST/STREAM).
- **Eine Zeile je Operation** (Markus 17.11.): sind Aufruf und Ergebnis gewählt, stehen sie in
  **einer** Zeile einander gegenüber, links der Eingang, rechts der Ausgang, dazwischen eine dünne
  Linie (`getState()  ┄  getState → OnOffCluster`). Nur Eingang oder nur Ausgang: eine Zeile mit
  einem Anschluss; gepushte Werte nur rechts. Reihenfolge wie im Vertrag. „Instanzen“ bleibt oben
  links (eigene Zeile), Exception unten.
- **Unten** der Exception-Ausgang (`BoundaryEvent` + `ErrorEventDefinition`; entsteht beim ersten
  Draht von dort).
- Nur gewählte Anschlüsse werden gezeichnet. Port-Beschriftungen liegen innen, Drähte enden am
  Rand; Typ-Pillen und Bedingungen erscheinen nur, wo sie zwischen die Knoten passen (sonst sagen
  Farbe und Tooltip den Typ).

## Anschlüsse wählen (⚙)
- ⚙ im Kopf (oder „⚙ Anschlüsse wählen“ im Inspektor) legt das **Klassendiagramm** der Klasse
  über die Fläche. Je Operation gibt es Kästchen: **„Eingang (Aufruf)“** und **„Ausgang
  (Ergebnis)“**, bei gepushten Operationen **„Ausgang (Werte)“**. BROADCAST-Operationen kann man
  nicht aufrufen (Kästchen gesperrt).
- Jede Änderung wirkt **sofort** auf das Modell (`InstanceBox.inputs`/`outputs`).
- Abwählen eines Anschlusses mit Drähten: der Editor fragt („Am Ausgang „changes“ hängt ein
  Draht. Ihn entfernen und den Ausgang abwählen?“). Ja: Drähte und Anschluss gehen; Nein: alles
  bleibt, die Statuszeile sagt warum. Esc oder „Schließen“ schließt das Diagramm.
- Kein Doppelklick an der Box.

## Typen
- Draht Quelle → Box hat den Typ **„Instanzen von X“** mit eigener Farbe (Legende „Instanzen“).
  Abgelehnt: Quelle in eine Box einer anderen Klasse, Quelle in ein anderes Element oder in einen
  Aufruf, anderer Wert in den Eingang „Instanzen“, Draht in eine Quelle.
- Drähte nur an gewählten Anschlüssen („setOn ist kein gewählter Eingang der Box (⚙ im Kopf der
  Box)“). Strenge Typen wie bisher: Ausgangstyp gegen Parametertyp, Weiche/Warten reichen durch,
  Skripte sind untypisiert. Der Exception-Ausgang trägt den Typ „Exception“ (rot gestrichelt).
- Modelle mit Quelle/Box prüft der Editor mit der Strukturprüfung der Engine
  (`@ddsr-flow/engine/validate`), nicht mit der Node-RED-Transformation.

## Live
- **Quelle wählen**: Inspektor zeigt alle Implementierungen der Klasse (Katalog, alle 3 s neu
  gelesen), registriert oder nicht, und je angeschlossener Box, ob sie ausgewählt ist: nach dem
  Deploy laut Engine (`● aktiv`), vorher als Vorschau (Glob, JavaScript, OCL nur
  `name.startsWith/endsWith('…')` und `name = '…'`, sonst „?“).
- Läuft das Modell in der Engine: an der Box „n aktiv“ (Abfrage `GET /api/engine` alle 1,5 s),
  Statuszeile „deployt: Engine“, Zustand „läuft (Engine)“.

## Live-Instanz in den Selector (2026-11-19)

Wunsch Markus: Eine Instanz, die die laufende Box zeigt, soll per Klick in den Selector kommen, statt dass man die ID tippt.

- Engine: `BoxStatus.known` sind alle Instanzen der Klasse, die die Box kennt, ausgewählt oder nicht (`active` sind nur die ausgewählten). Der Server schickt es mit `event: status`, und der Editor hält es in `EngineLog.known`.
- Sprache: Jede Selector-Sprache sagt selbst, wie eine ID dazukommt: `LanguageContribution.selectInstance(body, id)` im Editor-Beitrag ihres Bundles. Ein Sonderweg im Editor entfällt.
  - Glob hängt die ID an die Komma-Liste an.
  - OCL schreibt `name = 'id'` und verbindet mit `or`. Einen anderen Ausdruck setzt es in Klammern.
  - JavaScript schreibt `self.name === "id"` und verbindet mit `||`.
  - Eine Sprache ohne `selectInstance` kann keine Instanz aufnehmen.
  - Tag hat kein `selectInstance`: Sein Ausdruck nennt Tag-Pfade, keine IDs. Eine ID passt nicht hinein,
    und ein Tag der Instanz würde auch andere Instanzen wählen. Die Vorschau (`previewSelector`) kennt
    Tag nur, wenn die Daten `tags` haben; die Liste im Inspektor hat nur IDs, dort gilt daher die Engine.
- Inspector der Box: Die Liste der bekannten Instanzen zeigt pro Zeile einen Punkt für „aktiv in der laufenden Box“.
  - „+ Add“ nimmt die Instanz zum Selector dazu.
  - „Only“ wählt nur diese eine Instanz aus.
  - Wählt der bearbeitete Selector etwas anderes aus als die laufende Box, steht „selected (deploy)“ bzw. „not selected (deploy)“ daneben. Die Vorschau dafür ist `previewSelector`, OCL jetzt auch mit `or`-Ketten.
- Das Modell bleibt unverändert: Der Selector ist weiter eine `FormalExpression`.

## DB-Box (Bündel relational, 2026-12-04)

Die DB-Box (`reltasks:DbBox`, `relational-mapping.md` §9.1) folgt derselben Logik wie die Instanz-Box:
Instanzquelle (Broker + Klasse) → eine Instanz-Box je Klasse; Mapping-Knoten (Mapping + Datenbank) →
**eine DB-Box je Wurzelklasse** des Mappings (seit 04.12.; vorher eine Box je Datenbank mit Ports
Klasse × Operation).

- **Eingang „Mapping“** oben links (eigene Zeile, wie „Instanzen“): ein echter Draht vom
  ORM-Mapping-Knoten (`SequenceFlow` ohne `targetElement`). Typ **„Mapping <Datei>“**, eigene Farbe
  (`--t-mapping`), Legende „mapping“. Das Modell hat keine Referenz Box → Mapping; die Box liest Datei und
  **Datenbank** (`OrmMappingNode.database`) über den Draht. Ein Knoten speist mehrere Boxen. Ohne Draht hat
  die Box keine Ports, die Prüfung meldet es.
- **Klasse** (`DbBox.entity`): eine Wurzelklasse des Mappings; der Inspektor bietet die Wurzelklassen des
  verdrahteten Mappings zur Auswahl. Kopf der Box wie bei der Instanz-Box: **„Kunde · DB shop“** (ein
  Name, der nicht die Klasse ist, steht dazwischen). Ohne Klasse oder mit einer Klasse, die keine
  Wurzelklasse ist: keine Ports, die Prüfung meldet es. Mehrere Boxen derselben Klasse sind erlaubt (z. B.
  zwei verschiedene Reads).
- **Abgelehnt:** Mapping-Knoten in ein anderes Element oder in einen Port, ein anderer Wert in den Eingang
  „Mapping“, ein Draht in den Mapping-Knoten, ein zweites Mapping in dieselbe Box.
- **Ansicht „Modelle“**, Abschnitt „ORM mappings“ (die `.orm.xmi` des Servers), darunter je Mapping seine
  Wurzelklassen: eine **Klasse** auf die Fläche ziehen → DB-Box für die Klasse + Mapping-Knoten der Datei
  (gibt es ihn im Prozess schon, nutzt die Box ihn) + Draht – wie eine DDSR-Klasse → Instanz-Box +
  Quelle + Draht. Das **Mapping** ziehen → nur der Mapping-Knoten (der vorhandene, sonst ein neuer).
  Doppelklick auf Mapping, Klasse oder Knoten → Mapping-Ansicht.
- **Ports** (⚙): die Ansicht zeigt nur die Operationen der Klasse der Box (Zeilen create, read, update,
  delete mit Auswahl, Eingang, Ausgang und Fehlerausgang). Auf der Fläche je Port eine Zeile (Name der
  Operation), Eingang links, Ausgang rechts, darunter rechts der
  **Fehlerausgang des Ports** (rot gestrichelt; Fehler-Randereignis mit `errorCode` = `Klasse.OPERATION`).
  Unten der Exception-Ausgang der Box. Fehler eines Ports: an seinen Fehlerausgang, ohne Draht dort an den
  Exception-Ausgang der Box, sonst die normale Fehlerbehandlung.
- **Typen** der Ports aus der Klasse der Box (CREATE/UPDATE: Klasse → Klasse, DELETE: Klasse → Schlüssel, READ:
  Parameter → `Klasse[*]` (LIST) bzw. `Klasse` (FIRST, keine Zeile → Fehlerausgang)); READ gibt nie seinen
  Eingang weiter (kein EXISTS, seit 05.12.); strenge Prüfung wie bei den anderen Drähten.
- Inspektor: das eigene Panel (Mapping und Datenbank nur angezeigt, Klasse, Ports); das generische
  Formular zeigt `entity`, `ports`, `location` und `database` nicht noch einmal, aber die
  Datenassoziationen der Box (Prozessdaten, `engine-spi.md` §3.4a: Eingang/Ausgang, Feld, Ausdruck). Die Datenbank setzt der
  Inspektor des Mapping-Knotens.
- Ein Wechsel der Klasse behält die Ports und benennt die `errorCode` ihrer Fehlerausgänge um.


## Browser-Prüfung (17.11.)

Eigener Server `:1893` (eigenes Datenverzeichnis), Vite `:5193`, zwei virtuelle Steckdosen
`vplug-y:a`, `vplug-y:b`. Modell „auto-off-y“ von Hand gebaut: Klasse aus „Modelle“ → Box +
Quelle; Selektor `name.startsWith('vplug-y')`; ⚙: Eingang `setOn`, Ausgänge `setOn`, `changes`;
außen `changes` → Weiche (`self = true`) → 1 s → Skript `false` → `setOn`. Deploy: „2 aktiv“.

| Schritt | Ergebnis |
|---|---|
| `vplug-y:a` ein (über `/api/invoke`) | nur `a` aus nach ~1,2 s (gemessen mit Abfrage), kein Aufruf an `b` |
| Start (beim Deploy) → Skript `true` → `setOn` dazu, neu deployt | `setOn(true)` an `a` und `b` (Wert von außen = alle), danach je `setOn(false)` nur an die eigene Instanz nach 1010 ms bzw. 1093 ms |
| ⚙: Ausgang `changes` (mit Draht) abwählen, Rückfrage „Nein“ | bleibt gewählt, Statuszeile nennt den Draht |
