# Metamodell ddsr-flow (Entwurf 2, BPMN-orientiert)

Stand 2026-11-16. Entscheidung Markus: eigenes Metamodell, bis Mark sich festlegt; Gestaltung
**an BPMN orientiert**; wenn Mark es mag, übernimmt er es, sonst wird umgebaut.

Dateien (`packages/flow-model/model/`):

| Paket | nsURI | Inhalt |
|---|---|---|
| `flow.ecore` | `http://eclipse.org/fennec/flow/1.0` | generischer Kern nach BPMN 2.0: Prozesse, Ereignisse, Gateways, Tasks (`ScriptTask`), Ausdrücke, Signale, **Regeln**. Kein DDSR, kein Node-RED. Das ist der Teil für Mark. |
| `instances.ecore` | `…/flow/instances/1.0` (Präfix `inst`) | (2026-11-18) `InstanceSource` (abstrakt), `InstanceBox`, `InstancePort`, `Concurrency`; Bündel `engine-instances` |
| `operators.ecore` | `…/flow/operators/1.0` (`ops`) | (2026-11-18) `LogTask`, `FilterTask`, `AggregateTask`, `LogLevel`, `GetTask`, `SetTask`, `PathStep`, `MissingValue`, (2026-11-19) `NewTask`, `FieldAssignment`; Bündel `engine-operators` |
| `codecs.ecore` | `…/flow/codecs/1.0` (`codecs`) | (2026-11-18) `SerializeTask`, `CastTask`, `CodecFormat`; Bündel `engine-codecs` |
| `ddsr.ecore` | `…/flow/ddsr/1.0` | DDSR-Erweiterung (hängt von `instances` ab: `DdsrInstanceSource` erbt `inst:InstanceSource`): Selektor, Consumer-Task, Zustandsereignis, Anbieter-Seite; Verweise auf Verträge und Operationen des Katalogs |
| `red.ecore` | `…/flow/red/1.0` | Node-RED-Erweiterung: beliebiger Knotentyp als Task, Config-Knoten |
| `flowdi.ecore` | `…/flow/di/1.0` | Anzeigemodell (`.flowdi`) nach BPMN DI: Positionen der Knoten. Nicht Teil des Ausführungsmodells (siehe „Anzeigemodell“) |
| `flowbind.ecore` | `…/flow/bind/1.0` | Bindungsmodell (`.flowbind`), generischer Teil: `FlowBinding`, `Binding` (Erweiterungspunkt), `ElementBinding`, `SignalBinding` (siehe „Bindungsmodell“) |
| `ddsrbind.ecore` | `…/flow/ddsr/bind/1.0` | Bindungen des DDSR-Bündels: `Broker` (vorher `ddsr:Broker` im Ausführungsmodell) |

Entwurf 1 (eigenes `ServiceNode`/`Wire`/`Port`-Modell) ist damit ersetzt.

## Pakete je Bündel (2026-11-18)

Entscheidung Markus: Engine **und** Metamodell feiner geschnitten; jedes Engine-Bündel bringt sein
EPackage (`engine-spi.md` §6). BPMN-Klassen bleiben in `flow.ecore` (auch `ScriptTask`, `Signal`,
`SignalEventDefinition`, `ManualEventDefinition`); Erweiterungen von BPMN mit eigener Ausführung
liegen in eigenen Paketen. Abhängigkeiten ohne Zyklus:

```
flow ◀── instances ◀── ddsr        flow ◀── operators        flow ◀── codecs        flow ◀── red, flowdi, flowbind ◀── ddsrbind
flow ◀── states (2026-11-25, Zustandsautomat: StateMachineTask, State, Transition; states.md)
```

In den Beispielen dieses Dokuments heißen die verschobenen Klassen daher `inst:InstanceBox`,
`inst:InstancePort`, `inst:InstanceSource`, `ops:LogTask`, `ops:FilterTask`, `ops:AggregateTask`,
`ops:LogLevel`, `ops:GetTask`, `ops:SetTask`, `ops:PathStep`, `ops:MissingValue`, `ops:NewTask`, `ops:FieldAssignment`, `codecs:SerializeTask`, `codecs:CastTask`, `codecs:CodecFormat` (auch in den
XML-Beispielen; ein altes Dokument mit `flow:` lädt weiter, siehe Migration).

**Generierte Klassen je Bündel** (Entscheidung Markus, 2026-11-18, Schritt 4): das Paket
`@ddsr-flow/model` hat Einstiege je Bündel. `@ddsr-flow/model/core` hat nur `flow`, `flowdi` und
`flowbind` (Code) und die Typen aller Klassen (nur Typen). `@ddsr-flow/model/instances`,
`/operators`, `/codecs`, `/ddsr` (mit `ddsrbind`; lädt `/instances` zuerst) und `/red` bringen den
Code ihrer Pakete; beim Import tragen sie ihr EPackage in die Package-Registry der Flow-Modelle ein
(`registerModelPackages`; `flowResourceSet` kennt danach ihre Klassen), dazu ihre Katalogverweise
(`registerCatalogReferences`) und, für ddsr, die Factory von `ddsrbind` für Broker und Endpunkte
(`useDdsrBindFactory`). Der Haupteinstieg `@ddsr-flow/model` hat alles (Server, Tests). Engine,
`m2t` und der Editor-Kern importieren nur `/core`; der Editor-Teil eines Bündels importiert den
Einstieg seines Pakets, darum liegt im Build des Editors jedes Paket im Chunk seines Bündels. Der
Editor-Kern erzeugt Objekte einer Bündel-Klasse nur über den Klassenschlüssel (`newObject`). Ohne
den Einstieg eines Bündels sind seine Elemente unbekannt (Loader: verworfen; Editor: Platzhalter).
Test: `flow-model/test/entries.test.ts`, `editor/test/model-classes.test.ts`.

**Migration:** `migrateNamespaces(text)` (`flow-model/src/legacy-namespaces.ts`) schreibt alte
Dokumente als Text um, vor dem Parsen: `xsi:type="flow:FilterTask"` → `xsi:type="ops:FilterTask"`
(auch Elementnamen und EClass-Verweise `http://eclipse.org/fennec/flow/1.0#//FilterTask`) und
deklariert die neuen Präfixe an der Wurzel. Das gilt für alle drei Dokumente (`.xmi`, `.flowdi`,
`.flowbind`: deren `href`-Verweise tragen den Typ). Es läuft in `loadXmi` (Engine, Server-Deploy,
Tests), `loadFlow` (Editor beim Öffnen: „aus dem alten Format übernommen“, `migrated = true`) und
`migrateFlow` (Server: Start, GET, PUT schreiben die Dateien im neuen Format). `docs/examples/*.xmi`
und die Engine-Fixtures bleiben alt (Eingabe der Tests); die Golden-Dateien des Editors
(`built-box.*`) sind neu. Tests: `flow-model/test/namespaces.test.ts`, `server/test/server.test.ts`.

## Warum nicht das BPMN-Ecore aus `common.models` direkt?

`org.omg.bpmn.model/model/bpmn.ecore` ist aus dem XSD erzeugt (`TStartEvent`, Feature-Maps,
Mixed Content, 276 KB). Für EMFTs-Codegen, generierte Formulare und einen schlanken Editor ist
das zu schwer. Wir übernehmen **Namen und Struktur** (gleiche Klassennamen ohne `T`, gleiche
Feature-Namen wo möglich), lassen aus, was ein Flow nicht braucht (Lanes, Collaboration,
Choreography, Ressourcen, Kompensation), und markieren Erweiterungen in der Doku als
„Extension to BPMN“. Damit bleibt ein späterer Export nach BPMN-XML (z. B. für Flowable)
eine einfache Transformation.

## Zuordnung

