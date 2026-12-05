# Drähte und Messaging (Konzept, Entwurf 1)

Stand 2026-11-18, zur Diskussion. Auftrag Markus (18.11.): DDSR nutzt seit dem neuesten Stand
EMF-Messaging; Drähte mitmodellieren, Aspekte des Messaging berücksichtigen; Parallelität,
Sequenzierung, Abhängigkeiten, zeitliche Bedingungen – ist das bei uns sinnvoll abgebildet?
Dazu die Vorgaben vom selben Tag: Anzeige- und Ausführungsmodell trennen, Modell erweiterbar
(eigene EPackages, TSM-Bündel), Engine-Schnittstellen sprachneutral (Java-Implementierung
möglich), Regeln neu durchdenken.

Quellen: `[engine.ts]` = `packages/engine/src/engine.ts`; DDSR = `emf.services` Stand
`origin/snapshot` (Pfade relativ dazu); Gecko = `org.gecko.messaging`, Zweig `osgitech`
(den nutzt DDSR: `cnf/ext/central.mvn`, „Gecko Messaging 2.0 (branch osgitech)“; der Zweig
`main` ist veraltet, 2024). **Vermutung** markiert alles, was nicht belegt ist.

## 1. Heute: was ein Draht in unserer Engine ist

Ein Draht ist eine **Übergabe im Speicher**: `fire()` kopiert die Nachricht flach und startet je
Draht einen eigenen asynchronen Ablauf, ohne zu warten `[engine.ts fire/enter]`. Kein Puffer,
keine QoS, keine Quittung. Messaging gibt es nur an den Rändern: Instanzquelle (Registry-Ereignisse
über SSE/MQTT oder Abfrage, `ddsr.ts watch`), Aufrufe einer Box über `FlowClient` (REST oder
MESSAGING, `ddsr:Broker.transport`), Node-RED-Stücke (Aufruf-ID `msg._flowCall`, `red.ts`).

| Aspekt | Verhalten heute (Beleg) | Lücke |
|---|---|---|
| Parallele Tokens | Jeder Wert ist ein eigener Token; beliebig viele laufen gleichzeitig, je Instanz und je Auslöser unbegrenzt `[engine.ts fire]` | keine Grenze, keine Wahl |
| Reihenfolge | Instanzereignisse je Instanz in Reihenfolge (`BoxRuntime.handle`, Kette je id). Tokens auf einem Draht: **keine** Garantie – Skripte, OCL, Aufrufe sind `await`; ein späterer Token kann einen früheren überholen. ONCE-Antworten in beliebiger Folge (Entscheidung 3, `models-and-instances.md` §7) | „je Instanz geordnet“ nicht wählbar |
| Gleichzeitige Aufrufe in eine Instanz | Keine Serialisierung: `Activation.call` läuft für jeden Token sofort `[engine.ts]` | kein „seriell“, „nur der neueste“, „verwerfen solange beschäftigt“ |
| Parameter-Eingänge | „Letzter Wert je Parameter“ (`Activation.args`) – ein verstecktes *combine-latest* | nicht modelliert, nicht sichtbar |
| Fork | Mehrere Drähte aus einem Ausgang = Kopien, parallel. Nur flache Kopie: das Objekt im `payload` teilen sich die Zweige (**Vermutung**: ein JS-Skript, das es ändert, wirkt im Nachbarzweig) | |
| Join / `ParallelGateway` | **Nicht ausgeführt**: `validate.ts` lehnt ab („not executed by the engine yet“); ebenso `EventBasedGateway` | kein „nach A und B“, keine Barriere |
| Abhängigkeiten zwischen Flows | Keine. Deployments sind unabhängig; Message/Signal-Ereignisse werden nicht ausgeführt. Zwei Deployments mit einer Box auf `matter:2/1` rufen sie unabhängig auf | kein Signal zwischen Flows, kein Konfliktschutz |
| Zeitlimit | Nur für ONCE: `InstanceBox.callTimeout` (Vorgabe 10 s), `RedTask.timeout` `[calls.ts once]` | kein Leerlauf-Zeitlimit für Ströme, kein „innerhalb von“ für eine Folge |
| Timer | `IntermediateCatchEvent` = `sleep` je Token (jedes, auch ohne Timer-Definition: 0 ms). Zyklus-Start feuert, ohne auf den vorigen Durchlauf zu warten `[engine.ts startEvent]` | kein Neustart (Entprellen) |
| Throttle/Debounce | `CatchEvent.throttle` steht im Modell, die Engine **ignoriert** es; nur der alte Weg nach Node-RED erzeugt `delay` (`m2t/src/transform.ts:272`) | nicht ausgeführt |
| Überlappung | Abfrage alle 2 s → Filter → 5 s → `off`: mehrere `off` je Ausschalten (Befund 17.11., `status.md`) | Folge der fehlenden Regel je Instanz |
| Rückkopplung | `changes → Log → setOn` schwang endlos (Befund 18.11., `status.md`); nur eine Warnung im Editor | keine Entprellung, kein Schutz |
| Fehler | Fehler → Exception-Ausgang der Box, sonst `unhandled` `[engine.ts fail]` | kein Retry, keine Dead-Letter-Ablage |
| Abbruch | `AbortSignal` beim Ende der Aktivierung; der Anbieter rechnet weiter (`engine-results.md`, Befunde) | |
| Strom-Ende | `sink.end` wird verworfen: kein Ereignis, kein Token (`openStream`, `end: () => undefined`); `messaging.ts subscribe` meldet das Ende gar nicht | Ende und Grund unsichtbar |
| Gegendruck | Keiner. `messaging.ts subscribe` holt den nächsten Wert sofort nach `onValue`, die Engine wartet nicht. Der Kredit der DDSR-Session (s. u.) bremst also nie an der Engine; Arbeit staut sich in der Engine (**Vermutung**: Speicher wächst bei schnellen Strömen ohne Grenze) | |

**Kurz:** Heute gilt „jeder Wert ist ein unabhängiger, ungebremster Ablauf“. Das reicht für
einfache Reaktionen. Für das Steuern von Geräten fehlen: Regel je Instanz (seriell / neuester /
verwerfen), Join mit Korrelation, Entprellen/Drosseln, sichtbares Strom-Ende, Gegendruck,
Signale zwischen Flows.

## 2. Was DDSR und Gecko Messaging bieten

