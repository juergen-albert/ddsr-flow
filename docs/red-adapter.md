# Node-RED-Adapter der Engine (2026-11-17)

Umsetzung von `models-and-instances.md` Abschnitt 7, Punkt 2: die Engine ruft Node-RED-Knoten im
eingebetteten Node-RED auf. Node-RED ist untypisiert und kennt weder Instanzen noch Typen.

**Definitionen** (`server/src/red-defs.ts`): der Server führt die `<script>`-Teile des Knoten-HTML
(Runtime-API `getNodeConfig`, keine Admin-HTTP-API) in `node:vm` mit einem Schein-`RED` aus und
fängt `RED.nodes.registerType` ab: `defaults` (Wert, Pflicht, Config-Typ, Prüfer `number`/`regex`),
`credentials`, Ein-/Ausgänge, Kategorie, Farbe, Palettenname, Icon. Aus der Edit-Vorlage kommen
Feldnamen und Optionen der `<select>`; Texte aus den Katalogen (Deutsch). Zwischenspeicher je
Knotensatz und Version. `GET /api/palette` (alte Felder bleiben), `GET /api/red/icon?module=&icon=`.

**Inspektor** (`editor/src/red.ts`, `RedTaskForm.vue`): Formular aus der Definition – Text, Zahl,
Häkchen, Auswahl, JSON/Code, Config-Knoten aus den `RedConfig`-Wurzeln (oder neu anlegen);
`XType` neben `X` = Typ eines TypedInput. Unbekannte Eigenschaften bleiben als Name/Wert. Werte
liegen in `RedTask.properties`; ↺ setzt auf den Standard des Typs zurück. Neue Knoten bekommen
alle Standardwerte. Dazu Lieferart und Zeitlimit.

**Palette** (Regel, 17.11.): „Bausteine“ zeigt nur Node-RED-Typen, die Engine-Modelle nutzen können –
keine Config-Knoten, nicht `catch`/`status`/`complete`/`link in|out|call`/`comment`/`http in|response`
(Liste `RED_UNSUPPORTED` in `engine/src/red.ts`, dieselbe wie die Prüfung des Servers), keine Knoten
von `node-red-contrib-ddsr`. Die Regel gilt für alle Modelle: ältere Node-RED-Modelle mit solchen
Knoten öffnen und laufen weiter, nur neue bietet die Palette nicht an. „Quelle“ steht nur an Knoten
ohne Eingang, die senden (inject, mqtt in).

**Inspektor:** das Formular aus der Definition; `type`, `module`, `moduleVersion`, `outputs` stehen
nicht als Felder darüber (Typ und Modul als kleine Zeile, nur lesen; `outputs` folgt der Definition
bzw. der Eigenschaft „outputs“). Der Platzhalter `_DEFAULT_` (Name des function-Knotens) erscheint leer.

**Ablauf** (`engine/src/red.ts`, `server/src/red-adapter.ts`): je Engine-Modell ein Tab
„engine: <Name>“, je `RedTask` ein Stück:

```
flow-call-in ─▶ Knoten ─▶ flow-call-out (Ausgang 1, 2, …)     catch (nur der Knoten) ─▶ flow-call-out (Fehler)
```

- Hinein: `msg.payload` = Wert des Tokens, Aufruf-ID in `msg._flowCall`. Nur primitive Werte und
  Text; ein Objekt bräuchte einen Serialisierer (gibt es noch nicht) → Fehler am Aufruf.
- Lieferart `RedTask.delivery`: **ONCE** (Standard; erste Antwort, Zeitlimit `RedTask.timeout`,
  sonst 10 s), **STREAM** (alle Antworten bis zum Ende des Tokens), **NONE** (senden, weiter).
- Antwort ohne `_flowCall` von einem Knoten mit Eingang → Ereignis `unhandled`, nie still.
- `node.error` → abgelehntes Promise → Exception-Ausgang der Box des Tokens.
- Knoten ohne eingehenden Draht (inject, mqtt in) sind **Quellen**: ihre Nachrichten starten
  Tokens von außen. Das Token behält seine Herkunft (Box, Instanz) durch den Knoten.
- Ausgang mit mehreren Ausgängen: `SequenceFlow.sourcePort` (Editor: ein Griff je Ausgang).

**Inject-Knopf:** `POST /api/red/:deployment/inject/:element` (Runtime: `node.receive()` wie der
Knopf in Node-RED). Im Editor ▶ links am inject-Knoten, gleiche Komponente wie „Auslösen“
(`TriggerButton.vue`), aktiv nur, wenn die Engine das Modell ausführt.

**Typen:** Ausgang eines Node-RED-Knotens = „beliebig (Node-RED)“; Draht zu typisiertem Eingang
→ „Cast nötig“ (Editor und Engine). Objekt-, Listen- oder Exception-Draht in einen Node-RED-Knoten
→ „Serialisierer nötig“. Ein Skript dazwischen wandelt um (beliebig).

**Prüfung (Server):** unbekannter Typ, Config-Knoten, `catch`/`status`/`complete`/`link`/`comment`/
`http in`/`http response`, Knoten von `node-red-contrib-ddsr`, Draht in eine Quelle → Fehler.

**Live (17.11., Server :1896):** inject (true, boolean) ▶ → change → Log: 26 ms bis zum Log.
Box VirtualPlug (`vplug-r:a`) changes → function → Log: Log „Steckdose an“ 5 ms nach dem Wert.

**Offen:** `http in` (httpNodeRoot aus). Serialisierer und Cast: `codecs.md`.