| `flow.ecore` (BPMN) | Regelsprache (Mark) | Node-RED (M2T) |
|---|---|---|
| `Definitions` + `Import` | `rules X(inout m : M)`, `modeltype … uses` | Datei mit Tabs |
| `Process` | Regel-Set (Rahmen) | ein Tab |
| `Rule` (= Event-`SubProcess`) | `rule X::r()` | Knotengruppe |
| `StartEvent` + `ConditionalEventDefinition` | `when { guard }`, `on change(…)` (`watch`), `for d` (`holdFor`) | ddsr-in → OCL-Filter |
| `StartEvent` + `TimerEventDefinition` | `every`, `at` | `inject` (Cron, `timeDate`, `R/<Datum>/<Dauer>`: nur Engine, `engine-results.md` „Uhrzeit-Timer“) |
| `StartEvent` + `MessageEventDefinition` | `on event(type)` | CloudEvent-Eingang |
| `StartEvent` + `LifecycleEventDefinition` | `on create/delete(T)` | Katalog-Ereignis (SSE) |
| `IntermediateCatchEvent` + Timer | `after d` (abbrechbar: `cancelOnFalse`) | `trigger`/`delay` |
| `CatchEvent.throttle` | `throttle d` | `delay` (rate) |
| `Property` mit `value` | virtueller Sensor `property x = …` | Flow-Kontext + OCL |
| `FormalExpression` (`language`) | OCL-Ausdruck | OCL-Engine / `function` |
| `ExclusiveGateway` + `conditionExpression` | `if` im Rumpf | `switch` |
| `ScriptTask` | ImperativeOCL-Rumpf | `function` (JS) / OCL |
| `SendTask`, `EndEvent` + Message | `emit cloudevent` | CloudEvent-Ausgang |
| `EndEvent` + `ChangeEventDefinition` | `emit change` | ChangeSet-Ausgang |
| `JavaServiceTask` | `call java` | – (nur Java-Engine) |
| `BusinessRuleTask` → `Rule` (`mode = DECISION`) | Entscheidungsmodus | Unterflow-Aufruf |
| `ddsr:DdsrInstance` (eine Implementierung als Knoten) + `SequenceFlow.sourceElement/sourceFeature/targetElement` | Instanz im Modell, `invoke` auf ihr | `ddsr-call` je aufgerufener Operation (`msg.payload` = Argument), `ddsr-in` je beobachteter Operation, `change` je ausgelesenem Attribut |
| `ddsr:DdsrServiceTask` | `invoke(cluster, command)` | `ddsr-call` |
| `ddsr:DdsrStateEventDefinition` | Live-Modell-Änderung | `ddsr-in` (Push über `BROADCAST`/`STREAM`, sonst Abfrage) |
| `ddsr:DdsrRegistryEventDefinition` | Dienst erscheint/verschwindet (Registry-Ereignis) | `ddsr-registry` |
| `ddsr:DdsrProvider` + `DdsrOperationEventDefinition` / `DdsrReplyEventDefinition` | – | `ddsr-provider` (Konfig) + `ddsr-provide` / `ddsr-reply` |
| `IntermediateThrowEvent`/`EndEvent` + `ddsr:DdsrBroadcastEventDefinition` | – | `ddsr-broadcast` |
| `BoundaryEvent` + `ErrorEventDefinition` an Service-Task | – | `catch` (nach Fehlercode) |
| `red:RedTask` (`type`, `properties`, `outputs`; Engine: `delivery` ONCE/STREAM/NONE, `timeout`) | – | beliebiger Knoten (Engine: Stück im eingebetteten Node-RED, `red-adapter.md`) |
| `inst:InstanceSource` / `ddsr:DdsrInstanceSource` | – | – (Engine: Instanz-Ereignisse aus Katalog + Registry) |
| `inst:InstanceBox` (Komponente, `Activity` mit gewählten Anschlüssen) | Regel je Objekt einer Klasse | – (Engine: eine Aktivierung je ausgewählter Instanz; Logik außen, je Token) |
| `ops:LogTask` (`level`, `message`) | – | – (Engine: Ereignis `log`, Token unverändert weiter) |
| `ops:FilterTask` (`condition`) | Bedingung einer Regel | – (Engine: Bedingung wahr → Token weiter, sonst Ende mit Ereignis `filtered`) |
| `ops:GetTask` (`path`, `onMissing`) · `ops:SetTask` (`path`, `value`/`expression`, `onMissing`; leerer Pfad mit `valueType`/`valueClassifier`: nur Engine) | Navigation `self.a.b` | Holen: `change` `set msg.payload` ← JSONata `payload.a.b`, dann `DROP`: `switch` „is not null“, `EXCEPTION`: `function` mit `node.error`. Setzen: Prüfung „Wert vor dem letzten Schritt ist ein Objekt“ (`switch` mit JSONata bzw. `function` mit `node.error`), dann `change` `set msg.payload.a.b` ← Literal (`num`/`bool`/`str`/`json`) oder JSONata; JavaScript: `function`. OCL: Fehler der Validierung (siehe „Holen und Setzen“) |
| `codecs:SerializeTask` (`format` JSON/XMI) · `codecs:CastTask` (`type` oder `classifier`, `format` JSON/XMI/AUTO) | – | – (Engine: Codecs, `codecs.md`) |
| `StartEvent` + `flow:ManualEventDefinition` (`value`, `type`/`classifier`, `timeCycle`) | – | – (Engine: `trigger`, Knopf ▶ am Knoten; in Node-RED wäre es `inject`) |

Grundsätze aus Spike und Entwurf 1, die bleiben:
- **Eine DDSR-Operation = ein Task** (BPMN: `ServiceTask.operationRef`). Kein `msg.operation`.
- Parameter über `dataInputAssociations` (Ziel = Parametername, `FormalExpression`).
- `language`-URIs: OCL `http://www.omg.org/spec/OCL` (Vorgabe), JavaScript, JSONata (optional).
- `SequenceFlow.sourcePort` für Node-RED-Knoten mit mehreren Ausgängen (und Zustandsautomat: Name des Zustands); `SequenceFlow.targetPort` für Knoten mit benannten Eingängen (Zustandsautomat: `transition`, `event`; leer: Standard-Eingang).

## Instanzen

Eine **Instanz** ist eine DDSR-Implementierung, also eine Entität, die einen Vertrag erfüllt
(`vplug:accept : flow.test.VirtualPlug`). `ddsr:DdsrInstance` stellt sie als **einen** Knoten
dar: Vertrag (Verweis), Selektor; den Broker nennt das Bindungsmodell. Ein- und Ausgänge sind die Operationen des Vertrags:

- Ein Draht **in** eine Operation (`SequenceFlow.targetElement`) ruft sie auf; die ankommende
  Nachricht ist das Argument (ein Parameter: `msg.payload`; mehrere: ein Objekt nach Namen).
- Ein Draht **aus** einer Operation (`sourceElement`) führt ihr Ergebnis weiter, bei
  `BROADCAST`/`STREAM` die Werte, sobald sie kommen; mit `sourceFeature` (ein `EAttribute`
  der Ergebnisklasse) nur dieses Attribut. (Seit 18.11. bietet der Editor an Boxen keine
  Attribut-Ausgänge mehr an: ein Attribut ist kein Ereignis. Ein Attribut liest der Knoten
  „Holen“ (`ops:GetTask`), wenn ein Token kommt. Alte Drähte mit `sourceFeature` laufen weiter.)
- Dazwischen stehen die gewohnten Knoten (Weiche, Warten, Skript), wie in Node-RED.
- Im Editor ist das **eine** Fläche. (Seit 17.11. bietet die Palette keine Instanzen mehr an; eine
  Klasse aus „Modelle“ wird zur Instanz-Box. Bestehende Modelle mit `DdsrInstance` laufen weiter.)
  Ein Doppelklick auf eine Instanz legt das Klassendiagramm
  über die Fläche (die verdrahteten Operationen markiert, Esc schließt); im Inspector lassen
  sich die Operationen von Hand auslösen. Die früheren Einzelbausteine je Operation
  (`DdsrServiceTask`, „Zustand ändert sich“) bietet die Palette nicht mehr an; Modelle mit ihnen
  laufen weiter.