| Konzept | Quelle | Im Flow-Modell sichtbar? |
|---|---|---|
| `Delivery` VALUE / PROMISE / STREAM / **BROADCAST** (geteilter Strom, kein Gegendruck) | `services.ecore` `Delivery`; Commit `7f9df95` | Ja, als Art des Ports. Heute bildet `ddsr.ts deliveryOf` BROADCAST auf STREAM ab – BROADCAST sollte eigene Art werden |
| `OverflowPolicy` FAIL / DISCARD_OLDEST / BLOCK je Empfänger-Puffer | `Parameter.overflow`, `7f9df95`; Gecko `queuePolicy` (`spec/messaging.md` §7) | Ja: Puffer-Politik am Draht, **dieselben Literale** |
| Duplex-Session für STREAM: open/accept/ready, **Credit**, Lease mit Ping, Ende mit **Grund** (`declared:<code>`/`failed`) | `docs/WIRE_FORMAT.md` „A stream as the answer“; `7da9899`, `850239c`; Gecko §9.7 | Ende + Grund ja (Ausgang/Exception). Credit nein, aber die Engine muss ihn weitergeben |
| Ein Fehler überholt die Werte davor nicht | `95f55fd` | Ordnungsregel übernehmen |
| QoS 0/1/2, retain, Quittung, Requeue, `groupHeader` | `MessagingQos` in `services.ecore`; Gecko §3, §6, §8 | Nein: Bindung. Im Ausführungsmodell höchstens als Anforderung |
| Korrelation SYNCHRONOUS / HEADER_BASED / TOPIC_BASED (CloudEvents `correlationid`, `replyto`) | `docs/WIRE_CHANNELS.md` §5 (Entwurf), umgesetzt in `#101` | Nein. Unsere Korrelation ist die **Instanz** (Herkunft im Token) |
| `InteractionStyle`, `OperationChannel`, `StreamOptions` | `WIRE_CHANNELS.md` §2–4 (**Entwurf** v2, nicht gebaut) | Folgt aus Delivery; nicht doppeln |
| Reihenfolge: je Abo in Empfangsfolge; Registry-Ereignisse je Dienst geordnet, nicht dienstübergreifend | Gecko §7; `docs/EVENTING.md` „What you are guaranteed“ | Passt zu Ordnung „je Instanz“ |
| Link gibt auf → zieht Angebote zurück | `4eaa210` | Instanzen werden `removed`; Verbindungsstatus als Ereignis |

Daneben: **Fennec emf.streaming** (`eclipse-fennec/emf.streaming`, Inkubation) – Änderungsströme
von EMF-Modellen, „lanes per object“, Keyframes, Gegendruck, Transport über Gecko. **Vermutung:**
guter Kandidat für eine zweite Art Instanzquelle (Änderungen statt Abfragen). **EMFTs ESB**
(`emfts-esb-model/model/ESB.ecore`): `Route`, `Channel` (QUEUE/TOPIC), `AggregateProcessor`
(`correlationExpression`, `completionSize`, `completionTimeout`), `ErrorHandler`
(RETRY/SKIP/HALT, `deadLetterChannel`); Transporte AMQP, NATS, WS. Vorlage für Join und
Fehlerpolitik.

## 3. Vorschlag: der Draht als typisierter Kanal

Grundsatz: Das Ausführungsmodell sagt **was** (Reihenfolge, Parallelität, Puffer, Zeit,
Korrelation), nie **wie** (Transport). Leer = heutiges Verhalten, damit alte Modelle gleich laufen.

```
flow:SequenceFlow
  policy : WirePolicy [0..1] (containment)   // leer: Vorgabe des Ziels
flow:WirePolicy
  ordering    : Ordering    = NONE        // NONE | PER_KEY | GLOBAL
  concurrency : Concurrency = PARALLEL    // PARALLEL | SERIAL | LATEST | DROP_WHILE_BUSY
  maxInFlight : EInt = 0                  // 0 = ohne Grenze (nur PARALLEL)
  buffer      : EInt = 0                  // 0 = ohne Grenze
  overflow    : Overflow = FAIL           // FAIL | DISCARD_OLDEST | BLOCK (= DDSR OverflowPolicy)
  ttl         : EString                   // ISO-8601: ein Wert verfällt im Puffer
  guarantee   : Guarantee = AT_MOST_ONCE  // Anforderung an die Bindung, nicht ihr Mittel
  key         : FormalExpression [0..1]   // Korrelation; leer = Instanz (Herkunft)
```

Semantik: Vor dem Ziel steht je **Schlüssel** (Vorgabe: die Instanz) ein Postfach. `SERIAL`
= der nächste Token erst, wenn das Ziel für den vorigen fertig ist (Box: Ergebnis, Fehler oder
Zeitlimit des Aufrufs). `LATEST` = es wartet höchstens einer, ein neuer ersetzt ihn.
`DROP_WHILE_BUSY` = verwerfen, solange einer läuft (Ereignis `dropped`, nie still).
`overflow = BLOCK` gibt den Gegendruck nach vorn weiter – bis in die DDSR-Session (kein neuer
Credit, solange das Postfach voll ist). Damit ist die Engine ein **Aktor je Instanz**, wie es
Gecko für ein Abo vorgibt („parallel processing ... buffers behind it“, §7).

**Zeit-Operatoren** sind sichtbare Knoten (wie Filter und Cast), weil sie den Strom ändern:

| Operator | BPMN-Anker | Vorschlag |
|---|---|---|
| Verzögern | Timer-`IntermediateCatchEvent` | gibt es |
| Entprellen (debounce) | Timer-Catch | `restart = true`: ein neuer Token desselben Schlüssels startet den Timer neu, der alte endet |
| Drosseln (throttle) | `CatchEvent.throttle` (gibt es im Modell) | in der Engine ausführen, je Schlüssel |
| Fenster / Sammeln | – | `flow:AggregateTask` (Muster ESB: `key`, `size`, `timeout`, `mode`) |
| Attribut lesen / setzen | – | `ops:GetTask` „Holen“, `ops:SetTask` „Setzen“ (18.11.): das Token löst aus, ein typisierter Pfad (`metamodel.md`, „Holen und Setzen“); ersetzt Attribut-Ausgänge an der Box |
| Innerhalb von (Frist) | Timer-`BoundaryEvent` an der Box; `EventBasedGateway` | Frist für einen Aufruf; „B innerhalb 10 s nach A, sonst …“ |
| „nach A und B“ | `ParallelGateway` (Join) | je Schlüssel ein Token je Eingang (`mode = ALL`) oder neuester je Eingang (`LATEST`, wie heute die Parameter); `timeout` → Exception Art `timeout` |

Beispiel Steckdose (heute mehrere `off`): Abfrage → `an?` → **Timer 5 s, „erster bleibt“** →
`off`. Je Instanz wartet nur ein Token; neue „an“-Meldungen werden verworfen; genau ein `off`.
(Korrektur 18.11.: mit `restart` gäbe es **kein** `off` – die Abfrage alle 2 s startet den 5-s-Timer
immer neu, solange die Steckdose an ist. Entprellen passt zu einem Änderungsstrom, nicht zu einer
Abfrage, die kürzer ist als die Wartezeit.)

**Abhängigkeiten zwischen Flows:** BPMN `Signal`/`Message` mit `IntermediateThrowEvent` und
`StartEvent`/Catch (Klassen gibt es in `flow.ecore`). Der Korrelationsschlüssel einer Message ist
die Instanz-ID. Ob das Signal im selben Prozess bleibt oder über einen Broker geht, entscheidet
die Bindung (§4), nicht das Modell.

**Konflikte:** Schreiben zwei Flows auf dieselbe Operation einer Instanz, braucht es eine Regel
(siehe §5, „Vorrang“).