**Drähte sind typisiert.** Der Typ folgt aus dem Ausgang: Rückgabetyp der Operation (bei
`BROADCAST`/`STREAM` ein einzelner Wert), Typ des Attributs, oder eine deklarierte Exception;
Weiche und Warten reichen ihn durch, Skripte und Node-RED-Knoten sind untypisiert (beliebig).
Ein Eingang nimmt den Typ seines Parameters; eine Operation ohne Parameter nimmt jede Nachricht
als Auslöser. Bei mehreren Parametern hat jeder einen eigenen Eingang
(`targetElement` = `services:Parameter`, `href …#Vertrag@v/operation/parameter`); aufgerufen
wird mit den jeweils letzten Werten. **Exceptions** sind eigene Ausgänge
(`sourceFeature` = `services:ServiceException`, `href …#Vertrag@v!Name`), rot gestrichelt; sie
gibt es nur an Operationen, die der Flow an dieser Instanz aufruft. Der Editor zeigt den Typ am
Draht, hebt beim Ziehen passende Eingänge hervor und lehnt unpassende mit Grund ab; die
Typprüfung braucht den Katalog und läuft im Editor (noch nicht in der Server-Prüfung).

**Live-Zustand.** Jede Instanz auf der Fläche zeigt, ob sie registriert ist, und die aktuellen
Werte ihrer lesenden Operationen (abgefragt, und sofort nach jedem Push neu) sowie die Werte
ihrer `BROADCAST`/`STREAM`-Operationen (gepusht, mit Uhrzeit); eine Änderung leuchtet kurz auf
(`GET /api/live`, ein Ereignisstrom pro Instanz). Gelesen werden nur Operationen ohne
Pflicht-Parameter, die als REST-GET angeboten werden oder nur lesend heißen (`is…`, `get…`,
`has…`, `read…`, `list…`): `toggle()` und ähnliche werden nie automatisch aufgerufen. Das ist
Anzeigezustand neben dem Modell, nicht Teil davon.

`sourceElement`, `sourceFeature` und `targetElement` sind Erweiterungen von BPMN in
`flow.ecore` (2026-11-16, mit Markus abgestimmt), neben `sourcePort` für Node-RED.

Attribut-Ausgänge gibt es nur für Ergebnisklassen, deren Paket bekannt ist. Die Gerätemodelle
(Matter, Zigbee, …) nennt der Katalog nur per `href`; der Broker liefert die Pakete bisher nicht
aus (Kandidat für ein Ticket).

## Instanzquellen und Instanz-Boxen (Engine, 2026-11-17)

Konzept: `models-and-instances.md`; ausgeführt von `@ddsr-flow/engine`, nicht von Node-RED
(`engine-results.md`).

- `inst:InstanceSource` (abstrakt, `FlowNode`): ein Ausgang mit Instanz-Ereignissen
  (hinzugekommen, geändert, entfernt). `classifier` = Klasse der Instanzen.
  `ddsr:DdsrInstanceSource` fügt `pollInterval` hinzu (Instanz = Implementierung); den Broker nennt
  das Bindungsmodell (`.flowbind`).
- `inst:InstanceBox` (**Entwurf 2**, 17.11.: eine Komponente, `Activity`, **kein** Container):
  `classifier`, `selector` (`FormalExpression`: OCL, JavaScript, Glob
  `http://eclipse.org/fennec/flow/glob` oder Tag `http://eclipse.org/fennec/flow/tag`; leer = alle; er allein legt fest, welche Instanzen zur
  Box gehören), `callTimeout` (ISO-8601, Vorgabe 10 s), `inputs` und `outputs` (die gewählten
  Anschlüsse, je ein `inst:InstancePort`). `Activity` statt `FlowNode`, damit der
  Exception-Ausgang ein BPMN-`BoundaryEvent` bleibt (`attachedToRef: Activity`).
- `inst:InstancePort`: `operation` (Katalogverweis auf `services:ServiceOperation`, Pflicht) und
  `feature` (später: Attribut des Ergebnisses). Ob ein Ausgang Ergebnisse oder gepushte Werte
  liefert, folgt aus der Lieferart der Operation (`VALUE`/`PROMISE` bzw. `BROADCAST`/`STREAM`).
- Drähte liegen **neben** der Box im Prozess (wie an `DdsrInstance`): Quelle → Box ohne
  `targetElement` = Eingang „Instanzen“; `targetElement` = Operation oder `services:Parameter` =
  Aufruf (nur gewählte Eingänge); `sourceElement` = Operation = Ergebnis/Werte (nur gewählte
  Ausgänge); `sourceFeature` = `services:ServiceException` = deklarierte Exception eines Aufrufs.
- Exception-Ausgang: `BoundaryEvent` + `ErrorEventDefinition` an der Box.
- Wer aufgerufen wird (Wert von außen → alle ausgewählten Instanzen; Ablauf einer Instanz → nur
  sie), ist Sache der Engine und nicht modelliert (`engine-results.md`, Entwurf 2).

```xml
<flowElements xsi:type="inst:InstanceBox" id="box" name="VirtualPlug" callTimeout="PT5S">
  <classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>
  <selector body="name.startsWith('vplug')"/>
  <inputs><operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/setOn"/></inputs>
  <outputs><operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug/changes"/></outputs>
</flowElements>
```
- **`classifier`** ist ein Querverweis vom Typ `EObject` mit Katalog-Annotation (wie die
  übrigen Katalogverweise, steht auch in `catalog-refs.ts`). Heute ein Vertrag:
  `<classifier xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug"/>`.
  **Später** jede `EClass` einer Modellquelle (Katalog, Model-Atlas, Upload) als
  `href="nsURI#//Name"`; dann prüft die Engine auch Unterklassen.

## Log-Knoten (Engine, 2026-11-17)

`ops:LogTask` (ein `Task`) zeigt, was an einer Stelle des Flows vorbeikommt (wie der
Debug-Knoten in Node-RED, aber durchlässig):

- `level`: `ops:LogLevel` `DEBUG`, `INFO` (Vorgabe), `WARN`, `ERROR`.
- `message` (optional, `FormalExpression`): OCL (`self` = Wert; `msg`, `instance`) oder
  JavaScript (`msg`, `payload`, `instance`). Leer = der Wert selbst (als JSON, gekürzt).
- Der Knoten reicht das Token **immer unverändert** weiter; ohne ausgehenden Draht ist er ein
  Ende. Typen: Eingang `any`, Ausgang = Typ des Eingangs (wie Weiche und Warten).
- Die Engine schreibt je Token ein Ereignis `log`: Zeit, Deployment, Knoten (`element`, `name`),
  `level`, Herkunft des Tokens (`box`, `instance`, `operation`), `value` (JSON; über 4096 Zeichen
  als gekürzter JSON-Text mit `truncated: true`) und `message`. Ein fehlerhafter Ausdruck ergibt
  `message failed: …`; das Token läuft trotzdem weiter.
- Nur die Engine führt ihn aus; die Node-RED-Transformation kennt ihn (noch) nicht.

```xml
<flowElements xsi:type="ops:LogTask" id="log" name="Log" level="WARN">
  <message language="http://ecma-international.org/ecma-262" body="'plug ' + instance.name + ' is ' + payload"/>
</flowElements>
```

## Filter (Engine, 2026-11-17)

`ops:FilterTask` (ein `Task`, Entscheidung Markus 17.11.): **ein Eingang, ein Ausgang, eine
Bedingung**. Er ersetzt die Weiche mit nur einem Ausgang (Befund 3).

- `condition` (`FormalExpression`, Pflicht): OCL (Vorgabe, nicht geschrieben; `self` = der Wert)
  oder JavaScript (`msg`, `payload`, `instance`).