## 4. Modelle trennen, erweitern, sprachneutral spezifizieren

Drei Ressourcen je Flow (Vorgabe 1 von Markus):

```
auto-off.xmi       Ausführung   flow/ddsr/red-Elemente, ohne x/y                 → wird deployt
auto-off.flowdi    Anzeige      FlowDiagram · Shape(element, bounds) · Edge(element, waypoints, label)
auto-off.flowbind  Bindung      Broker, Verbindungen der Instanzquellen, Transport je Signal/Message,
                                Ziel-Engine, Geheimnisse nur als Verweis
```

- `.flowdi` nach BPMN-DI (`BPMNShape`/`BPMNEdge`); `FlowNode.x/y` (`flow.ecore`) wandern dorthin,
  der Leser nimmt alte Dateien noch an (Migration beim Öffnen).
- `ddsr:Broker` ist heute ein `RootElement` im Flow (`ddsr.ecore`) – gehört in `.flowbind`.
  Die Instanzquelle nennt dann nur die Klasse und einen Bindungsnamen.
- Bindung je Kanal: `LOCAL` | `DDSR_MESSAGING` (MessagingFlavor) | `GECKO` (MQTT/AMQP: Kanal,
  QoS, retain) | `ESB` (NATS/AMQP). Ein Prüfer vergleicht `guarantee` mit dem, was der Transport
  kann (wie die Kreuzprüfung in `WIRE_CHANNELS.md` §7).

**Erweiterungen** sind eigene EPackages (wie heute `ddsr.ecore`, `red.ecore`): Klassen erben von
`flow:Task`, `flow:CatchEvent` oder `flow:InstanceSource`. Zu jeder Klasse gehört ein Handler,
registriert unter `nsURI#Name`. Eine Klasse ohne Handler ist ein Prüffehler (heute: „not executed
by the engine yet“).

**Engine-SPI** (sprachneutral, als Ecore + Text; TS als TSM-Bündel, Java als OSGi-DS-Dienste):

| Schnittstelle | Heute | Ergänzung |
|---|---|---|
| `ElementHandler` (compile, arrive, ports) | `switch` in `arrive` `[engine.ts]` | Registry je EClass |
| `InstanceSourceConnector` (watch, target, once, stream, send) | `Connector` in `types.ts` | Strom: `end(reason)`, `request(n)` (Credit) |
| `Transport` (publish, subscribe, request, openSession) | – | wie Gecko-API, damit Java sie direkt nutzt |
| `Codec` | `codecs.ts` | |
| `ValidationRule` je EClass | `validate.ts` | |
| `Clock` | `setTimeout` in `calls.ts` | nötig für virtuelle Zeit |
| Ereignismodell (`EngineEvent`) | `types.ts` | als `trace.ecore`: Grundlage der Konformität |

**Konformitätssuite:** je Fall `model.xmi`, ein Skript der Instanzquelle (Instanzen,
Antworten, Zeiten) und `expected.trace` (Ereignisfolge in virtueller Zeit). Vergleich je Schlüssel
geordnet, wo `ordering = PER_KEY`, sonst als Menge. TS- und Java-Engine laufen dieselben Fälle.
TSM: SPEC §1.4 nennt Laden auf dem Server als Nicht-Ziel, §9.4 sagt aber, der Loader läuft in Node
(Module über `container`/`entryResolver` oder `file:`), nur die Laufzeit für geteilte
Bibliotheken bleibt im Browser (`~/dev2/EMFTs/tsm/SPEC.md`). DDSR hat schon `ddsr-tsm`
(`ddsr-ts-client/packages/ddsr-tsm`). **Vermutung:** für Engine-Bündel im Server reicht das, die
geteilten Bibliotheken müssen wir prüfen.

## 5. Regeln

Heute: `flow:Rule` (Event-Unterprozess; `mode` REACTIVE/DECISION, `priority`, `enabled`,
`author`) und `BusinessRuleTask → Rule` stehen in `flow.ecore`, die Engine führt beides nicht aus.
Die Regelsprache ist Marks Idee (`emf.matter/docs/rule-language.md`, `rules-in-flow.md`).

| Möglichkeit | Stärke | Schwäche |
|---|---|---|
| A. Regel = Flow (Auslöser → Bedingung → Zeit → Aufruf an der Box) | eine Engine, sichtbar, Live-Ansicht gilt | kein Vorrang, keine Konfliktlösung |
| B. Klassische Regel-Engine (Agenda, Salience, Refraktion, Rete) | viele Regeln über gemeinsame Fakten | zweite Engine, schwer darzustellen, zweite Semantik |
| C. DECISION wie DMN (reine Funktion, Tabelle, Trefferpolitik UNIQUE/FIRST/PRIORITY/COLLECT) | testbar, ohne Nebenwirkung | nur Entscheidungen, keine Reaktion |

**Empfehlung:** A + C, dazu eine kleine Schicht aus B statt einer ganzen Regel-Engine:
1. Reaktive Regeln **sind** Flows. `flow:Rule` wird Autorenform (Text der Regelsprache ↔ Flow-
   Fragment), keine eigene Laufzeit. `throttle`, `after`, `for` werden die Zeit-Operatoren aus §3.
2. Entscheidungen als Knoten `DecisionTask` (Tabelle oder OCL, Trefferpolitik) – das ist
   `BusinessRuleTask` mit `mode = DECISION`.
3. **Vorrang** dort, wo Regeln kollidieren: am Eingang einer Box (Instanz + Operation). Kommen
   Tokens aus mehreren Prozessen/Deployments, entscheidet `priority` des Prozesses und eine
   Politik (`HIGHEST_WINS` in einem Zeitfenster, `LAST_WINS`). Das ist der Kern einer Agenda,
   ohne Rete.

## 6. Offene Fragen an Markus

1. Vorgabe für Aufrufe in eine Box: `PARALLEL` (wie heute) oder `SERIAL` je Instanz?
2. Zeit-Operatoren als eigene Knoten (Vorschlag) oder als Attribute am Draht?
3. Join: Barriere „je Eingang ein Token“ oder „neuester je Eingang“ als Vorgabe?
4. Signale zwischen Flows: zuerst nur `LOCAL` + `DDSR_MESSAGING`?
5. `ddsr:Broker` aus dem Ausführungsmodell in `.flowbind` – einverstanden (Migration alter XMI)?
6. Form der SPI-Spezifikation (Ecore + Text, oder IDL wie AsyncAPI/TypeSpec)? Wer baut die
   Java-Engine (Fennec/Mark)?
7. Regeln: A + C + Vorrang – einverstanden, und mit Mark (`rules.ecore`) abstimmen?
8. BROADCAST als eigene Port-Art (kein Gegendruck, Overflow aus dem Vertrag) – ja?

**Schritte** (je klein, je mit Tests):
1. Strom-Ende sichtbar (Ereignis `stream-ended` mit Grund); `messaging.ts` holt den nächsten Wert
   erst, wenn die Engine ihn angenommen hat (Gegendruck bis zur Session).
2. `Clock`-SPI und `trace`-Format; fünf Konformitätsfälle aus vorhandenen Tests.
3. `WirePolicy` mit `concurrency` + `key`; Postfach je (Ziel, Schlüssel) in der Engine.
4. Timer mit `restart` und `CatchEvent.throttle` in der Engine; Beispiel `matter-plug-auto-off`
   gibt genau ein `off` (Test).
5. `ParallelGateway`-Join mit Schlüssel und `timeout`; Timer-Boundary an der Box; `EventBasedGateway`.
6. `.flowdi` abtrennen (x/y raus, Migration beim Öffnen).
7. `.flowbind` mit Broker und Signal über `LOCAL`/`DDSR_MESSAGING`.
8. SPI-Text + Handler-Registry; `ddsr` und `red` als TSM-Bündel.
9. `DecisionTask` und Vorrang am Box-Eingang.

## 7. Entscheidungen Markus (2026-11-18)

1. **Aufrufe in eine Box: seriell je Instanz als Vorgabe**, auf parallel umstellbar (an der Box bzw. am Eingang).
2. **Zeit-Operatoren sind eigene Knoten**, keine Attribute am Draht.
3. **Join: je Eingang ein Token** (Barriere) als Vorgabe.
4. **Signale zwischen Flows: LOCAL.** Messaging ist optional – erst, wenn mehrere Flow-Engines über DDSR
   zusammengeschaltet werden.
5. **Broker raus aus dem Ausführungsmodell** und als **eigenes Bundle** der Flow-Engine (DDSR-Bundle: Broker,
   Instanzquelle, Aufrufe).
6. **SPI-Spezifikation EMF-konform** (Ecore), damit sie im Fennec-Stack mit abgebildet werden kann.
7. **Regeln = unsere Flow-Engine.** Das Flow-Modell ist das Regelmodell, das an Mark geht; keine eigene
   Regelsprache abzustimmen. Sprachen für Bedingungen: **OCL** (da), **JavaScript** (da), vorsehen:
   **QVT**, **Python**.
8. **BROADCAST als eigene Port-Art** (geteilter Strom, kein Gegendruck): ja.

## 8. Stand der Umsetzung (2026-11-18)

Schritte 1–5 umgesetzt (Details, Semantik und Spurformat: `engine-results.md`, Abschnitt „Drähte“;
Metamodell: `metamodel.md`, Abschnitt „Drähte“).

| Schritt | Stand |
|---|---|
| 1. Strom-Ende, Gegendruck | `stream-ended` mit Grund; gescheitertes Ende → Exception-Ausgang. `subscribe` holt den nächsten Wert erst nach der Annahme; die Session gibt Credit nur für genommene Werte. Fenster je Strom: `streamWindow` (16). Eigener Credit-Wert: der TS-Client erlaubt ihn nicht |
| 2. `Clock`, Spur | `Clock` real/virtuell; `runScenario` (Modell + Skript + erwartete Spur); Fälle in `conformance.test.ts`, `semantics.test.ts`. `trace.ecore` offen |
| 3. Parallelität | statt `WirePolicy` am Draht: `concurrency` an Box und Eingang (Entscheidung 1), Vorgabe SERIAL; Postfach je (Eingang, Instanz); `dropped` nie still. `key`, `buffer`, `overflow`, `ordering` offen |
| 4. Zeit | `timerMode` DELAY/RESTART/KEEP_FIRST, `throttle` je Instanz; Palette „Entprellen“, „Drosseln“. Beispiel Steckdose: KEEP_FIRST, genau ein `off` (Test) |
| 5. Join, Frist | `ParallelGateway` Fork und Join (Barriere je Instanz, `timeout`; `joinMode = LATEST`: neuester je Eingang); Timer-Boundary an der Box = Frist eines Aufrufs (Editor: „⏱ Frist hinzufügen“); `EventBasedGateway` (erstes Ereignis gewinnt); `AggregateTask` „Sammeln“ |
| BROADCAST | eigene Lieferart in Engine und `ddsr.ts`, ohne Gegendruck; Editor-Port `⇉` |

Erledigt (18.11., Nachtrag): Timer-Boundary im Editor, Join „neuester je Eingang“, `AggregateTask`,
`EventBasedGateway` (Einzelheiten `engine-results.md`, Abschnitt „Drähte“). Offen: Nachrichten-Ereignisse
nach der Ereignis-Weiche.

- **Schritt 6 erledigt (2026-11-18):** `.flowdi` abgetrennt. `flowdi.ecore` (`FlowDiagram`, `Shape`,
  `Edge`, `Point`, nach BPMN DI), `FlowNode.x/y` aus `flow.ecore` entfernt. Je Flow zwei Dateien:
  `data/flows/<name>.xmi` (Ausführung, wird deployt, ohne Layout) und `<name>.flowdi` (Anzeige,
  Verweise `href="<name>.xmi#<id>"`). Alte Dateien mit x/y öffnen ohne Fehler; Server und Editor
  übernehmen die Positionen ins Anzeigemodell (Migration beim Start bzw. beim Öffnen).
  `GET/PUT /api/flows/:name/diagram` neu, `GET/PUT /api/flows/:name` unverändert.
  `docs/examples/*.xmi` bleiben im alten Format (Eingabe der Migrationstests). Einzelheiten:
  `metamodel.md`, Abschnitt „Anzeigemodell `.flowdi`“. Die Dateiendung des Ausführungsmodells bleibt
  `.xmi` (Entscheidung Markus 2026-11-18).
- **Schritt 7 erledigt (2026-11-18), Teil Broker:** `.flowbind` abgetrennt. `flowbind.ecore`
  (`FlowBinding`, `Binding` als Erweiterungspunkt, `ElementBinding`, `SignalBinding` mit `LOCAL`) und
  `ddsrbind.ecore` (`Broker`, Bündel DDSR). `ddsr:Broker` und das Attribut `broker` der DDSR-Elemente
  sind aus dem Ausführungsmodell entfernt; die Bindung verweist per `href` auf das Element (wie
  `.flowdi`). Je Flow drei Dateien: `<name>.xmi`, `.flowdi`, `.flowbind`; `GET/PUT
  /api/flows/:name/binding`. Deploy: `Engine.deploy(defs, name, bindings)` mit Resolver; die Engine
  liest den Broker nur in `brokerOf`. Alte Dateien: Migration beim Start, GET, PUT und Öffnen im
  Editor. Editor: Broker im Inspektor der Instanzquelle wählen und bearbeiten. Offen: Signale
  zwischen Flows ausführen (`SignalBinding`), Transport am `DdsrProvider` (`mqttUrl`, `channel`).
  Einzelheiten: `metamodel.md`, Abschnitt „Bindungsmodell `.flowbind`“.