- Bedingung `true` → das Token läuft **unverändert** weiter. Sonst endet es, und die Engine schreibt
  ein Ereignis **`filtered`** (Knoten `element`/`name`, Herkunft `box`/`instance`, `value`) – nie still.
  Ein Fehler im Ausdruck geht wie bei Skripten an den Exception-Ausgang der Box des Tokens.
- Typen: Ausgang = Typ des Eingangs (wie Weiche, Warten, Log).
- Ein zweiter Ausgang („sonst“) gehört **nicht** zum Filter: dafür ist die Weiche da
  (`ExclusiveGateway`, Bedingungen an den Drähten, `default` = „sonst“). Die Engine lehnt einen
  Filter mit mehr als einem ausgehenden Draht ab; der Editor zieht keinen zweiten.
- Nur die Engine führt ihn aus (er macht ein Modell zum Engine-Modell).
- Editor: Palette „Ablauf“ → „Filter“ (Bedingung `self = true`); der Knoten zeigt Trichter, Name und
  Bedingung (gekürzt mit …). Bei der Weiche steht an jedem ausgehenden Draht seine Bedingung, am
  Standard-Draht „sonst“; ein Klick auf die Beschriftung wählt den Draht.

```xml
<flowElements xsi:type="ops:FilterTask" id="filter-1" name="an?">
  <condition body="self.onOff = true"/>
</flowElements>
```

## Holen und Setzen (Engine, 2026-11-18)

Entscheidung Markus 18.11.: ein **Attribut ist kein Ereignis**. Ein Attribut-Ausgang am Rand einer
Box hat keinen klaren Auslöser. Darum zwei Knoten, die das Token auslöst (`Task`s, Bündel operators):

- `ops:GetTask` („Holen“): ein Eingang, ein Ausgang. Das Token geht mit dem Wert am Pfad seines
  Werts weiter. Typen: Ausgang = Typ des letzten Features des Pfads, `[*]` sobald ein Feature auf
  dem Pfad mehrwertig ist (dann die Werte aller Elemente, in Reihenfolge, Listen flach; Elemente
  ohne Wert fallen weg). Leerer Pfad: der Wert selbst. **Eine Zahl als Schritt** (`0`, `1`, …; seit
  05.12.) auf einer Liste nimmt das Element an dieser Stelle (0: das erste), z. B. `1` nach einem Join:
  der Wert seines zweiten Eingangs (Editor: Typ dieses Eingangs; der Join hat den Typ `[A, B, …]`).
  Ein Feature-Name ist nie eine Zahl.
- `ops:SetTask` („Setzen“): das Token geht mit einer **Kopie** seines Werts weiter, in der die
  Eigenschaft am Pfad den neuen Wert hat (der Wert des Tokens bleibt gleich; kopiert werden die
  Objekte auf dem Pfad, der Rest wird geteilt). Neuer Wert: `expression` (OCL `self` = Wert, oder
  JavaScript `msg`, `payload`, `instance`), sonst das Literal `value`, gelesen nach dem Typ des
  letzten Features (`true`/`false`, Zahl, Text, Name des Enum-Literals, JSON für Klasse oder Liste;
  ohne Typ: JSON, sonst der Text). Typen: Ausgang = Typ des Eingangs.
- **Setzen mit leerem Pfad** (2026-11-25, „Replace the whole value“): der neue Wert ersetzt den
  ganzen Wert (z. B. nach „Start (time of day)“, dessen Wert die Zeit in ms ist: `false : boolean`
  an den Eingang `setOn`). Dann hat der neue Wert einen **deklarierten Typ**, kodiert wie beim
  Trigger: `valueType` (`boolean`, `string`, `int`, `long`, `double`) oder `valueClassifier`
  (Klasse, `href="nsURI#//Name"`), nicht beides. Das Literal `value` wird nach diesem Typ gelesen
  (wie der Wert des Triggers; Klasse: JSON-Objekt); ein Ausdruck (OCL `self` = Wert, JavaScript
  `payload`, `msg`, `instance`) muss einen Wert dieses Typs geben, sonst Fehler der Art **`cast`**
  („set: 4 is not a boolean“) an den Exception-Ausgang der Box, aus der das Token zuletzt kam.
  Das Token behält seine Instanz (`msg.instanceId`, `msg.instance`): ein Box-Eingang danach ruft
  dieselbe Instanz. Typen: Ausgang = deklarierter Typ; der Eingang nimmt alles. Validierung: Typ
  Pflicht, Literal passt zum Typ, Sprache des Ausdrucks registriert. Mit Pfad gelten `valueType`
  und `valueClassifier` nicht. Läuft nur in der Engine (`usesEngine`/`isReplaceSet`; m2t: Fehler
  „runs only in the engine“). Editor: Inspector „Replace the whole value“ mit Typauswahl (Vorgabe:
  Typ des Eingangs, sonst `boolean`; die erste Änderung schreibt ihn ins Modell) und Wert
  (Value/OCL/JavaScript, bei boolean eine Auswahl true/false); Untertitel `= false : boolean`.
- `path`: Liste von `ops:PathStep` (`name`, `feature`). `feature` ist ein Querverweis (`EObject`)
  auf das `EStructuralFeature` (EAttribute oder EReference) des Typs vor dem Schritt; der Pfad geht
  über Referenzen bis zu einem Attribut oder einer Referenz. `name` hält den Namen: die Engine
  arbeitet damit auf einfachen Werten (JSON), ohne Modell. Ein Schritt ohne `feature` ist untypisiert.
- `onMissing` (`ops:MissingValue`): fehlt ein Wert auf dem Pfad (null oder nicht da; bei Setzen vor
  dem letzten Schritt), dann `DROP` (Vorgabe): das Token endet (Grund `filtered`) mit Ereignis
  `filtered` und `message` „Pfad a.b: kein Wert bei a“ – nie still; oder `EXCEPTION`: Fehler der
  neuen Art **`path`** an den Exception-Ausgang der Box, aus der das Token zuletzt kam (ohne Box:
  `unhandled`).
- Editor: Palette „Ablauf“ → „Holen“, „Setzen“. Der Inspector bietet den Pfad Schritt für Schritt
  an: nur die Features des Typs vor dem Schritt (der Typ kommt vom Draht in den Knoten: Ergebnis
  einer Operation, Klasse eines manuellen Starts, ein anderes Holen). Ist der Typ unbekannt, ein
  freier Name (Ausgang `beliebig`). Ein geänderter Schritt löscht die Schritte danach. Setzen: das
  Literal nach dem Typ (Auswahl bei boolean und Enum). Untertitel: `.a.b` bzw. `a.b = Wert`.
- Node-RED (M2T, 2026-11-18; `packages/m2t/src/operators.ts`): Holen wird ein `change`-Knoten
  `set msg.payload` ← JSONata `payload.a.b` (fehlt ein Schritt: kein Wert, kein Fehler; eine Liste
  auf dem Pfad: die Werte aller Elemente, flach). Danach bei `DROP` ein `switch` „is not null“: die
  Nachricht endet still (Node-RED hat kein Ereignis `filtered`). Bei `EXCEPTION` ein
  `function`-Knoten mit `node.error("path a.b: no value", msg)`: ein `catch`-Knoten bekommt den
  Fehler (es gibt keine Box mit Exception-Ausgang). Setzen: zuerst die Prüfung, dass der Wert vor
  dem letzten Schritt ein Objekt ist (`DROP`: `switch` mit JSONata `$type(payload.a) = "object"`;
  `EXCEPTION`: `function` mit `node.error`), dann ein `change`-Knoten `set msg.payload.a.b` ← das
  Literal, getypt nach dem Feature des letzten Schritts, wenn es hier bekannt ist (`num`, `bool`,
  `str`, `json`; sonst wie die Engine: JSON, sonst Text), oder ← der JSONata-Ausdruck. Ein
  JavaScript-Ausdruck wird ein `function`-Knoten (`msg`, `payload`). Ein OCL-Ausdruck geht nicht
  (Fehler der Validierung). Unterschiede zur Engine: eine Liste mit einem Element am Ende von Holen
  gibt das Element (JSONata), eine leere Liste keinen Wert; Setzen geht nicht in Listen hinein;
  Node-RED ändert die Nachricht (Node-RED kopiert sie für jeden weiteren Draht). Ein Modell mit
  Holen/Setzen und sonst nur Node-RED-Knoten bleibt ein Node-RED-Modell (`ENGINE_ONLY` nennt die
  beiden nicht). `LogTask`, `FilterTask`, `AggregateTask` bildet die Transformation nicht ab (nur
  Engine).