- **Schritt 8 erledigt (2026-11-18): SPI, Registries, Bündel.** SPI als Ecore
  (`packages/engine-spi/model/engine.ecore`, nsURI `http://eclipse.org/fennec/flow/engine/1.0`):
  `ElementHandler`, `ElementRuntime`, `InstanceSourceConnector`/`Connector` (Strom mit `end(reason)`,
  `request(n)`, `cancel`), `Codec`, `ExpressionLanguage`, `ValidationRule`, `Clock`, `SignalTransport`,
  Kontexte, und das Spurmodell (`Trace`, `EngineEvent` mit je einer Klasse pro Ereignistyp – das
  offene `trace.ecore` ist damit erledigt). TS-Code generiert; Text für eine Java-Engine:
  `engine-spi.md`. Engine: der `switch` über Elementarten ist ersetzt durch eine Handler-Registry je
  EClass (`nsURI#Name`); Ausdruckssprachen je URI (OCL, JavaScript eingebaut; QVT und Python als
  Erweiterungspunkt), Codecs je Format (JSON, XMI); fehlender Handler, Connector oder fehlende
  Sprache = Prüffehler (deutsch). DDSR und Node-RED sind eigene Bündel (`packages/engine-ddsr`,
  `packages/engine-red`); der Server lädt sie mit **TSM** in Node (`ModuleLoader`, Module per
  `file:`-URL), Rückfall ohne TSM mit denselben Dienst-IDs (`FLOW_BUNDLES=plain`). `brokerOf` liegt im
  Bündel DDSR (einzige Stelle des Brokers).
- **Signale zwischen Flows (LOCAL, Entscheidung 4):** `IntermediateThrowEvent`/`EndEvent` werfen ein
  `flow:Signal` (über den Namen) mit dem Wert des Tokens; `StartEvent` startet je Signal ein Token,
  `IntermediateCatchEvent` lässt wartende Token weiterlaufen. Korrelation je Instanz (Box-Eingang ruft
  nur die Instanz des Werfers; ein wartendes Token nimmt nur ein Signal seiner Instanz). Über Deploys
  einer Engine; zwischen Engines (DDSR-Messaging) nur die Schnittstelle `SignalTransport`. Editor:
  Palette „Signal senden“, „Signal empfangen“, „Auf Signal warten“, Name im Inspektor. Tests in
  virtueller Zeit mit zwei Deploys. Offen: `flowbind:SignalBinding` auswerten, Transport DDSR.

## 9. Nachrichten-Ereignisse (Vorschlag, 2026-11-18)

**Befund DDSR** (`emf.services`, Branch `snapshot`: `ddsr.ecore`, `docs/EVENTING.md`, `CODE_GENERATION.md`):

- Broker-Ereignisse (`ServiceEvent`: REGISTERED, MODIFIED, UNREGISTERING, RETIRED, UPGRADE_AVAILABLE; SSE
  `/events` oder MQTT/AMQP `ddsr/events`, CloudEvent) sind nur der **Lebenszyklus** von Diensten. Wir nutzen sie
  für `instance-added/changed/removed`. Sie tragen keinen Fachzustand und sind keine Nachrichtenquelle.
- Ein **fachliches Ereignis** einer Instanz ist eine Operation des Vertrags, deren Rückgabe mehrere Werte über
  die Zeit liefert: `returnValue.delivery = BROADCAST` (ohne Argumente, abonniert statt gerufen, ein Strom für
  alle Empfänger, kein Rückstau, `OverflowPolicy` FAIL|DISCARD_OLDEST|BLOCK; Java `@Broadcast Flow.Publisher<T>`,
  TS `AsyncIterable<T>`) oder `STREAM` (je Aufrufer eine Sitzung mit Rückstau). Ausgelöst wird es von der
  **Implementierung des Anbieters**: sie legt einen Wert in den Publisher, wenn etwas geschieht (z. B. ein
  Attribut-Report eines Matter-Geräts). Niemand ruft es auf.
- Die Matter-Verträge auf dem Pi haben heute keine BROADCAST/STREAM-Operation (nur `getState`), daher Polling.
  **Stand 18.11. abends:** der Matter-Anbieter bietet `stateChanges(): BROADCAST` über REST/SSE; die Engine
  liest es (Abschnitt „BROADCAST und STREAM über REST/SSE“ unten).

**Modell (Vorschlag):**

- `.xmi`, unabhängig von der Quelle: `Message` (Name, Typ: Klasse aus Katalog/Ecore oder Text/JSON);
  `MessageEventDefinition` (verweist auf `Message`) an `IntermediateCatchEvent` (auch hinter der Ereignis-Weiche),
  `StartEvent`, `BoundaryEvent`; **Korrelation**: Standard „dieselbe Instanz wie das Token“, sonst ein Ausdruck
  (OCL/JS) über Nachricht und Token; **frühe Nachricht** (kein Token wartet): einstellbar, Standard **verwerfen**
  wie BPMN (Entscheidung Markus), weitere Arten: puffern (Anzahl/Zeit), bei Zustand den aktuellen Wert nehmen.
- `.flowbind`, je Quelle: DDSR = Vertrag + BROADCAST/STREAM-Operation + Selektor der Instanzen; MQTT = Topic
  (mit Platzhaltern), QoS, Format; Node-RED = Knoten, dessen `msg` die Nachricht ist.
- Engine-SPI: Registry „message sources“ wie die Signal-Transports; jede Quelle ein Bundle (`ddsr`, `red`,
  später `mqtt`). Untypisierte Quellen (MQTT, Node-RED) brauchen einen Cast (Bundle `codecs`).

**Offen an Markus:** (a) Broadcast-Operationen für Zustandsänderungen im Matter-Anbieter (mit Marc);
(b) bis dahin ein Knoten „Änderung erkennen“ hinter dem Poll; (c) MODIFIED des Brokers nicht als Nachricht.

### Beispiel Bewegungsmelder (2026-11-18)

Ein Ereignis einer Instanz als BROADCAST-Operation, Ende zu Ende auf dem lokalen Stack, nur mit
vorhandenen Modell-Elementen (Box, Skript, Weiche, Warten mit `timerMode`).

- **Gerät:** virtueller Bewegungsmelder, Vertrag `flow.test.MotionSensor` 1.0.0
  (`packages/messaging/fixtures/virtual-motion.xmi`): `getState(): MotionState` (VALUE; `occupied`, `room`,
  `lastMotion`) und `movements(): Movement` (BROADCAST, `overflow = DISCARD_OLDEST`; `room`, `at`).
  Implementierung `vmotion:<name>` mit der Eigenschaft `room` (Selektor: `properties.room = 'flur'`).
  Code: `startVirtualMotionSensor({ name, room, brokerUrl, mqttUrl })` in
  `packages/messaging/src/testing/virtual-motion.ts`, `trigger()` = eine Bewegung.