```xml
<flowElements xsi:type="ops:GetTask" id="get-1" name="besetzt?" onMissing="EXCEPTION">
  <path name="occupancy"><feature xsi:type="ecore:EReference" href="…#//OccupancySensingCluster/occupancy"/></path>
  <path name="occupied"><feature xsi:type="ecore:EAttribute" href="…#//OccupancyBitmap/occupied"/></path>
</flowElements>
<flowElements xsi:type="ops:SetTask" id="set-1" value="false">
  <path name="occupancy"/><path name="occupied"/>
</flowElements>
<flowElements xsi:type="ops:SetTask" id="set-2" name="aus" value="false" valueType="boolean"/>
<flowElements xsi:type="ops:SetTask" id="set-3" name="nicht" valueType="boolean">
  <expression language="http://ecma-international.org/ecma-262" body="!payload"/>
</flowElements>
```

## New (engine, 2026-11-19)

Decision of Markus 19.11. (`database-provider.md` §9.1, §11.3): a node "New" in the bundle
operators. It is model-driven: the class and the fields are in the model, the inspector form comes
from the EClass.

- `ops:NewTask`: one input, one output. `classifier` (`EObject`, `href="nsURI#//Name"`, as the class
  of a cast; required by validation) and `fields` (`ops:FieldAssignment[*]`). The output type is the class.
- `ops:FieldAssignment`: `feature` (`EObject`, the `EStructuralFeature` of the class,
  `href="nsURI#//Class/feature"`) and `value` (`flow:FormalExpression`, role VALUE; OCL `self` = the
  value of the token, or JavaScript `msg`, `payload`, `instance`).
- Settable features: attributes, containment references and (since 2026-12-05) cross references (e.g.
  `Bestellung.kunde` = an object that a DB box read), that are changeable, not derived, not
  transient. Not the container side of a containment. A feature without a field keeps its default value (the value of a new EObject of the
  class). A required feature (lowerBound ≥ 1, no default value) without a field: validation error.
  Also errors: no class, an abstract class, a field for a feature that the class does not have,
  two fields for one feature. A class whose package is not loaded: a warning (no checks; the engine
  makes an object of the fields only).
- Engine (`packages/engine-operators/src/new.ts`): for each token, the plain value in the shape of
  `toPlain` (the features in the order of the class, an enum value as its literal, also from its
  number, a `Date` as ISO text). A value that does not fit its feature, or null/no value for a
  required feature: a failure of kind **`cast`** (text `new Measurement: time: … is not a date (ISO
  8601 text)`), to the exception output of the box the token came out of last (without a box: `unhandled`).
- Node-RED (`packages/m2t/src/new.ts`): JavaScript fields: one `function` node. JSONata fields: a
  `change` node `set msg.payload` ← the JSONata object `{ "time": (…), … }`, then a `function` node.
  The `function` node puts the values on the defaults of the class and makes the checks of the
  engine (same texts; a problem calls `node.error`). OCL fields and mixed languages: validation
  error. Differences: the class must be loaded when M2T runs (else a warning, no defaults, no
  checks); in the engine a JavaScript value `undefined` is the value of the token (rule of the
  JavaScript bundle), in Node-RED `undefined` keeps the default.
- Editor: palette "Flow" → "New" (icon `add_box`). The panel: the class (as for a cast), then one row
  for each settable feature with its type, `*` for a required feature, the language and the expression.
  An empty expression removes the field. Another class removes all fields.

```xml
<flowElements xsi:type="ops:NewTask" id="new-1" name="measurement">
  <classifier xsi:type="ecore:EClass" href="urn:example:history:1.0#//Measurement"/>
  <fields>
    <feature xsi:type="ecore:EAttribute" href="urn:example:history:1.0#//Measurement/source"/>
    <value body="'matter:1/2'"/>
  </fields>
</flowElements>
```

## Serialisierer und Cast (Engine, 2026-11-17)

Entscheidung 5 (`models-and-instances.md` Abschnitt 7): strenge Typen, keine impliziten Casts.
Zwei sichtbare `Task`s, **Extension to BPMN**, nur die Engine führt sie aus (`codecs.md`):

- `codecs:SerializeTask`: `format` (`codecs:CodecFormat` `JSON` Vorgabe, `XMI`). Ausgang `string`.
- `codecs:CastTask`: Zieltyp `type` (boolean, string, int, long, double) **oder** `classifier`
  (Klasse, `href="nsURI#//Name"`, wie beim manuellen Start); `format` für Klassen (`AUTO`
  Vorgabe: XMI bei `<`, sonst JSON). Eingang: untypisiert (Node-RED) oder `string`. Ausgang: Zieltyp.
- Fehlgeschlagener Cast: Fehler Art `cast` an den Exception-Ausgang der Box, aus der das Token
  zuletzt kam; ohne Box Ereignis `cast-failed`, das Token endet.

```xml
<flowElements xsi:type="codecs:SerializeTask" id="ser" name="Serialisieren" format="JSON"/>
<flowElements xsi:type="codecs:CastTask" id="cast" name="Cast" type="boolean"/>
<flowElements xsi:type="codecs:CastTask" id="cast2" format="JSON"><classifier href="http://x.org/plug#//OnOff"/></flowElements>
```

## Manueller Start „Auslösen“ (Engine, 2026-11-17)

BPMN kennt keinen manuellen Start: ein Start-Ereignis ohne Definition („None“) wird in den
BPMN-Engines per API gestartet; in unserer Engine feuert es aber einmal beim Deploy. Darum eine
eigene Definition, **Extension to BPMN**: `StartEvent` + `flow:ManualEventDefinition`.

- `value` (`FormalExpression`): der Wert des Tokens. Sprache **Literal**
  `http://eclipse.org/fennec/flow/literal` (Text, nach dem Typ gelesen: `true`/`false`, Zahl, Text
  bei `string`, JSON-Objekt bei einer Klasse), **OCL** oder **JavaScript** (bei jedem Auslösen
  ausgewertet).
- Deklarierter Typ, genau eines von beiden: `type` (primitiv: `boolean`, `string`, `int`, `long`,
  `double` – die Namen des Katalogs) oder `classifier` (Querverweis auf eine Klasse einer
  Modellquelle, `href="nsURI#//Name"`, Typ `EObject` wie `InstanceBox.classifier`).
- `timeCycle` (optional): `R[n]/<Dauer>`, dann zusätzlich wiederholt wie der Timer-Start.
- **Strenge Typen:** der Ausgang des Starts hat den deklarierten Typ; Drähte nur an passende
  Eingänge (Editor und `validate`). Ein Literal wird beim Deploy geprüft, ein OCL-/JS-Wert bei jedem
  Auslösen (falscher Typ → abgelehnt, kein Cast).
- Ausgelöst wird **von außen** (Knopf ▶ am Knoten, `POST /api/engine/:deployment/trigger/:element`):
  ohne Herkunft, an einem Eingang einer Box also an **alle** ausgewählten Instanzen.
- Ein Modell mit manuellem Start ist ein Engine-Modell; die Node-RED-Transformation kennt ihn nicht.

```xml
<flowElements xsi:type="flow:StartEvent" id="trigger" name="Auslösen">
  <eventDefinitions xsi:type="flow:ManualEventDefinition" id="trigger-def" type="boolean">
    <value language="http://eclipse.org/fennec/flow/literal" body="true"/>
  </eventDefinitions>
</flowElements>
```

## Drähte: Parallelität und Zeit (Engine, 2026-11-18)

Entscheidungen Markus vom 18.11. (`wires-and-messaging.md` §7). Ein Block in `flow.ecore`:

| Element | Attribut | Bedeutung |
|---|---|---|
| `inst:InstanceBox` | `concurrency : Concurrency = SERIAL` | Aufrufe je Instanz: ein Postfach je Eingang und Instanz |
| `inst:InstancePort` | `concurrency : Concurrency = INHERIT` | nur Eingänge: eigene Regel, INHERIT = wie die Box |
| `flow:IntermediateCatchEvent` | `timerMode : TimerMode = DELAY` | neuer Token desselben Schlüssels: DELAY (jeder für sich), RESTART (Entprellen), KEEP_FIRST (neue verwerfen) |
| `flow:ParallelGateway` | `timeout : EString` (ISO-8601) | nur Join: Frist ab dem ersten Token eines Schlüssels; danach Fehler Art `timeout` |
| `flow:ParallelGateway` | `joinMode : JoinMode = BARRIER` | nur Join: BARRIER (ein Token je Eingang) oder LATEST (neuester Wert je Eingang, combine latest) |
| `flow:EventBasedGateway` | (BPMN, gab es) | wird jetzt ausgeführt: das erste der folgenden Ereignisse (Timer, Signal) gewinnt, je Token |
| `ops:AggregateTask` (neu, `Task`) | `key : FormalExpression [0..1]`, `size : EInt = 0`, `timeout : EString` | Sammeln: ein Fenster je Schlüssel (leer: Instanz), fertig bei `size` Werten oder nach `timeout`; Ausgabe: Liste |
| `flow:CatchEvent` | `throttle` (gab es) | wird jetzt von der Engine ausgeführt, je Schlüssel |

- `Concurrency` = `INHERIT | SERIAL | PARALLEL | LATEST | DROP_WHILE_BUSY` (INHERIT an der Box = SERIAL).
- `TimerMode` = `DELAY | RESTART | KEEP_FIRST`.
- `JoinMode` = `BARRIER | LATEST`.
- Schlüssel ist die Instanz, für die der Token läuft (Herkunft); Tokens von außen haben den leeren Schlüssel.
- Eine Frist an der Box ist ein `BoundaryEvent` mit `TimerEventDefinition` (`timeDuration`) – keine
  neue Klasse; der Exception-Ausgang bleibt das `BoundaryEvent` mit `ErrorEventDefinition`.
- Alte Modelle laden unverändert (Vorgaben werden nicht geschrieben); sie laufen aber jetzt **seriell
  je Instanz** statt parallel.

```xml
<flowElements xsi:type="inst:InstanceBox" id="box" concurrency="LATEST">…
  <inputs concurrency="PARALLEL"><operation href="ddsr://contracts#matter.OnOff@1.0.0/getState"/></inputs>
</flowElements>
<flowElements xsi:type="flow:IntermediateCatchEvent" id="wait-1" timerMode="KEEP_FIRST">
  <eventDefinitions xsi:type="flow:TimerEventDefinition" id="timer-1" timeDuration="PT5S"/>
</flowElements>
<flowElements xsi:type="flow:IntermediateCatchEvent" id="throttle-1" throttle="PT5S"/>
<flowElements xsi:type="flow:ParallelGateway" id="join" timeout="PT2S"/>
<flowElements xsi:type="flow:ParallelGateway" id="latest" joinMode="LATEST"/>
<flowElements xsi:type="flow:EventBasedGateway" id="race"/>
<flowElements xsi:type="ops:AggregateTask" id="collect" size="10" timeout="PT5S">
  <key language="http://ecma-international.org/ecma-262" body="payload.room"/>
</flowElements>
```

## Signale zwischen Flows (Engine, 2026-11-18)

Keine neue Klasse: `flow:Signal` (`RootElement`, `name`) und `flow:SignalEventDefinition`
(`signalRef`) aus `flow.ecore`. Signale passen **über den Namen** zusammen (jedes Modell hat sein
eigenes `Signal`-Element; der Editor hält eins je Name).

| Element | Palette | Engine |
|---|---|---|
| `IntermediateThrowEvent` + Signal | „Signal senden“ | wirft mit dem Wert des Tokens, Token läuft weiter |
| `EndEvent` + Signal | – (Definition im Inspektor) | wirft, Token endet |
| `StartEvent` + Signal | „Signal empfangen“ | startet je Signal ein Token mit dessen Wert |
| `IntermediateCatchEvent` + Signal | „Auf Signal warten“ | Token wartet, läuft mit dem Wert des Signals weiter |

Korrelation: das Signal trägt die Instanz des werfenden Tokens; der Box-Eingang ruft dann nur
diese Instanz, ein wartendes Token nimmt nur ein Signal seiner Instanz (oder eins ohne Instanz).
Transport: LOCAL (alle Deploys einer Engine). Modelle mit Signalen sind Engine-Modelle
(`ENGINE_ONLY` enthält `SignalEventDefinition`). SPI und Ereignisse: `engine-spi.md`, §4.

## Engine-SPI als Ecore (2026-11-18)

`packages/engine-spi/model/engine.ecore` (nsURI `http://eclipse.org/fennec/flow/engine/1.0`,
Präfix `engine`): Schnittstellen als EClasses mit `interface="true"` und EOperations
(`ElementHandler`, `InstanceSourceConnector`, `Connector`, `Codec`, `ExpressionLanguage`,
`ValidationRule`, `Clock`, `SignalTransport`, Kontexte), Daten (`Instance`, `CallTarget`,
`Failure`, `SignalMessage`, `Problem`) und das Spurmodell (`Trace`, `EngineEvent` mit einer
Unterklasse je Ereignistyp). Erweiterungen sind eigene EPackages (`ddsr.ecore`, `red.ecore`) plus
Bündel mit Handlern je EClass. Text: `engine-spi.md`.

## Verweise auf Verträge und Operationen

Vertrag und Operation sind **Querverweise** auf die Objekte des DDSR-Katalogs
(`services:ServiceInterface`, `services:ServiceOperation`), keine Strings mehr (2026-11-16).
`ContractRef` ist entfallen.

| Merkmal | zeigt auf |
|---|---|
| `DdsrServiceTask.contract`, `DdsrStateEventDefinition.contract`, `DdsrRegistryEventDefinition.contract`, `DdsrProvider.contract` | `ServiceInterface` |
| `InstanceSource.classifier`, `InstanceBox.classifier` | `ServiceInterface` (später auch `EClass`) |
| `InstancePort.operation` | `ServiceOperation` der Klasse der Box |
| `DdsrServiceTask.operation`, `DdsrStateEventDefinition.operation` (Push) | `ServiceOperation` des Vertrags |
| `DdsrOperationEventDefinition.operation`, `DdsrBroadcastEventDefinition.operation` | `ServiceOperation` des Anbieter-Vertrags (eigener oder aus dem Katalog) |

```xml
<contract  xsi:type="services:ServiceInterface" href="ddsr://contracts#flow.test.VirtualPlug@1.0.0"/>
<operation xsi:type="services:ServiceOperation" href="ddsr://contracts#flow.test.VirtualPlug@1.0.0/setOn"/>
```

- Fragment `Vertrag[@Version][/Operation]`, ohne Version: der neueste Vertrag dieses Namens.
  Wer im Editor einen Vertrag aus dem Katalog wählt, bekommt die Version mitgeschrieben.
- `ddsr://contracts` ist eine Ressource (`ContractsResource`, `@ddsr-flow/catalog`), in die
  Editor und Server die Kataloge der Broker laden. Ohne Katalog bleibt der Verweis ein Proxy
  mit seiner URI: Laden und Speichern verlieren nichts, und die Namen sind lesbar (`refName`).
  Die Transformation nach Node-RED braucht deshalb keinen Katalog.