- **Flow:** `docs/examples/bewegungsmelder-licht.xmi` (+ `.flowdi`, `.flowbind`, Broker lokal). Box
  „Bewegungsmelder“ hat nur den Ausgang `movements ⇉ Movement`, keinen Aufruf links: die Box abonniert
  `movements` bei der Aktivierung (`observe()`), jeder Wert ist ein Token. → Skript „an“ (`true`) →
  `setOn` der Box „Licht“ (`vplug:flur-licht`) → Ergebnis → Weiche „an?“ (`self = true`) → Warten 30 s
  mit `timerMode = RESTART` (Schlüssel: die Steckdose; jede neue Bewegung schaltet erneut an und startet
  die Wartezeit neu, das wartende Token endet als `replaced`) → Skript „aus“ (`false`) → `setOn` derselben
  Steckdose. Das Ergebnis `false` endet an der Weiche.
- **Test:** `packages/engine-ddsr/test/motion.test.ts` (lokaler Stack, sonst übersprungen; 1 s statt 30 s,
  Lauf-Tag, `HoldableClock`): Bewegung → an; zweite Bewegung in der Wartezeit → neu gestartet, genau ein
  `off`; Bewegung in einem anderen Raum → nichts.

**Von Hand ausprobieren:**

```sh
docker compose -f dev/docker-compose.yml up -d                 # Broker :18887, Mosquitto :18830
pnpm -r build
node packages/messaging/scripts/virtual-plug.mjs flur-licht    # vplug:flur-licht (eigenes Terminal)
node packages/messaging/scripts/virtual-motion.mjs flur --room flur      # vmotion:flur, HTTP :18990
node packages/messaging/scripts/virtual-motion.mjs kueche --room kueche --port 18991   # anderer Raum
cp docs/examples/bewegungsmelder-licht.* <data>/flows/          # Datenverzeichnis des Servers
curl -X POST http://127.0.0.1:1890/api/flows/bewegungsmelder-licht/deploy   # oder „Deploy“ im Editor
curl -X POST http://127.0.0.1:18990/motion    # Bewegung im Flur (oder Enter im Terminal des Melders)
```

Das Licht geht an (`virtual-plug.mjs` schreibt `on=true`) und 30 s nach der letzten Bewegung aus.
`curl -X POST http://127.0.0.1:18991/motion` (Küche) ändert nichts. `GET /state` am Melder zeigt `getState`.

**Befunde (Lücken):**

- Werte mit eigenem Typ: der DDSR-TS-Transport trägt eine Struktur nur als EObject eines Pakets, das der
  Empfänger kennt (`EObjectProperty`); ein JS-Objekt käme als `"[object Object]"` an. `Movement` und
  `MotionState` sind darum nur Typnamen im Vertrag (`type`, kein `eType`), die Werte reisen als JSON-Text.
  Für echte Typen fehlt: ein Ecore-Paket der Typen im Katalog (`eType`) und dessen Registrierung im
  Empfänger (Engine/Server), oder ein Cast (Bundle `codecs`) hinter dem Ausgang.
- Das Beispiel nutzt das Ereignis direkt am Box-Ausgang (Start eines Tokens je Wert). Für das Ereignis
  **hinter einer Ereignis-Weiche** (ein wartendes Token nimmt die nächste Bewegung, sonst Frist) fehlen im
  Modell `Message` und `MessageEventDefinition` (Vorschlag oben), die Korrelation „dieselbe Instanz wie das
  Token“ über zwei Boxen (Melder ≠ Steckdose: ein Ausdruck oder ein Raum-Schlüssel) und die Regel für
  frühe Nachrichten. Heute hat `IntermediateCatchEvent` nur Timer und Signal.
- Der Schlüssel von `timerMode` ist die Instanz des Tokens (`msg.instanceId`). Hier ist es die Steckdose
  (nach dem Aufruf); ein eigener Schlüssel (z. B. der Raum) ist nicht einstellbar (`key` offen, §8).

### BROADCAST und STREAM über REST/SSE (2026-11-18)

Der Matter-Anbieter auf dem Pi bietet je Cluster `stateChanges(): BROADCAST <Cluster>`
(`overflow = DISCARD_OLDEST`) nur über REST an (`RestOperationFlavor`, GET, `produces application/xml`,
z. B. `http://192.168.60.106:8094/nodes/2/1/OnOff/stateChanges`). Bis jetzt abonnierte
`Messaging.subscribe` nur über einen `MessagingFlavor` (Fehler „no messaging flavor“).

**Jetzt** (`packages/messaging`: `rest-stream.ts`, `plain-values.ts`, `payload-models.ts`):

- `Messaging.subscribe` nimmt den `MessagingFlavor`, wenn es ihn gibt, sonst den `RestFlavor` der
  Operation. Über REST: `Accept: text/event-stream`, URL wie bei einem Aufruf (`callBase` des Brokers wird
  beachtet). `DdsrConnector.stream` (engine-ddsr) braucht keine Änderung: er ruft `subscribe`.
- Wire (WIRE_FORMAT.md „A stream over REST“, Leser portiert aus `rest-streams.ts` von `@ddsr/flavor-rest`,
  das nicht vendort ist): Ereignis `value` = CloudEvent (strukturiert, JSON), `data` = XMI eines
  `ServiceInvocationResult`; `error` = letztes Ereignis mit `Diagnostic` (erklärter Fehler über `code` →
  Meldung endet auf `declared:<code>`, sonst `failed`); `end` = Ende. Kommentarzeilen (`: keepalive`, alle
  10 s) halten die Verbindung. Ende des Bodys ohne `end` = abgebrochen.
- **STREAM:** das nächste Ereignis wird erst gelesen, wenn der Wert davor angenommen ist (TCP ist der
  Gegendruck). Abbruch = Fehler (kein neuer Aufruf: das wäre ein neuer Strom).
- **BROADCAST:** die Verbindung wird immer gelesen, die Quelle wird nie gehalten. Werte, die der Empfänger
  nicht rechtzeitig nimmt, warten in einem eigenen Puffer (64) nach `overflow`: `DISCARD_OLDEST` (Vorgabe)
  verwirft den ältesten, `FAIL` beendet den Strom mit Fehler, `BLOCK` hört auf zu lesen. Abbruch, HTTP 5xx,
  Netzfehler oder 35 s ohne ein Byte (3,5 Keepalives) → neu verbinden, Wartezeit 1 s, verdoppelt bis 30 s,
  nach 100 Fehlversuchen in Folge aufgeben (TRANSPORTS.md, Regel der Verbindungen). Der Anbieter sendet beim
  Verbinden den aktuellen Zustand. HTTP 4xx oder ein anderer Content-Type → Fehler ohne neuen Versuch.
  Einstellbar: `MessagingOptions.restStream` (`bufferSize`, `idleMs`, `reconnect`).
- **Abbruch** (`AbortSignal` des Kerns / `close()`): schließt die HTTP-Verbindung sofort, auch während auf
  einen Wert gewartet wird. Danach kein `end` und kein `error` mehr an die Senke.
- **Wert am Token:** einfaches JSON mit den Feldnamen des Modells, z. B.
  `{"clusterRevision":6,"onOff":true,"globalSceneControl":true,"onTime":0,"offWaitTime":0,"online":true}`,
  `{"clusterRevision":5,"occupancySensorType":"PIR","occupancy":{"occupied":false},…,"online":true}`.
  Enums als Literal, enthaltene Objekte verschachtelt, Listen als Arrays, Verweise auf nicht enthaltene
  Objekte weggelassen.
- **`online`:** die CloudEvent-Erweiterung `online` (Erreichbarkeit des Knotens) wird als Feld `online`
  (boolean) in den Wert gelegt, wenn der Wert ein Objekt ist – dieselbe Form wie `getState` über REST.
  `Messaging.decodeEvent` gibt sie zusätzlich getrennt zurück.

**Nutzlastmodell** (die Werte sind Objekte des Matter-Cluster-Modells, Wurzel
`https://iwoms.org/emf/matter/1.6.1/clusters`, Unterpakete `…/cluster/<x>`): Quellen in dieser Reihenfolge

1. schon registriert (`EPackageRegistry.INSTANCE`);
2. lokale Ecore-Dateien: `MessagingOptions.modelPaths` / `FlowClientOptions.modelPaths`, sonst die
   Umgebungsvariable **`DDSR_FLOW_MODELS`** (Dateien oder Verzeichnisse mit `*.ecore`, getrennt mit `:`).
   Abhängige Pakete werden in der richtigen Reihenfolge geladen, Unterpakete mit registriert. Für Matter:
   `DDSR_FLOW_MODELS=<matter-model>/model/clusters.ecore:<matter-model>/model/types.ecore`
   (`clusters.ecore` hat eine CSA-Lizenz: nicht ins Repo);
3. der Broker: `GET <broker>/models?nsURI=…` (DDSR #256, der Weg der Spezifikation; ein Fehlschlag wird
   1 min gemerkt). Der Pi-Broker hat das Modell heute nicht (404), der Model Atlas (`dimcity`) auch nicht.

Ohne Modell liest `xmiToPlain` das XMI ohne Modell: Attribute und enthaltene Elemente nach Namen,
`true`/`false` als boolean, Dezimalzahlen als Zahl. Ohne Modell fehlen Attribute, die der Anbieter beim
Standardwert weglässt (EMF lässt Standardwerte weg; der Matter-Anbieter schreibt heute alle). Mit Modell
sind alle Attribute da, auch die Standardwerte (z. B. `holdTime: 0`, `startUpOnOff: "Off"`).

**Werteform (eine Form auf allen Wegen, Entscheidung Markus 2026-11-18):** Ein Enum-Attribut hat am Token
immer das **Literal** (`occupancySensorType: "PIR"`), egal ob der Wert aus einem Aufruf (VALUE/PROMISE über
REST oder Messaging), aus einem Strom (BROADCAST/STREAM über SSE oder Messaging) oder aus dem Abfragen
(`FlowClient.observe` ohne Strom) kommt. Ursache des Unterschieds ist der Anbieter: der Matter-Anbieter
schreibt im JSON (Antwort von `getState`, auch `stateChanges?format=json`) die Zahl des Enums
(`occupancySensorType: 0`), im XMI das Literal. Die Umwandlung ist an einer Stelle: `withLiterals` in
`plain-values.ts` geht das JSON entlang des Rückgabetyps der Operation durch (Typ aus dem Katalog,
`returnValue.eType`, Paket über die Nutzlastmodelle oben): Zahl oder Literal-Objekt → Literal, enthaltene
Objekte und Listen rekursiv, Schlüssel, die der Typ nicht kennt, bleiben. Ein Modell-Objekt (XMI, MQTT)
wird mit `toPlain` umgewandelt. Aufrufer: `FlowClient.invoke` (also auch `DdsrConnector.once` und
`/api/invoke`), `FlowClient.observe` (Abfragen) und `Messaging.subscribe` (Werte über Messaging).
**Ohne Modell** bleibt der Wert, wie er kam (`getState`: die Zahl). `online` ist Transport-Information
(Erreichbarkeit des Knotens): im Strom aus der CloudEvent-Erweiterung, bei `getState` schreibt der
Matter-Anbieter es selbst ins JSON; beide Wege haben es also, ddsr-flow fügt es nur im Strom hinzu.
Weiter verschieden (Sache des Anbieters, nicht umgewandelt): `featureMap` ist im JSON ein Objekt aus
Booleans, im Modell `Map32` (Zahl) und im XMI nicht gesetzt (mit Modell `0`); mit Modell hat der Strom
zusätzlich die Standardwerte nicht gesetzter Attribute (`holdTime: 0`), `getState` nur, was der Anbieter
schreibt. Test: `packages/messaging/test/value-shape.test.ts`.

**Tests:** `packages/messaging/test/rest-stream.test.ts` (falscher Anbieter
`@ddsr-flow/messaging/testing` `startFakeSse`, echte Frames des Pi in `packages/messaging/fixtures/sse/`,
Katalog des Pi vom 18.11.), `payload-models.test.ts` (kleines eigenes Testmodell unter den Matter-nsURIs,
nicht das Matter-Modell), `packages/engine-ddsr/test/rest-stream.test.ts` (Connector → Senke).
Live, nur lesend, standardmäßig übersprungen: `DDSR_PI_LIVE=1 npx vitest run packages/engine-ddsr/test/pi-live.test.ts`
(`stateChanges` von `matter:1/2`, `matter:6/2`, `matter:2/1`, 20 s; `DDSR_PI_LIVE_SECONDS`, `DDSR_PI_BROKER`).

**Offen:** `FlowClient.observe` (Node-RED-Knoten) schiebt weiter nur über Messaging und fragt sonst ab
(die Werteform ist jetzt dieselbe, s. o.). Das Abfragen (`Broker.state`) liest jede GET-Operation ohne
Parameter, auch den SSE-Pfad von `stateChanges`.

## 10. Fälle: Join, Fehler und Antwort nach Fork/Join (2026-12-05)

Anlass: `shop-bestellung-anlegen` liest Kunde, Lieferant und Besteller parallel (Fork) und führt sie
an einem Join zusammen (`shop-service.md` §7). Drei Probleme hatte die Engine dabei:

1. Der Join (BARRIER) hatte als Schlüssel nur die Instanz (`msg.instanceId`, bei REST leer). Zwei
   gleichzeitige Anfragen teilten sich also eine Barriere; war ein Zweig einer Anfrage langsamer,
   paarte der Join Tokens verschiedener Anfragen.
2. Endete ein Zweig mit einer Fehler-Antwort (z. B. `Kunde.READ` → 404), warteten die Tokens der
   anderen Zweige derselben Anfrage für immer am Join (die Barriere blieb im Speicher).
3. Der Hub der REST-Routen hing die Anfrage an die Token-ID des Start-Tokens. Nach dem Fork behält
   eine Kopie diese ID; endete sie am Join (Grund `joined`), antwortete der Hub zu früh mit 500.

**Lösung: ein Fall (Case) je Anfrage.** `Case` (`packages/engine/src/host.ts`) ist ein Objekt, das ein
Token von außen beim Start bekommt (`CoreHost.outside(payload, { case })`); alle Kopien des Tokens
(Fork, Ausgänge von Boxen, Fehlerausgänge) behalten es. Die REST-Route startet je Anfrage einen Fall
(Id = Token-ID der Anfrage). Die Engine zählt die laufenden Tokens des Falls.