- Operationen eines **eigenen** Vertrags (`DdsrProvider.ownContract`) sind Verweise innerhalb
  des Dokuments.
- Typ im Metamodell ist `EObject`, weil das services-Paket zur Laufzeit geladen wird; die
  gemeinte Klasse steht in der Annotation `http://eclipse.org/fennec/flow/catalog` (`type`).
  `@emfts/codegen` übernimmt Annotationen nicht ins generierte Paket, daher steht dieselbe
  Liste in `flow-model/src/catalog-refs.ts`; ein Test hält beide gleich.
- Die Validierung prüft die Klasse und dass eine Operation zum Vertrag des Elements gehört;
  die Katalogprüfung des Servers, dass es Vertrag und Operation im Katalog gibt.

## Anzeigemodell `.flowdi` (2026-11-18)

Entscheidung Markus (`wires-and-messaging.md` §4, Schritt 6): Ausführung und Anzeige sind
getrennt. Das Ausführungsmodell (`<name>.xmi`, das deployt wird) hat **kein Layout** mehr;
`FlowNode.x/y` sind aus `flow.ecore` entfernt. Das Layout steht im Anzeigemodell
`<name>.flowdi` (`flowdi.ecore`, nach BPMN DI, viel kleiner):

| `flowdi.ecore` | BPMN DI | Inhalt |
|---|---|---|
| `FlowDiagram` (id, name, `element`, `shapes`, `edges`) | `BPMNDiagram` + `BPMNPlane` | Wurzel der `.flowdi`; `element` zeigt auf `flow:Definitions` |
| `Shape` (`element`, x, y, width, height, collapsed) | `BPMNShape` + `dc:Bounds`, `isExpanded` | ein platziertes Element; x/y = linke obere Ecke. width/height 0: der Editor berechnet die Größe (Boxen, Instanzquellen) |
| `Edge` (`element`, `waypoints`, `label`) | `BPMNEdge` + `di:waypoint`, `BPMNLabel` | ein Draht (`SequenceFlow`); ohne Wegpunkte zeichnet der Editor ihn aus den Ports. Knickpunkte (2026-11-19): Draht ziehen oder Doppelklick fügt einen ein, Punkt ziehen verschiebt, Doppelklick entfernt; `waypointsOf`/`setWaypoints`. `label` noch nicht genutzt |
| `Point` (x, y) | `dc:Point` | |

Die Verweise gehen über Dokumentgrenzen, relativ, über die id:

```xml
<flowdi:FlowDiagram … id="auto-off-diagram" name="auto off">
  <element xsi:type="flow:Definitions" href="auto-off.xmi#auto-off"/>
  <shapes x="100" y="100">
    <element xsi:type="flow:StartEvent" href="auto-off.xmi#switched-on"/>
  </shapes>
</flowdi:FlowDiagram>
```

- **Laden/Speichern** (`flow-model/src/diagram.ts`): `loadFlow(xmi, flowdi?, { name })` legt beide
  Ressourcen in eine Ressourcenmenge; `saveFlow(files, name)` schreibt beide (die hrefs zeigen dann
  auf `<name>.xmi`; Shapes entfernter Elemente fallen weg). Beim Laden zeigen relative hrefs auf
  eine `.xmi` immer auf das mitgeladene Modell: ein kopiertes oder umbenanntes Dateipaar passt weiter.
- **Positionen** liest und schreibt `positionOf(element)` / `setPosition(element, x, y)`: sie finden
  das Diagramm über die Ressourcenmenge des Elements. Editor (`ops.ts` `boxOf`, `placeAt`,
  `moveBy`, `remove`) und M2T (Positionen der Node-RED-Knoten) brauchen dafür kein Extra-Argument.
- **Migration:** Alte Dateien mit `x`/`y` an den Knoten laden ohne Fehler. `splitLayout(xmi)` nimmt
  die Attribute aus dem Text (vor dem Parsen; Kommentare, CDATA und `>` in Werten bleiben
  unberührt) und liefert die Positionen je id. `loadFlow` legt sie ins Diagramm (`migrated = true`),
  `loadXmi` (Engine, Server) verwirft sie. Der Server teilt alte Dateien beim Start, beim Lesen
  (GET) und beim Speichern (PUT eines älteren Editors) in `.xmi` + `.flowdi`; der Editor zeigt
  „Positionen aus dem alten Format übernommen“ und speichert beide Dokumente.
- **REST:** `GET/PUT /api/flows/:name` bleibt das Ausführungsmodell (rückwärtskompatibel),
  dazu `GET/PUT /api/flows/:name/diagram` (404: noch kein Anzeigemodell). Deploy liest nur
  `<name>.xmi`; nur die Node-RED-Vorschau/-Flows lesen das Diagramm (Lage der Knoten in Node-RED).
- **Beispiele:** `docs/examples/*.xmi` und die Engine-Fixtures (`packages/engine/test/fixtures/*.xmi`)
  bleiben **im alten Format** – sie sind Eingabe der Migrationstests. Die Golden-Dateien von M2T
  (`packages/m2t/test/golden/*.xmi` + `*.flowdi`) und des Editors (`editor/test/fixtures/built-box.*`)
  sind im neuen Format.
- Kein Undo im Editor (gibt es auch sonst nicht); Verschieben ändert nur das Diagramm.

## Bindungsmodell `.flowbind` (2026-11-18)

Entscheidung Markus (`wires-and-messaging.md` §7, Punkt 5; Schritt 7): Der Broker gehört nicht ins
Ausführungsmodell. `<name>.xmi` ist **transportfrei**: kein `ddsr:Broker`, kein Attribut `broker`
an `DdsrInstanceSource`, `DdsrInstance`, `DdsrServiceTask`, `DdsrStateEventDefinition`,
`DdsrRegistryEventDefinition`, `DdsrProvider`. Die dritte Ressource je Flow ist `<name>.flowbind`:

| Klasse | Paket | Inhalt |
|---|---|---|
| `FlowBinding` (id, name, `element`, `bindings`, `elements`) | `flowbind` | Wurzel der `.flowbind`; `element` zeigt auf `flow:Definitions` |
| `Binding` (abstrakt; id, name) | `flowbind` | **Erweiterungspunkt**: ein Bündel leitet in seinem eigenen EPackage ab |
| `ElementBinding` (`element`, `binding`) | `flowbind` | ein Element des Ausführungsmodells nutzt eine Bindung (höchstens ein Eintrag je Element) |
| `SignalBinding` (`transport`: `SignalTransport` = `LOCAL`) | `flowbind` | Transport eines `flow:Signal` (Entscheidung 4: LOCAL); DDSR-Messaging kommt mit dem Bündel |
| `Broker` (url, callBase, transport, events, mqttUrl) | `ddsrbind` | DDSR-Broker; Attribute wie früher `ddsr:Broker`. Enums `Transport`, `RegistryEvents` liegen mit ihm in `ddsrbind` |
| `ProviderEndpoint` (`broker`, mqttUrl, channel) | `ddsrbind` | (2026-11-19) Transport eines `DdsrProvider`: Broker plus MQTT-URL und Topic-Präfix (bis dahin `DdsrProvider.mqttUrl`/`channel` im Ausführungsmodell). Ohne eigene Werte ist der Anbieter direkt an seinen Broker gebunden |

```xml
<flowbind:FlowBinding … id="vplug-off-binding">
  <element xsi:type="flow:Definitions" href="steckdosen-box.xmi#vplug-off"/>
  <bindings xsi:type="ddsrbind:Broker" id="broker-1" name="lokal" url="http://localhost:18887/ddsr/rest"
            transport="MESSAGING" events="MQTT" mqttUrl="mqtt://localhost:18830"/>
  <elements binding="broker-1">
    <element xsi:type="ddsr:DdsrInstanceSource" href="steckdosen-box.xmi#source-1"/>
  </elements>
</flowbind:FlowBinding>
```