- **Join:** eine Barriere nimmt nur Tokens derselben Instanz **und** desselben Falls
  (Schlüssel `instanceId` + Fall). Tokens zweier Anfragen treffen sich nie. Die Liste des Joins hat
  die Reihenfolge der eingehenden Drähte (Reihenfolge der `SequenceFlow`s im Prozess, d. h. im XMI);
  der Editor zeigt sie als Typ `[A, B, …]` am Ausgang des Joins. Mit **benannten Eingängen** gibt der
  Join statt der Liste ein Objekt (siehe unten, §10.1). `joinMode = LATEST` bleibt ohne Fall
  (neuester Wert je Instanz, wie bisher).
- **Fehler in einem Zweig:** warten **alle** laufenden Tokens eines Falls an Joins, kann kein Join
  mehr voll werden (die anderen Tokens des Falls sind beendet, z. B. an der Antwort 404). Dann enden
  die wartenden Tokens (Grund `aborted`, Text „join …: the other tokens of the case ended; the join
  cannot complete“), und ihre Barrieren gehen weg. Das gilt für jeden Fall, nicht nur für REST. Ein
  Zweig, der nach der Antwort weiterarbeitet (Hintergrund), stört nicht: er läuft, also wartet nicht
  alles. Der `timeout` am Join bleibt als Frist für Joins ohne Fall.
- **Antwort nach Fork/Join:** der Griff der Anfrage (`msg.restReply`) steht in der Nachricht; jede
  Kopie des Tokens hat ihn, der Join gibt die Nachricht des letzten Tokens weiter. Die erste Antwort
  gewinnt. Endet der **letzte** Token des Falls ohne Antwort, ruft die Engine `Case.onEnd`; der Hub
  antwortet dann 500 („the flow failed“, wenn ein Token des Falls mit unbehandeltem Fehler endete,
  sonst „the flow ended without an answer“). Das Ereignis `token-ended` nutzt der Hub nicht mehr.
- **Zustand:** `engine.status()` (auch `GET /api/engine`) nennt je Deployment `joins`: die Tokens, die
  an einem Join (BARRIER) warten (nur wenn es welche gibt).
- Grenze: ein Token, das eine Box mit neuer ID verlässt, ohne dass das alte Token endet, hält den Fall
  offen (dann greift nur die Frist der Anfrage, 504). DB-Box, Holen, Setzen, Neu, Skript und Weichen
  geben die ID weiter; Instanz-Boxen mit Fall sind nicht getestet.

Tests: `packages/engine-rest/test/rest.test.ts` („REST with fork and join“: sechs gleichzeitige
Anfragen mit langsamem und schnellem Zweig, je die eigene Antwort; 404 in einem Zweig, danach keine
Barriere; Fehler und Ende ohne Antwort in einem Zweig → 500, nicht 504),
`packages/server/test/shop-service.test.ts` (sieben gleichzeitige POSTs: fünf Bestellungen mit
verschiedenen Kunden, Lieferanten und Bestellern, eine 404, eine 422; jede Antwort und jede Zeile der
Datenbank passt zu ihrer Anfrage; danach `joins` = 0).

### 10.1 Benannte Eingänge des Joins (2026-12-05)

Anlass: „Neu: Bestellung“ las die Werte des Joins mit Positionen (`payload[0]`, `payload[3].positionen`),
„Holen anfrage“ mit dem Pfad `1`. Product Owner: Namen statt Positionen.

- **Modell:** der Name eines eingehenden Drahts (`SequenceFlow.name`, aus `FlowElement`; BPMN hat das
  Attribut schon) ist der Schlüssel seines Werts. Keine Änderung an `flow.ecore`, an der Persistenz
  (XMI-Attribut `name`) oder an den Typen; alte Modelle laden unverändert. Bisher hatte kein Draht in
  einen Join einen Namen (geprüft: alle Beispiele und Testmodelle).
- **Regel** (`packages/engine/src/join.ts`, gemeinsam für Engine, Prüfung und Editor):
  - **alle** eingehenden Drähte haben einen Namen (nach `trim`, kein Name doppelt) → der Join gibt das
    Objekt `{name: Wert, …}` (Reihenfolge der Schlüssel = Reihenfolge der Drähte);
  - **kein** Draht hat einen Namen → die Liste wie bisher (rückwärtskompatibel);
  - **gemischt** (nur einige Drähte haben einen Namen) oder ein Name **doppelt** → die Liste, und die
    Prüfung gibt eine **Warnung** am Join („Only 2 of 4 incoming wires of the join have a name: the join
    gives a list …“ bzw. „Two incoming wires of the join have the name "x" …“). Keine Fehlermeldung: ein
    halb benannter Join läuft weiter wie vorher.
- **Engine:** BARRIER (je Instanz und Fall, wie oben) und LATEST geben bei benannten Eingängen das
  Objekt; das Ereignis `joined` zeigt es (`value={"direkt":true,"spaet":true}`).
- **Editor:** der Typ am Ausgang des Joins ist `{kunde: Kunde, lieferant: Lieferant, …}` statt
  `[Kunde, Lieferant, …]`. Ein Draht in einen Join zeigt seinen Namen als Beschriftung (fett). Der
  Inspektor eines solchen Drahts sagt, dass `name` der Schlüssel im Ausgang ist, zeigt den Ausgangstyp
  des Joins und die Warnung bei gemischten oder doppelten Namen.
- **„Holen“** nimmt einen Eingang mit seinem Namen als Schritt (`anfrage`); das Panel bietet die Namen
  (bei einer Liste die Nummern `0`, `1`, …) zur Auswahl. Die Nummer gilt nur noch für die Liste.
- **„Neu“** hat die Sprache **Pfad** (`http://eclipse.org/fennec/flow/path`): ein Feld ist dann ein Pfad
  über den Wert des Tokens (`kunde`, `anfrage.positionen`). Die Engine liest den Wert am Pfad ohne
  Ausdruckssprache; fehlt ein Wert am Pfad, hat das Feld keinen Wert (das Merkmal behält seinen
  Vorgabewert; ein Pflichtmerkmal → Fehler Art `cast`). Die Prüfung meldet einen Text, der kein Pfad
  ist. Der Editor prüft den Typ am Pfad gegen den Typ des Merkmals (z. B. `lieferant` für `kunde` →
  „Lieferant does not match Kunde“). JavaScript und OCL bleiben als Ausweichweg (ohne Typprüfung).

Tests: `packages/engine/test/semantics.test.ts` (benannter Join je Instanz; gemischt und doppelt →
Warnung und Liste), `operators.test.ts` (LATEST benannt), `new.test.ts` (Pfadfelder),
`get-set.test.ts` (Holen mit Namen), `packages/editor/test/db-box.test.ts` (Typ des Joins und
Pfadfelder im Shop-Flow), `packages/editor/test/get-set.test.ts` (Join-Typ mit und ohne Namen).