**Richtung des Verweises: von der Bindung zum Element** (`href`, wie `.flowdi`), nicht ein
Schlüssel `binding="pi"` am Element. Gründe: (1) Das Ausführungsmodell bleibt ganz frei von
Bindung – kein Attribut, das nur für einen Transport da ist; ein Modell ohne `.flowbind` ist gültig
EMF, nur nicht lauffähig. (2) Dasselbe Muster wie `flowdi:Shape.element`: dieselben Werkzeuge
(Laden in eine Ressourcenmenge, relative hrefs, Umbenennen, Aufräumen entfernter Elemente).
(3) Echte EMF-Querverweise statt Strings: Werkzeuge (Validierung, Editor) lösen sie auf.
(4) Dasselbe Ausführungsmodell lässt sich mit anderen Bindungen deployen (Test-Broker, Pi).
Ein Schlüssel am Element hätte in `flow.ecore` (oder in jeder DDSR-Klasse) ein Feld gebraucht.

**Wo die DDSR-Bindung liegt:** eigenes Paket `ddsrbind.ecore`, nicht in `ddsr.ecore`. Beide gehören
dem DDSR-Bündel, aber `ddsr.ecore` ist Ausführung (wird deployt, braucht nur `flow.ecore`),
`ddsrbind.ecore` ist Bindung (braucht `flowbind.ecore`). So lädt ein Werkzeug das Ausführungsmodell
ohne Bindungspakete. Ein weiteres Bündel macht es genauso: `<bündel>bind.ecore` mit Unterklassen
von `flowbind:Binding`.

- **API** (`flow-model/src/binding.ts`): `bindingOf(element)`, `brokerFor(element)`,
  `brokersOf(o)`, `setBinding(element, binding)` (undefined löscht), `removeBindings(element)`,
  `createBroker({...})`, `attachBinding(defs)`, `bindingResolver(flowBinding)`. Sie finden das
  Bindungsmodell über die Ressourcenmenge des Elements (wie `positionOf`).
- **Laden/Speichern:** `loadFlow(xmi, flowdi?, { name, flowbind })` legt alle drei Ressourcen in eine
  Ressourcenmenge; `saveFlow` liefert `{ xmi, flowdi, flowbind }` (Einträge entfernter Elemente
  fallen weg). `loadXmi` legt bei alten Dateien ein Bindungsmodell in dieselbe Ressourcenmenge.
- **Migration:** `splitBinding(xmi)` nimmt `ddsr:Broker`-Wurzelelemente und die Attribute
  `broker="<id>"` der DDSR-Elemente aus dem Text (wie `splitLayout`); `loadFlow`/`migrateFlow`
  legen sie ins Bindungsmodell (gleiche ids; ein Broker mit gleicher id in einer vorhandenen
  `.flowbind` bekommt die Werte der alten Datei). Server: beim Start, bei GET und PUT; Editor: beim
  Öffnen („Positionen und Broker aus dem alten Format übernommen“).
- **REST:** `GET/PUT /api/flows/:name/binding` (404: noch keins). PUT antwortet mit den Problemen
  (erst mit der Bindung sind die Broker da). Der Editor speichert Modell, Bindung, Anzeige.
- **Engine:** `Engine.deploy(definitions, name, bindings)` – `bindings` ist ein Resolver
  `(element) => Binding | undefined` (Vorgabe: das Bindungsmodell in der Ressourcenmenge). Der
  Server übergibt `bindingResolver(<name>.flowbind)`. Die eine Stelle, die den Broker liest:
  `brokerOf(source, bindings)` (heute `engine.ts`, zieht ins DDSR-Bündel).
- **M2T:** die `ddsr-broker`-Knoten kommen aus dem Bindungsmodell; `flows.json` unverändert.
- **Editor:** Knopf „Broker: …“ (Wurzelleiste) zeigt die Broker der Bindung; „Neu“ legt den Broker
  des lokalen Stacks in der Bindung an; im Inspektor einer Instanzquelle (und der anderen
  DDSR-Elemente) wählt „Bindung (.flowbind)“ den Broker oder legt einen neuen an und bearbeitet ihn.
- Golden-Dateien: `packages/m2t/test/golden/*.flowbind`, `editor/test/fixtures/built-box.flowbind`.
  `docs/examples/*.xmi` und die Engine-Fixtures bleiben im alten Format (Eingabe der Migration).

## Beispiel 1: Marks Nachtlicht-Regel

```
Definitions "hallway"  imports: https://iwoms.org/emf/matter/1.6.1/clusters
└ Process "hallway"
  └ Rule "nightLight"  contextType = OccupancySensingCluster, mode = REACTIVE
    ├ StartEvent "occupied at night"
    │   ddsr:DdsrStateEventDefinition  contract matter.OccupancySensing, selector matter:*/2
    │   ConditionalEventDefinition     condition (OCL):
    │       self.occupancy.occupied and (now().hour >= 22 or now().hour < 6)
    │   parallelMultiple = true
    ├ ddsr:DdsrServiceTask "light on"  contract matter.OnOff, operation on, selector matter:2/1
    └ SequenceFlow  start → "light on"
  └ Rule "lightOff"
    ├ StartEvent  ddsr:DdsrStateEventDefinition + Conditional "not self.occupancy.occupied"
    ├ IntermediateCatchEvent  Timer timeDuration PT5M (cancelOnFalse = true)
    └ ddsr:DdsrServiceTask "light off"  operation off
```

## Beispiel 2: der Spike-Flow

```
Process "spike"
├ StartEvent  Timer timeDate = <deploy>
├ ddsr:DdsrServiceTask "read"    matter.OnOff.getState, matter:2/1
├ ddsr:DdsrServiceTask "toggle"  matter.OnOff.toggle,   matter:2/1
├ IntermediateCatchEvent  Timer PT2S
├ ddsr:DdsrServiceTask "read again"  getState
├ ExclusiveGateway  → "on" if original, else "off" (conditionExpression in OCL)
└ BoundaryEvent (Error) an jedem Task → ScriptTask "log"
```

## Offen im Entwurf

- ~~Layout steht noch in `FlowNode.x/y`~~ – erledigt 2026-11-18: Anzeigemodell `.flowdi` (oben).
- ~~Broker im Ausführungsmodell~~ – erledigt 2026-11-18: Bindungsmodell `.flowbind` (oben).
  ~~`DdsrProvider.mqttUrl`/`channel` im Ausführungsmodell~~ – erledigt 2026-11-19:
  `ddsrbind:ProviderEndpoint`; `splitBinding` nimmt die beiden Attribute aus alten Dateien,
  `applyLegacyBinding` legt den Endpunkt mit dem Broker des Anbieters an (Server: Start, GET, PUT;
  Editor: Öffnen). API `providerEndpointOf`, `providerTransport`, `setProviderTransport`, `setBrokerOf`;
  M2T liest `providerTransport`. Inspektor „Bindung (.flowbind)“ eines Anbieters: „MQTT-URL“, „Kanal“.
- `Property`-Gültigkeit (Rule, Process, global) und Zustand über Neustarts (Marks offene Frage).
- `DdsrStateEventDefinition` neben `ConditionalEventDefinition` braucht `parallelMultiple = true`
  – prüfen, ob eine eigene, kombinierte Form im Editor leichter ist.
- Laden in EMFTs und Codegen sind noch nicht geprüft (Beginn Phase 1).
- Parameter eines Aufrufs (`dataInputAssociations.target`) sind noch Namen; als Verweis auf
  `services:Parameter` wären sie im Editor genauso wählbar wie die Operation.
- Zwei Verträge mit gleichem Namen und gleicher Version (verschiedener Fingerprint, z. B.
  `flow.test.Presence` im lokalen Katalog) unterscheidet der Verweis nicht: er trifft den neueren.
  Abhilfe wäre der Fingerprint im Fragment.
- `@emfts/codegen` lässt `eAnnotations` weg (auch die Dokumentation): Kandidat für ein EMFTs-Ticket.
