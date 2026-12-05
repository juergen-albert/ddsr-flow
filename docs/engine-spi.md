# Engine-SPI (Stand 2026-11-18)

Dieses Dokument beschreibt die Schnittstellen der Flow-Engine so, dass eine zweite Engine (Java,
Fennec-Stack, OSGi) danach gebaut werden kann. Grundlage sind die Entscheidungen 6 und 7 von Markus
(`wires-and-messaging.md` §7): die SPI ist **EMF-konform** (Ecore), Erweiterungen sind **eigene
EPackages plus Engine-Bündel**, Regeln laufen in **unserer Flow-Engine**.

| Teil | Ort |
|---|---|
| SPI als Ecore (sprachneutral, maßgeblich) | `packages/engine-spi/model/engine.ecore`, nsURI `http://eclipse.org/fennec/flow/engine/1.0` |
| Generierter TS-Code des Ecore | `packages/engine-spi/src/org/eclipse/fennec/flow/engine/` (exportiert als Namensraum `model`) |
| TS-Bindung (was die TS-Engine und TS-Bündel nutzen) | `packages/engine-spi/src/types.ts`, `spi.ts` |
| Spurmodell (Konformität) | `engine.ecore` (`Trace`, `EngineEvent` und Unterklassen), `trace.ts` (`toTrace`) |
| Kern der TS-Engine | `packages/engine` (Token, Routing, Postfächer, Timer, Join, Clock, Registry, Prüfrahmen; BPMN-Grundlagen) |
| Bündel der Engine | `packages/engine-instances`, `engine-operators`, `engine-codecs`, `engine-lang-ocl`, `engine-lang-js`, `engine-signals`, `engine-states`, `engine-forms`, `engine-relational`, `engine-rest` (Prototypen) (§6) |
| Bündel DDSR | `packages/engine-ddsr` |
| Bündel Node-RED | `packages/engine-red` |

## 1. Aufteilung

```
                 ┌──────────────── Engine-Kern ────────────────┐
 Flow-Modell ──▶ │ Prüfung (Rahmen) · Token · Routing · Boxen   │
 (.xmi)          │ Postfächer · Timer · Join · Signale · Spur   │
 Bindung ──────▶ │                                              │
 (.flowbind)     │   Registry (je Dienst-ID, siehe §2)          │
                 └──────┬───────────┬───────────┬──────────┬────┘
                        │           │           │          │
              ElementHandler  InstanceSource-  Expression-  Codec, ValidationRule,
              (je EClass)     Connector        Language     SignalTransport, Clock
                        │      (je EClass)     (je URI)
             ┌──────────┴──────┐   │
        Kern-Handler      Bündel red   Bündel ddsr       spätere Bündel (QVT, Python, …)
        (flow.ecore)      (red.ecore)  (ddsr.ecore)
```

Der Kern kennt **keine** Elementart fest. Jede Klasse eines Flow-Modells, die die Engine ausführt,
hat einen `ElementHandler`, registriert unter dem Schlüssel `nsURI#Name` ihrer EClass. Seit der
Aufteilung (2026-11-18, §6) hat der Kern nur die BPMN-Grundlagen von `flow.ecore` eingebaut
(`packages/engine/src/core-handlers.ts`): Start-, End-, Zwischen- und Rand-Ereignis mit Timer
(`timerMode`, `throttle`), exklusive, parallele und Ereignis-Weiche, `ScriptTask`. Alles andere
bringen Bündel: Box und Instanzquelle, Log, Filter, Sammeln, Serialisieren, Cast, die Sprachen, Signale. Eine Klasse ohne Handler (auch über
ihre Oberklassen) ist ein **Prüffehler**, kein Absturz:

> `RedTask führt die Engine nicht aus: kein Handler für http://eclipse.org/fennec/flow/red/1.0#RedTask registriert (fehlt ein Bundle?)`

Was der Kern behält: Token und ihre Herkunft (`Origin`: Box und Instanz, abstrakt), das Routing
entlang der Drähte, Timer-Modi und Drosseln, Join-Barrieren (Ausgang: Liste in der Reihenfolge der
Drähte, oder bei benannten Eingängen das Objekt `{name: Wert}`; `joinNames`, `joinValue` in
`packages/engine/src/join.ts`, `wires-and-messaging.md` §10.1), die Ereignis-Weiche, Start-Ereignisse,
den Exception-Ausgang eines Fehlers, das Postfach (`Mailbox`, Regeln von `concurrency`), `Clock`,
Live-Ereignisse und den Prüfrahmen. Die Bündel dieses Repos nutzen dafür die TS-Schnittstelle
`CoreHost` (`packages/engine/src/host.ts`; z. B. `originate`, `raise`, `wait`, `addStatus`); ein
fremdes Bündel bekommt nur den `DeploymentContext`. Eine Ereignis-Definition, die ein Bündel
ausführt (Signal), hat einen eigenen Handler unter dem Schlüssel ihrer Klasse
(`EventDefinitionHandler`: `starts`, `throws`, `catches`); die Ereignisse des Kerns rufen dessen
Laufzeit (`throwEvent`, `wait`). Das Routing je Instanz (von außen: alle gewählten Instanzen; aus
einer Instanz: nur diese), die Postfächer je (Eingang, Instanz) und die Frist an der Box liegen im
Bündel instances.

## 2. Dienste und Dienst-IDs

Ein Bündel registriert Dienste unter festen IDs (TS: `SERVICE` in `spi.ts`; OSGi: Dienstname). In
TSM und OSGi trägt jeder Dienst die Eigenschaften `bundle` und `key` (`classKey`, `uri` oder
`format`), damit ein Filter einen wählen kann: `(key=http://…/red/1.0#RedTask)`.

| Dienst-ID | Schnittstelle (`engine.ecore`) | Schlüssel | Kern bringt mit |
|---|---|---|---|
| `flow.engine.ElementHandler` | `ElementHandler` → `ElementRuntime` | `classKey` = `nsURI#Name` | BPMN-Grundlagen von `flow.ecore` (Ereignisse, Weichen, `ScriptTask`) |
| `flow.engine.InstanceSourceConnector` | `InstanceSourceConnector` → `Connector` | `classKey` | – (DDSR ist ein Bündel) |
| `flow.engine.ExpressionLanguage` | `ExpressionLanguage` → `CompiledExpression` | `uri` | – (OCL, JavaScript, Glob: Bündel) |
| `flow.engine.Codec` | `Codec` | `format` | – (JSON, XMI: Bündel codecs) |
| `flow.engine.ValidationRule` | `ValidationRule` | `classKey` oder `*` | – |
| `flow.engine.SignalTransport` | `SignalTransport` | – | – (LOCAL: Bündel signals) |
| `flow.red.adapter` | (Bündel Node-RED) `RedAdapter` | – | der Server (eingebettetes Node-RED) |
| `flow.states.store` | (Bündel states) `StateStore` | – | der Server (`<Datenordner>/states/<deployment>.json`) |
| `flow.forms.registry` | (Bündel forms) `FormsHub` | – | der Server (Routen `/api/forms`, `/api/pages`, Seiten `/forms`, `/pages`; `forms-bundle.md` §12) |
| `flow.rest.routes` | (Bündel rest) `RestHub` | – | der Server (Routen `/rest/…`, `/rest/openapi.json`; `shop-service.md` §6) |
| `flow.relational.mappings`, `.masks`, `.databases` | (Bündel relational) `MappingSource`, `MaskSource`, `Databases` | – | der Server (Dateien, SQLite; `shop-service.md` §5) |

Gleicher Schlüssel: der spätere Dienst ersetzt den früheren. Ein Dienst kann wieder gehen
(`unregister`, TSM-Modul stoppt).

## 3. Die Schnittstellen

Schreibweise: Operationen wie im Ecore. „wartet“ heißt: in TS ein `Promise`, in Java z. B.
`CompletableFuture` oder `Promise` von OSGi. `CancelSignal` ist in TS ein `AbortSignal`.

### 3.1 `ElementHandler` (je EClass)

| Operation | Bedeutung |
|---|---|
| `classKey(): String` | `nsURI#Name` der EClass. Unterklassen ohne eigenen Handler nutzen ihn (die nächste Oberklasse gewinnt). |
| `validate(element, ValidationContext)` | prüft ein Element; meldet Fehler und Warnungen über den Kontext. Läuft auch im Editor (Browser). |
| `compile(elements[], DeploymentContext): ElementRuntime` | einmal je Deploy, mit **allen** Elementen dieser Klasse aus den Prozessen des Modells. Darf warten (Ausdrücke übersetzen, Sitzung öffnen). Ohne Ergebnis: die Elemente nehmen keine Token an. |
| `outputType(element, flow, inputType): String` | Typregel der Drähte (optional, nur Prüfung): welcher Typ über `flow` aus dem Element kommt. `inputType`: der Typ, der hineinkommt (ein Typ, sonst `any`). `null`: `any`. Node-RED: `node-red` (untypisiert). |
| `inputProblem(element, flow, type): String` | Typregel der Drähte (optional, nur Prüfung): warum ein Wert vom Typ `type` über `flow` nicht hineindarf (Text des Prüffehlers), oder `null`. Node-RED: ein Objekt nur über einen Serialisierer. |

Die Typregeln setzen die strengen Typen der Drähte um (Entscheidung 5 vom 2026-11-17). Typnamen
sind die des Katalogs (`boolean`, `string[]`, Klassenname), dazu `any` und `node-red`. In der
TS-Bindung sind beide Operationen optional, und `inputType` ist eine Funktion (der Kern rechnet
den Eingangstyp nur aus, wenn der Handler ihn braucht); im Ecore ist `inputType` ein Wert.

### 3.2 `ElementRuntime` (die Elemente einer Klasse in einem Deploy)

| Operation | Bedeutung |
|---|---|
| `start()` | nachdem alle Runtimes übersetzt sind, **bevor** die Instanzquellen starten (Node-RED-Quellen dürfen sofort Token schicken). |
| `started()` | (neu 2026-11-18) nachdem alle Runtimes gestartet sind, vor den Start-Ereignissen: hier beginnen die Instanzquellen (Bündel instances). |
| `arrive(element, flow, Token)` | ein Token kommt über `flow` am Element an. Der Handler gibt es weiter (`fire`), beendet es (`end`, `drop`) oder meldet einen Fehler (`fail`, oder er wirft: Fehlerart `script` bzw. die geworfene `Failure`). |
| `stop()` | beim Zurückziehen, vor dem Schließen der Instanzquellen. |

### 3.3 `DeploymentContext` (was der Kern dem Handler gibt)

| Operation | Bedeutung |
|---|---|
| `name()`, `definitions()` | Name des Deploys, Wurzel des Modells |
| `signal()` | bricht beim Zurückziehen ab |
| `clock()`, `callTimeoutMs()` | Zeit der Engine (§3.10); Vorgabe-Timeout für ONCE-Aufrufe |
| `emit(EngineEvent)` | ein Ereignis (Spur, Live-Ansicht, Log). Zeit und Deploy setzt der Kern. |
| `outgoing(node)`, `incoming(node)` | die Drähte eines Knotens |
| `fire(flows[], Token, payload?)` | schickt das Token über jeden Draht (je eine Kopie, die erste behält die Token-ID), ohne zu warten; mit `payload` tragen die Kopien diesen Wert. **Keine Drähte: das Token endet hier** (`end`). |
| `end(Token, TokenEndReason, message)` | das Token endet am aktuellen Ort (Live-Ansicht, Gegendruck seines Stroms) |
| `drop(Token, reason, element, operation)` | Token nicht angenommen (nie still): Ereignis `dropped`, dann Ende |
| `fail(Token, Failure)` | der Fehler geht an den Exception-Ausgang der Box, aus der das Token zuletzt kam; ohne einen: `unhandled`, Token endet mit `error`. Fehlerart `bundle` (neu 2026-11-26): ein WASM-Bündel des Shops ist gescheitert (Fehlercode, Trap, Zeitlimit, keine gültige Freigabe; `bundle-store.md` §11) |
| `outside(payload, correlation?): Token` | ein neues Token von außen (keine Herkunft). `correlation`: die Instanz, die ein Box-Eingang ruft (Signale). |
| `fork(Token): Token` | eine Kopie des Tokens mit neuer ID (gleiche Herkunft, gleiches Abbruchsignal): ein Element, das für ein Token mehrere weiterschickt (Node-RED STREAM: jeder Wert ein eigenes Token, Live-Ansicht). |
| `compile(FormalExpression, ExpressionRole): CompiledExpression` | übersetzt mit der registrierten Sprache ihrer URI (leer: OCL) |
| `evaluate(fn, Token, element)` (nur TS) | wertet aus; ein Fehler wird `Failure` der Art `script` |
| `service(id)` | ein Dienst eines anderen Bündels, z. B. `flow.red.adapter` |

### 3.4 `Token`

`id()`, `payload()` (JSON), `instanceId()` (Instanz, für die das Token läuft, oder leer),
`signal()` (bricht ab, wenn eine Herkunftsinstanz geht oder beim Zurückziehen). Ein Handler baut
keine Token; er reicht sie weiter. In TS ein Objekt `{ id, msg: { payload, instance, instanceId,
previous }, signal }`.

### 3.4a Prozessdaten (05.12.)

Weitere Felder der Nachricht (`msg.<feld>`) reisen mit jeder Kopie des Tokens weiter, auch durch Boxen
und Weichen (so schon `msg.restReply`, `msg.formReply`). Ein späterer Schritt liest sie (JavaScript:
`msg.anfrage`). Gesetzt werden sie über die **Datenassoziationen** einer Aktivität (BPMN,
`flow:Activity.dataInputAssociations` / `dataOutputAssociations`, je `target` + `transformation`); der
Kern führt sie für jede Aktivität aus (`engine/src/associations.ts`):

- **Eingang** (bevor die Aktivität das Token nimmt): `transformation` mit der Nachricht auswerten
  (`payload` = ankommender Wert), Ergebnis nach `msg[target]`. `target = payload` ersetzt den Wert, den
  die Aktivität nimmt (Beispiel: die Box Lieferant liest mit `msg.anfrage` statt mit dem Kunden davor).
- **Ausgang** (wenn das Token die Aktivität über einen ihrer Flüsse verlässt, nicht über ein
  Fehler-Randereignis): `payload` = Ausgabe der Aktivität, Ergebnis nach `msg[target]`. `target =
  payload` ist verboten: der Ausgang behält seinen Typ.
- Reihenfolge wie im Modell; ein Fehler ist ein `script`-Fehler an der Aktivität. Prüfung: `target`
  fehlt, kein Feldname, `instance`/`instanceId` (gehören der Engine), `payload` am Ausgang, fehlende
  Transformation.
- Bei einer Box mit mehreren Ports gelten die Assoziationen für jeden Port. Der Editor prüft die Typen
  der Felder nicht (`any`); ein Eingang mit `target = payload` ändert den Wert hinter dem Draht, ohne dass
  die strenge Typprüfung es sieht. Die Node-RED-Übersetzung (m2t) liest `dataInputAssociations` beim
  `DdsrServiceTask` weiter als Parameter des Aufrufs.
- Die Unterstützung bleibt in der Engine, die Shop-Flows nutzen sie seit 05.12. nicht mehr
  (Entscheidung Product Owner: keine verborgenen Daten auf den Drähten): sie führen die Werte sichtbar
  über Fork, Join, „Holen“ und „Neu“ (`shop-service.md` §7, Fälle je Anfrage: `wires-and-messaging.md` §10).

### 3.5 `InstanceSourceConnector` und `Connector` (je EClass einer Instanzquelle)

`InstanceSourceConnector`: `classKey()`, `validate(source, ValidationContext)`,
`create(source, ConnectorContext): Connector`. `ConnectorContext`: `definitions()`, `clock()`,
`binding(element)` – die Bindung aus `.flowbind` (z. B. der Broker einer DDSR-Quelle; siehe
`metamodel.md`, „Bindungsmodell“).

`Connector` (eine Quelle zur Laufzeit):

| Operation | Bedeutung |
|---|---|
| `watch(InstanceListener): Closable` | liefert erst die vorhandenen Instanzen als `ADDED`, dann jede Änderung (`CHANGED`, `REMOVED`). Fehler über `listener.error`. |
| `target(Instance, operation): CallTarget` | `delivery` (`ONCE`, `STREAM`, `BROADCAST`, `NONE`) und Parameternamen |
| `once(Instance, operation, args, CancelSignal): JsonValue` | ein Ergebnis oder ein Fehler. Den Timeout setzt der Kern (`callTimeout` der Box). Erklärte Ausnahme: Fehlerart `declared` mit `exception` = Name. |
| `stream(Instance, operation, args, StreamSink, CancelSignal): StreamSubscription` | Werte an die Senke bis zum Ende oder Abbruch |
| `send(Instance, operation, args, CancelSignal)` | `NONE`: gesendet, keine Antwort |
| `close()` | beim Zurückziehen |

**Ströme und Gegendruck** (`StreamSink`, `StreamSubscription`, wie Reactive Streams):
`StreamSink.value(v)` nur mit Credit; `end(reason)` – von selbst beendet (`completed` oder ein Grund
der Quelle); `error(Failure)` – gescheitert (`failed` oder `declared:<code>`). Der Kern ruft
`StreamSubscription.request(n)`, wenn er Werte angenommen hat (Fenster `streamWindow`, Vorgabe 16:
höchstens so viele Token eines Stroms laufen gleichzeitig), und `cancel()` beim Abbruch.
`BROADCAST` kennt keinen Gegendruck. In TS: das `Promise`, das `value` zurückgibt, löst sich bei der
Annahme (= `request(1)`), `cancel` ist das `AbortSignal`.

DDSR (`engine-ddsr`): ein Strom kommt über den `MessagingFlavor` (MQTT, Sitzung mit Credit) oder, wenn die
Implementierung nur einen `RestFlavor` hat, als Server-Sent Events (STREAM: TCP als Gegendruck; BROADCAST:
ohne Gegendruck, eigener Puffer nach `overflow`, neu verbinden). Die Werte sind einfaches JSON mit den
Feldnamen des Modells, dazu `online` aus dem CloudEvent. Details: `wires-and-messaging.md` §9
„BROADCAST und STREAM über REST/SSE“.

Jedes Strom-Ende ist ein Ereignis `stream-ended` mit Grund (`completed`, `failed`, `cancelled`,
`declared:<code>`); ein gescheitertes geht zusätzlich an den Exception-Ausgang.

### 3.6 `ExpressionLanguage` (je URI)

| Operation | Bedeutung |
|---|---|
| `uri()`, `label()` | URI wie in `FormalExpression.language`; Name in Meldungen |
| `supports(ExpressionRole): Boolean` | `VALUE` (Skript, Log-Text, Wert eines Auslösers), `CONDITION` (Weiche, Filter: `true` lässt durch), `SELECTOR` (Box: `true` wählt die Instanz) |
| `check(body, role): String` | optionale Syntaxprüfung zur Prüfzeit; Fehlertext oder leer |
| `compile(body, role): CompiledExpression` | einmal je Deploy |
| `CompiledExpression.evaluate(EvaluationContext): JsonValue` | je Token. Variablen: `payload` (OCL: `self`), `previous`, `instance`, `instanceId`, `now`. Beim Selektor ist `payload` die Instanz. |

Als Bündel: OCL `http://www.omg.org/spec/OCL` (auch ohne Angabe; `engine-lang-ocl`), JavaScript
`http://ecma-international.org/ecma-262` (`engine-lang-js`), Glob `http://eclipse.org/fennec/flow/glob`
und Tag `http://eclipse.org/fennec/flow/tag` (beide nur Selektor; `engine-instances`). Tag: Komma-Liste von
DDSR-Tag-Pfaden; gewählt ist eine Instanz, wenn eines ihrer `tags` gleich einem Pfad ist oder darunter liegt
(`haus` wählt `haus/eg/flur`); `check` meldet einen leeren Teil im Pfad (`a//b`, `/a`). **Erweiterungspunkt** für QVT (`http://www.omg.org/spec/QVT`) und Python
(`https://www.python.org`): ein Bündel registriert die Sprache unter der URI; bis dahin ist jede
Verwendung ein Prüffehler:

> `script format: Ausdruckssprache „http://www.omg.org/spec/QVT“ ist in der Engine nicht registriert (fehlt ein Bundle?)`

Eine Sprache, die eine Rolle nicht kann: `selector: Glob ist als Wert nicht erlaubt`. Der Wert
eines Auslösers als Literal (`http://eclipse.org/fennec/flow/literal`) ist keine Sprache, sondern
Teil des Kerns. Ebenso der **Pfad** (`http://eclipse.org/fennec/flow/path`, Konstante `PATH`): ein
Feld von „Neu“ (`ops:NewTask`) mit dieser Sprache ist ein Pfad `a.b.c` über den Wert des Tokens; das
Bündel operators liest ihn selbst (`getAt`), der Editor prüft seinen Typ (`wires-and-messaging.md` §10.1).

### 3.7 `Codec` (je Format)

`format()`; `encode(value, classKey): String` (Serialisieren; Fehlerart `serialize`);
`decode(text, classKey): JsonValue` (Cast in eine Klasse; Fehlerart `cast`); `detects(text)` – liest
dieser Codec den Text (Format `AUTO`)? Eingebaut: `JSON` (EMF-JSON für Objekte), `XMI`. Werte auf
Drähten sind JSON; ein EObject geht als EMF-JSON (`"eClass": "nsURI#//Name"`).

### 3.8 `ValidationRule`

`classKey()` (oder `*`), `validate(element, ValidationContext)`. Läuft nach der Prüfung des
Handlers, für Elemente der Klasse und ihrer Unterklassen.

`ValidationContext`: `error(element, message)`, `warning(element, message)`, `incoming(node)`,
`outgoing(node)`, `expression(owner, expression, what, role)` (vorhanden, nicht leer, Sprache
registriert und für die Rolle erlaubt, Syntax), `language(uri)`, `bindings(element)`; nur TS:
`types` (Typen des Katalogs) und `typeOf(flow)` (Typ eines Drahts). `outputType` und `inputProblem`
bekommen den Kontext in TS als letztes Argument (die Box braucht die Typen ihrer Operationen).

Den Rahmen der Prüfung behält der Kern: eindeutige IDs, Drähte im selben Prozess, Bedingungen nur
nach einer exklusiven Weiche, strenge Typen der Drähte (Typ aus `outputType` der Quelle, Prüfung mit
`inputProblem` des Ziels). Ports der Boxen, Typen an den Ports und die Schleifen-Warnung prüft das
Bündel instances. Die Meldungen der
Kern-Handler sind englisch, die neuen Meldungen der Registries deutsch.

### 3.9 `SignalTransport`

`publish(SignalMessage)`, `subscribe(name, SignalListener): Closable`. `SignalMessage`: `name`,
`payload`, `instance` (Korrelation), `deployment`, `element`. Eingebaut: **LOCAL** – alle Deploys
einer Engine, Zustellung asynchron nach dem Wurf, nicht gepuffert (ohne Fänger geht ein Signal
verloren). Zwischen Engines über DDSR-Messaging: späteres Bündel (Entscheidung 4).

### 3.10 `Clock`

`now(): long` (ms), `setTimer(callback, ms): handle`, `clearTimer(handle)`. Echt (Wanduhr) oder
virtuell (`VirtualClock`: die Zeit steht, bis der Test sie vorstellt; gleiche Zeit: Reihenfolge
des Setzens; nach jedem Timer läuft die angestoßene Arbeit, bevor der nächste feuert).

## 4. Signale zwischen Flows

Modell (nur `flow.ecore`, nichts Neues): `flow:Signal` (`RootElement`, `name`) und
`flow:SignalEventDefinition` (`signalRef`). Signale passen **über den Namen** zusammen, nicht über
die ID – zwei Modelle haben je ihr eigenes `Signal`-Element.

| Element mit Signal | Verhalten |
|---|---|
| `IntermediateThrowEvent` („Signal senden“) | wirft das Signal mit dem Wert des Tokens; das Token läuft weiter |
| `EndEvent` | wirft das Signal; das Token endet |
| `StartEvent` („Signal empfangen“) | jedes Signal startet ein Token von außen mit dem Wert des Signals |
| `IntermediateCatchEvent` („Auf Signal warten“) | ein Token wartet, bis das Signal kommt, und läuft mit dessen Wert weiter |

**Korrelation je Instanz:** läuft das werfende Token für eine Instanz, trägt das Signal deren ID.
Ein Token aus einem Signal-Start ruft an einem Box-Eingang **nur diese Instanz** (ist sie nicht
gewählt, endet es mit „instance … is not selected“). Ein wartendes Token einer Instanz nimmt nur
ein Signal ohne Instanz oder derselben Instanz. Ereignisse: `signal-thrown`, `signal-caught`.
Tests in virtueller Zeit mit zwei Deploys: `packages/engine/test/signals.test.ts`.

## 5. Ereignis- und Spurmodell

Jedes Ereignis der TS-Engine (`EngineEvent.type`) hat eine Klasse im Ecore: Typ in Kebab-Schreibung
= Klassenname (`token-moved` = `TokenMoved`). Gemeinsame Attribute in `EngineEvent`: `at`,
`deployment`, `element`, `box`, `instance`, `operation`, `token`, `message`, `value`. Eigene
Attribute: `StreamEnded.reason` (Text, auch `declared:<code>`), `Dropped.reason`,
`TokenEnded.reason` (`TokenEndReason`), `TokenMoved.from/flow`, `Log.level/name/truncated`,
`Triggered.name`, `SignalThrown.name`, `SignalCaught.name`, `StateChanged.name/from` (Bündel states, `states.md`). `Trace` hält eine Folge. `toTrace(events)`
(TS) baut sie; die Konformitätsfälle vergleichen die Folge in virtueller Zeit
(`packages/engine/test/conformance.ts`: Zeile je Ereignis, Token-IDs und Texte ohne Bedeutung).

## 6. Bündel

Ein Bündel ist ein Paket mit einem `EngineBundle { id, version, register(sink) }`. `register` gibt
seine Dienste an eine Senke (`ServiceSink.register(id, dienst)`): die Registry der Engine direkt,
oder eine TSM- bzw. OSGi-Dienst-Registry.

Aufteilung vom 2026-11-18 (Entscheidung Markus, Schritt 1 von 2): jedes Bündel bringt sein EPackage
(`metamodel.md`, „Pakete“) und registriert seine Dienste über die Registry. Abhängigkeiten der Pakete
ohne Zyklus: `instances → flow`, `operators → flow`, `codecs → flow`, `ddsr → instances, flow`,
`red → flow`. Jedes Bündel hängt vom Kern ab (`@ddsr-flow/engine`). **Das Bündel ddsr hängt vom
Bündel instances ab** (Entscheidung Markus, 2026-11-18): `package.json` (Abhängigkeit),
`tsm.json` (`"dependencies": ["@ddsr-flow/engine-instances"]`), Reihenfolge im Server und im
Editor. Fehlt instances (`FLOW_BUNDLES_WITHOUT=instances`), lädt der Server ddsr nicht (TSM und
plain; `withDependencies` in `server/src/bundles.ts`) und sagt warum: im Log und in
`GET /api/bundles` (`skipped: [{ id, requires, reason }]`, Grund deutsch: „Bundle
@ddsr-flow/engine-ddsr nicht geladen: es braucht @ddsr-flow/engine-instances (fehlt)“). Ein Bündel
nennt in `GET /api/bundles` die Bündel, die es braucht (`requires`). Die Elemente von ddsr sind dann
„unbekannt“ wie bei jedem fehlenden Bündel.

| Bündel | EPackage | Dienste | braucht |
|---|---|---|---|
| `@ddsr-flow/engine` (Kern) | `flow` (BPMN) | Handler der BPMN-Grundlagen | – |
| `@ddsr-flow/engine-instances` | `instances` (`inst`) | Handler `inst:InstanceBox`, `inst:InstanceSource`; Regel `*` (Ports nur an Boxen); Sprachen Glob, Tag | Connector der konkreten Quelle (Bündel ddsr) |
| `@ddsr-flow/engine-operators` | `operators` (`ops`) | Handler `ops:LogTask`, `ops:FilterTask`, `ops:AggregateTask`, `ops:GetTask`, `ops:SetTask`, `ops:NewTask` | Sprache der Ausdrücke |
| `@ddsr-flow/engine-codecs` | `codecs` (`codecs`) | Handler `codecs:SerializeTask`, `codecs:CastTask`; Codecs JSON, XMI | – |
| `@ddsr-flow/engine-lang-ocl` | – | Sprache OCL | `@ddsr-flow/ocl` |
| `@ddsr-flow/engine-lang-js` | – | Sprache JavaScript | – |
| `@ddsr-flow/engine-signals` | – (BPMN-Klassen in `flow`) | Handler `flow:SignalEventDefinition`; `SignalTransport` LOCAL | – |
| `@ddsr-flow/engine-states` | `states` | Handler `states:StateMachineTask` (Zustandsautomat, `states.md`) | Sprache der Guards; Dienst `flow.states.store` (optional, der Server: Dateien im Datenordner); für Signal-Übergänge das Bündel signals |
| `@ddsr-flow/engine-forms` | `forms` | Handler `forms:FormEventDefinition` (Formular-Start), `forms:FormResultEventDefinition` (Formular-Ergebnis), `forms:PageTask` (Seite); `forms-bundle.md` §12 | Dienst `flow.forms.registry` (der Server); Sprache eines `prefill` |
| `@ddsr-flow/engine-relational` (Prototyp) | `reltasks`, `masktasks` | Handler `reltasks:ObjectToRowsTask`, `reltasks:RowsToObjectTask` (rein; `relational-mapping.md`), `reltasks:DbWriteTask`, `reltasks:DbQueryTask`, `masktasks:DomainToMaskTask`, `masktasks:MaskToDomainTask` (`shop-service.md`) | Dienste `flow.relational.mappings`, `flow.relational.masks`, `flow.relational.databases` (der Server: Dateien unter `FLOW_RELATIONAL_DIR`, SQLite unter `<Datenordner>/relational`) |
| `@ddsr-flow/engine-rest` (Prototyp) | `rest` (`frest`) | Handler `frest:RestRequestEventDefinition` (Route), `frest:RestResponseEventDefinition` (Antwort; `shop-service.md` §6) | Dienst `flow.rest.routes` (der Server: `/rest`, Token `DDSR_FLOW_REST_TOKEN`) |
| `@ddsr-flow/engine-ddsr` | `ddsr`, `ddsrbind` | `InstanceSourceConnector` für `ddsr:DdsrInstanceSource` | Bündel instances; Broker aus der Bindung (`brokerOf`) |
| `@ddsr-flow/engine-red` | `red` | `ElementHandler` für `red:RedTask` | Dienst `flow.red.adapter` (zum Deploy) |

**`ScriptTask` bleibt im Kern** (Entscheidung dieses Schritts): BPMN kennt `ScriptTask`, und sein
Handler ist sprachneutral – er holt die Sprache seines `scriptFormat` aus der Registry. Ein
OCL-Skript braucht also kein JavaScript-Bündel; das Bündel lang-js bringt nur die Sprache.

Fehlt ein Bündel, ist jedes Element seiner Klassen ein Prüffehler (deutsch, „fehlt ein Bundle?“):
ohne operators z. B. `FilterTask führt die Engine nicht aus: kein Handler für
http://eclipse.org/fennec/flow/operators/1.0#FilterTask registriert (fehlt ein Bundle?)`, ohne OCL
`Bedingung: Ausdruckssprache „http://www.omg.org/spec/OCL“ ist in der Engine nicht registriert (fehlt
ein Bundle?)`, ohne signals derselbe Text für `SignalEventDefinition` (Test `engine/test/split.test.ts`).

**Beitrag für den Editor** (`contribution`, Export `./contribution` jedes Bündels; Typ
`EditorContribution` in `engine-spi/src/contribution.ts`, nur TS): EPackages (nsURI, Präfix,
Klassen), Einträge der Palette als Daten (Schlüssel, Gruppe, `order`, Text, Klasse, Attribute,
Ausdruck, Definitionen), Inspektor-Panel je Klasse (eine ID), Sprachen, Prüfteil (`validation`: ein
`EngineBundle` ohne Transport).

**Editor-Teil eines Bündels** (Schritt 2, 2026-11-18): Export `./editor` jedes Bündels
(`src/editor/index.ts`, TS- und Vue-Quellen; `tsc` des Bündels lässt `src/editor` aus, das Vite des
Editors baut ihn mit, je Bündel ein eigener Chunk). Er exportiert `editorBundle: EditorBundle` (Typ in
`editor/src/editor-bundles.ts`, über `@ddsr-flow/editor/sdk`) und `activate(context)` als TSM-Modul:

| Teil | Inhalt |
|---|---|
| `contribution` | der Beitrag oben |
| `epackages` | die EPackage-Objekte der Klassen (die Package-Registry des Editors) |
| `create` | Code für Paletteneinträge, denen die Daten nicht reichen (Broker binden, Signal anlegen, …); sonst erzeugt der Editor das Element aus den Daten (`createFromEntry`) |
| `panels` | Inspektor-Panels je ID: `load()` (Vue-Komponente, erst beim ersten Zeigen geladen), `when(o)`, `order` |
| `subtitle`, `definitionText` | Text unter dem Namen eines Knotens bzw. einer Ereignisdefinition auf der Fläche |
| `requires` | Bündel, die es braucht (ddsr: instances); ohne sie nutzt der Editor den Teil nicht |
| `shapes` | Formen der Klassen auf der Fläche (unten, „Formen“) |
| `wires` | Typen der Anschlüsse und Regeln von `connect()` (unten, „Drähte“) |

Die Panels liegen bei ihren Bündeln: `BoxPanel`, `DeadlinePanel` → instances; `SourcePanel`,
`InstancePanel`, `BindingPanel` → ddsr; `CodecPanel` → codecs; `SignalPanel` → signals; `RedTaskForm`
→ red (auch für `RedConfig`). Im Kern bleiben `OperatorPanel` (Weichen; „Sammeln“ von operators nennt
dieselbe Panel-ID `operator`), `TriggerPanel`, `ExpressionField`, das generische Formular
(`ObjectEditor`, für Panels per `inject(OBJECT_EDITOR)`), Fläche, Drähte, Laden/Speichern,
Live-Ansicht, „Modelle“. Ein Panel bekommt alle Inspektor-Props (`node`, `doc`, `rev`, `api`,
`activity`, `classes`, …) und nimmt, was es deklariert (`inheritAttrs: false`). Das SDK
(`editor/src/sdk.ts`) gibt den Editor-Teilen die Helfer, die ihre Panels brauchen.

**Ausdrucksfeld `CodeField`** (2026-11-25): alle Ausdrücke im Inspektor (Bedingung von Filter und Draht,
`ExpressionField`; Skript eines Script-Knotens; Wert eines Triggers; Selektor einer Box; Wächter einer
Zustandsmaschine; neuer Wert von Setzen; Felder von New) sind ein CodeMirror-6-Feld
(`editor/src/components/CodeField.vue`, Teile in `editor/src/code/`). Panels der Bündel holen es mit
`inject(CODE_FIELD)` (wie `OBJECT_EDITOR`; das SDK selbst enthält keine Vue-Komponenten). Props: `value`,
`language` (URI, leer = OCL, oder `ocl`/`js`/`glob`/`tag`/`literal`), `context` (`CodeContext`: `role`
condition/value/guard/selector/trigger/script, `input` = der Typ, der ankommt, `variables`, `ids`, `tags`),
`multiline`, `placeholder`, `disabled`, `label`; Ereignis `change(value)` wie bisher bei Verlassen des Felds
und bei Enter (einzeilig; Shift+Enter neue Zeile, das Feld wächst; mehrzeilig: Mod+Enter). Eine Eingabe ist
also ein Undo-Schritt, nicht jede Taste. Exponiert `focus()` und `select()`.

- **Hervorhebung:** JavaScript (`@codemirror/lang-javascript`), OCL (Stream-Sprache mit den Terminalen der
  Grammatik von `@emfts/ocl.langium`), Glob/Tag/Wert ohne. Farben aus den Tokens von `style.css` (hell/dunkel).
- **Vervollständigung aus dem Modell** (`code/completion.ts`): nach `self.`/`payload.` die Features des
  ankommenden Typs (`expressionInputType`, `arrivingType` in `types.ts`; Name, Typ, GenModel-Dokumentation),
  auch entlang eines Pfads (`self.occupancy.`); Variablen je Sprache und Rolle (OCL `self msg previous now
  instance`, `now.hour …`; JavaScript `msg payload instance`; Selektor `self`/`instance` = Instanzdaten;
  Wächter zusätzlich `msg.state`); nach `->` die Collection-Operationen; Glob: bekannte Instanz-IDs; Tag:
  Tag-Pfade (Panel und Tag-Baum des Editors).
- **Prüfung (Lint):** OCL über einen Language Server im Web Worker (`code/ocl-server.ts`,
  `createOclLspServices` aus `@emfts/ocl.langium`, Client `@codemirror/lsp-client`; Aufbau wie im Daanse
  Board, `lib/lsp/core` und `lib/lsp/server`). Der Worker lädt erst beim ersten Fokus eines OCL-Felds. Der
  Server parst Dokumente: das Feld schickt seinen Text hinter einer Kopfzeile `context __Dummy inv:`, die
  Positionen wandern um eine Zeile (`code/ocl-server-text.ts`); `now()` und `@pre` werden längengleich
  ersetzt. Dazu Warnungen für unbekannte Feature-Namen auf Pfaden (wenn der Typ bekannt ist) und für
  JavaScript die Syntaxprüfung der Engine (`jsFunction`).

**Formen auf der Fläche** (Schritt 3, 2026-11-18): ein Editor-Teil gibt die Formen seiner Klassen
(`shapes: Record<classKey, ShapeDef>`, Typ in `editor/src/editor-bundles.ts`). Der Kern sucht die Form
eines Knotens über seine Klasse, sonst über die nächste Oberklasse (`shapeOf`; `ddsr:DdsrInstanceSource`
nimmt die Form von `inst:InstanceSource`). Ohne Form zeichnet der Kern die BPMN-Grundform (Ereignis,
Weiche, Aufgabe, Rahmen der Regel). Ein `ShapeDef` hat:

| Teil | Inhalt |
|---|---|
| `body` | Vue-Komponente, die den ganzen Knoten zeichnet (erst beim ersten Zeigen geladen) |
| `inner` | Vue-Komponente für das Innere der Grundform (statt Name und Untertitel) |
| `live` | Vue-Komponente in der Live-Ebene (über allen Formen) |
| `layer` | Reihenfolge der `body`-Formen (kleiner: unten) |
| `size(node)` | Größe (sonst die einer Aufgabe) |
| `port(node, end, size)` | wo ein Draht ansetzt (`end`: `side` in/out, `key` = Port-Schlüssel `op:…`, `sourcePort`, `targetPort`, `exception`); sonst Mitte der Seite |
| `outputs(node, size)` | Ausgangs-Griffe der Grundform (leer: kein Ausgang) |
| `attached(node, host, size)` | ein Knoten am Knoten dieser Form, den die Form selbst zeichnet (Randereignisse): sein Punkt am Wirt |
| `fill(node, ctx)`, `inject(node)` | Füllfarbe der Grundform; ▶ einer Quelle, die die Laufzeit auslöst |

Die Geometrie ist rein (ohne Vue) und läuft in den Tests ohne Komponenten. Die Komponenten bekommen
`node`, `box` (x, y, w, h), `cls` (Klassen: `node`, Art, `selected`, `warning`, `error`), `rev`,
`subtitle` und `canvas` (`ShapeCanvas`: Zustand und die Gesten des Kerns – `nodeDown`, `nodeUp`,
`startWire`, `endWire`, `select`, `emit('open' | 'ports' | 'selector')`, `live`, `linkType`,
`tooltip`). Die Grund-Klassen der Fläche (`.node .body`, `.name`, `.sub`, `.handle`, `.port`,
`t-<Familie>`, `.flash`) gelten für alle Formen (Stil des Kerns ohne `scoped`, jede Regel unter
`.flow-canvas`).

| Bündel | Formen |
|---|---|
| instances | `inst:InstanceBox` (Ports links/rechts, Exception-Ausgang und Fristen am unteren Rand, Selektor-Badge, ⚙, „n aktiv“; Live: Instanz-Chips), `inst:InstanceSource` (ein Ausgang „Instanzen“; die Art nennt der Untertitel des Bündels der Klasse, z. B. „Instanzquelle DDSR“) |
| ddsr | `ddsr:DdsrInstance` (Zeilen des Vertrags mit Ports und Live-Werten), `ddsr:DdsrServiceTask` (Farbe), `ddsr:DdsrInstanceSource` (die Form der Quelle von instances, direkt übernommen) |
| operators | `ops:FilterTask` (Trichter, Bedingung), `ops:LogTask` (Blatt, Stufe; schmal) |
| red | `red:RedTask` (Farbe des Typs, ein Griff je Ausgang, ▶ bei inject) |
| states | `states:StateMachineTask` (eine Zeile und ein Ausgang je Zustand; Live: Instanz-Chips je Zustand) |
| forms | keine eigene Form (Grundformen); Text der Definition `▤ form <Klasse>`, `▤ form result`; Untertitel der Seite `Page · last 20` |

Im Kern bleiben: Drähte (Weg, Knickpunkte, Typ-Pillen, Bedingungen), Ziehen, Auswahl, Verbinden durch
Ziehen, Zoom, Legende, die Grundformen, ▶ des manuellen Starts, Live-Ebene der Tokens. Fehlt ein
Bündel, gibt es seine Formen nicht: seine Elemente sind Platzhalter (Grundform, „unbekannt“), wie oben;
ein Randereignis an einer unbekannten Box ist ein eigener Knoten. Kommt ein Bündel zur Laufzeit (TSM),
zeichnet die Fläche seine Formen sofort. Test: `editor/test/shapes.test.ts`.

**Drähte: Anschlusstypen und Verbindungsregeln** (Schritt 4, 2026-11-18): ein Editor-Teil gibt
`wires: WireContribution` (Typ in `editor/src/editor-bundles.ts`, über das SDK):

| Teil | Inhalt |
|---|---|
| `outputType(node, element?, feature?)` | Typ dessen, was ein Knoten an einem Ausgang (Port) gibt; `undefined`: kein Knoten des Bündels |
| `inputType(node, element?)` | Typ, den ein Eingang nimmt |
| `passThrough` | Klassennamen, die den Typ ihres Eingangs weitergeben (Log, Filter, Setzen) |
| `redirect(ctx)` | zuerst: ein Draht aus einem besonderen Ausgang ist ein Draht aus einem anderen Knoten (Exception-Ausgang der Box → ihr Fehler-Randereignis), oder Grund (deutsch) |
| `selfWire(node, ports)` | Draht von einem Port zu einem Port desselben Knotens erlaubt (Box, Instanz) |
| `rules: ConnectRule[]` | `{ stage, order, check(ctx) }`; `stage: 'ports'` vor den BPMN-Regeln, `'outputs'` nach der Typprüfung; der erste Grund (deutsch) gilt |

`connect()` (`editor/src/ops.ts`): `redirect` der Bündel → kein Draht zu sich selbst (außer
`selfWire`) → Regeln `ports` → gleicher Container, kein Eingang am Start, kein Ausgang am Ende →
Typprüfung (`fits`, mit den Typen der Bündel) → Regeln `outputs` → Knoten ohne Ausgang → Draht gibt
es schon. Im Kern bleiben: die BPMN-Regeln, die Arten von Typen (`WireType`, `fits`, Familien und
Farben), der Typ des Starts von Hand und die Weitergabe an Weichen und Zwischenereignissen, die
Zeilen der Operationen (`instance.ts`, auch für Box und Instanz) als SDK-Helfer.

| Bündel | Typen | Regeln |
|---|---|---|
| instances | Quelle: Instanzen ihrer Klasse; Box: Eingang „Instanzen“, Ports aus den Zeilen; Exception-Ausgang: Fehler | `redirect` Exception-Ausgang; `selfWire`; `ports` (order 20): Quelle ohne Eingang, Box am Ausgang beginnen, nur gewählte Ports (⚙) |
| ddsr | Instanz: Ports aus den Zeilen | `selfWire`; `ports` (order 10): an einer Instanz an einem Ausgang beginnen, an einem Eingang ablegen |
| operators | Log, Filter, Setzen: Weitergabe (Setzen mit leerem Pfad: sein deklarierter Typ `valueType`/`valueClassifier`); Holen: Typ des letzten Features des Pfads (`[*]` wenn eins auf dem Pfad mehrwertig ist), der Pfad beginnt beim Typ des Eingangs (`WireType.classifier`: die Klasse, wenn der Editor ihr Modell hat) | `outputs` (order 20): ein Filter hat einen Ausgang |
| codecs | Serialisierer: nimmt alles, gibt string; Cast: nimmt Text/untypisiert, gibt seinen Zieltyp | – |
| red | untypisiert hinein und heraus | `outputs` (order 10): Node-RED-Knoten ohne Ausgang |

Die Meldungen sind dieselben wie vorher (Golden-Test `editor/test/connect-rules.test.ts`: jedes
Paar von Knoten mit jedem Port, Ergebnis und Meldung, geschrieben vor dem Umzug). Fehlt ein Bündel,
gibt es seine Regeln und Typen nicht: seine Elemente sind Platzhalter des Kerns.

**Generierte Klassen in den Bündeln** (Schritt 4): der Editor-Kern hat nur `flow`, `flowdi`,
`flowbind` und das Paket `services` des Katalogs (`@ddsr-flow/model/core`); der Editor-Teil eines
Bündels importiert den Einstieg seines Pakets (`@ddsr-flow/model/<bündel>`, `metamodel.md`) und gibt
dessen EPackage als `epackages`. Der Kern erzeugt Objekte einer Bündel-Klasse über den
Klassenschlüssel (`newObject`), nie mit einer generierten Factory. Im Build liegt jedes Paket im
Chunk seines Bündels: erste Ladung des Editors 2 640 075 → 2 551 452 Byte (gzip 726 220 →
714 709); die Chunks der Editor-Teile tragen jetzt ihr Paket (instances 37,6 kB, operators 15,9 kB,
codecs 17,4 kB, ddsr mit ddsrbind 50,6 kB, red 20,8 kB). Test `editor/test/model-classes.test.ts`
(auch: keine Quelle des Kerns importiert Code aus einem Bündel-Paket).

**Laden im Browser:** der Server nennt seine Bündel (`GET /api/bundles` → `{ mode, bundles: [{ id,
version, name, editor }] }`; `editor` = `<paket>/editor`). Der Editor (`editor/src/bundle-loader.ts`)
lädt je Bündel den Editor-Teil als TSM-Modul `<paket>/editor` (`ModuleLoader` im Browser; der gebaute
Chunk geht als `container` an `loadModule`, ein unbekannter Eintrag als URL an TSM) und folgt den
Diensten `flow.editor.bundle` der TSM-Registry: stoppt ein Modul, verschwinden seine Einträge und
Panels. Ohne TSM (`?bundles=plain`, Server mit `FLOW_BUNDLES=plain`, oder TSM schlägt fehl) nimmt er
dieselben Teile direkt. Ein Bündel mit `requires` lädt nur, wenn die Bündel, die es braucht, in der
Liste sind (`loadable`; mit TSM als `dependencies` des Moduls `<paket>/editor`, also danach); sonst
steht es mit Grund („braucht … (fehlt)“) unter den nicht geladenen. Geht ein Bündel zur Laufzeit,
nimmt es die Bündel mit, die es brauchen (`usable`). Daraus baut der Editor: Palette (Kern + Bündel, nach `order`; Node-RED-Typen
nur mit Bündel red), Inspektor (`panelsFor`), Package-Registry (`editorPackages`), Prüf-Registry
(Handler, Sprachen und Typregeln der Prüfteile), Sprachauswahl der Ausdrücke, Texte auf der Fläche.
Die Toolbar zeigt „n Bundles“ (Titel: Modus und Liste, dazu die Bündel, die der Server nicht geladen hat). Ein Server ohne einzelne Bündel:
`FLOW_BUNDLES_WITHOUT=operators,lang-js` (Paketname oder letzter Teil).

**Elemente eines fehlenden Bündels** (`editor/src/unknown.ts`): `@emfts/core` hat kein AnyType und
behält unbekannte Inhalte nicht (der Loader meldet „Factory not found“ und verwirft das Element samt
Inhalt; `RECORD_UNKNOWN_FEATURE` ist nur ein Name). Darum schneidet der Editor vor dem Parsen jedes
Element aus, dessen `xsi:type` in einem Namensraum liegt, den keine geladene Package kennt, und setzt
einen Platzhalter einer Kernklasse mit derselben id (und demselben Namen) ein: `flowElements` →
`BusinessRuleTask`, `eventDefinitions` → `MessageEventDefinition`, `rootElements` → `Message`. Drähte,
Shapes und Bindungen, die auf die id zeigen, bleiben gültig. Die Fläche zeigt „unbekannt (fehlt ein
Bundle?)“, der Inspektor Klasse und Namensraum statt Formular, die Prüfung einen Fehler je Element.
Beim Speichern ersetzt der Editor den Platzhalter wieder durch das rohe XML und setzt die nötigen
`xmlns` auf das Wurzelelement: das Element kommt Byte für Byte zurück (Test
`editor/test/contributions.test.ts`, live geprüft). Ein gelöschter Platzhalter bleibt gelöscht. Ein
Bindungsmodell mit Klassen eines fehlenden Bündels speichert der Editor unverändert; Verweise der
Anzeige- und Bindungsmodelle auf Platzhalter behalten ihren `xsi:type`.

**Nichts geht beim Speichern verloren:** gleich nach dem Öffnen speichert der Editor das Modell einmal
im Speicher und vergleicht es mit dem gespeicherten Text. Ein Verweis-Attribut eines bekannten
Elements, das nicht aufgelöst wurde (z. B. ein Draht an einen Port innerhalb einer unbekannten Box),
wird behalten und bei jedem Speichern zurückgeschrieben (solange das Element da ist und keinen neuen
Wert hat). Jeder andere Verlust (ein Kind mit `href`, ein ganzes Element, ein `href` in `.flowdi`
oder `.flowbind`) sperrt das Speichern: „Speichern gesperrt: Verweise auf unbekannte Elemente (fehlt
ein Bundle?)“ in der Problemliste und am Knopf; die Datei auf dem Server bleibt unverändert. Ein
unbekanntes Element in einem Feature ohne Platzhalter öffnet das Modell nicht (Meldung).

Die DDSR-Prüfung (`@ddsr-flow/engine-ddsr/validation`) hat keinen Transport und läuft im Browser;
der Editor prüft mit dem Kern und den Prüfteilen aller Bündel des Servers (`packages/editor/src/engine-registry.ts`).
Ohne Bündel Node-RED ist ein Modell mit `RedTask` ein Prüffehler (Test `registry.test.ts`).

**Laden mit TSM** (`@eclipse-daanse/tsm`, OSGi-ähnliches Modulsystem): jedes Bündel ist ein
TSM-Modul mit `tsm.json` (Manifest: `id`, `version`, `entry`, `provides`) und dem Einstieg
`dist/tsm.js` (`activate(context)` ruft `activateBundle(bundle, context.services)`). Der Server
(`packages/server/src/bundles.ts`) startet einen `ModuleLoader` **in Node** (SPEC §9.4: der Loader
läuft in Node, Module per `file:`-URL; §1.4 nennt Laden auf dem Server noch als Nicht-Ziel, das ist
überholt), registriert die Manifeste mit der aufgelösten Datei-URL des Einstiegs, lädt sie und
übernimmt die Dienste der IDs `flow.engine.*` aus der TSM-Registry in die Registry der Engine. Der
`RedAdapter` des Servers ist selbst ein TSM-Dienst (`flow.red.adapter`). Ohne TSM
(`FLOW_BUNDLES=plain`, oder TSM fehlt) registrieren sich dieselben Bündel direkt, mit denselben IDs.
Geteilte Bibliotheken (`__tsm__`) braucht der Server nicht: die Bündel liegen im Workspace und
importieren ihre Abhängigkeiten selbst.

**Bündel zur Laufzeit** (TSM): der Server hört auf die Dienst-Ereignisse der TSM-Registry. Nach jedem
Ereignis einer ID `flow.engine.*` übernimmt die Registry der Engine die Dienste dieser ID, wie sie in
der TSM-Registry gerade sind (TSM meldet je ID: eine neue Registrierung kann eine ältere verdecken,
dann kommt `updated` statt `registered`; darum Abgleich statt Ereignis-Inhalt). Gibt ein anderes
Bündel denselben Schlüssel, tritt es an die Stelle des gegangenen. Danach prüft der Server die
deployten Engine-Modelle: ein laufendes, dem jetzt ein Handler, Connector oder eine Sprache fehlt,
wird angehalten, bleibt deployt und zeigt den Prüffehler (`GET /api/flows`: `running: false`,
`error`); kommt das Bündel wieder, startet es von selbst. Ein Modell, das ein fehlendes Bündel
braucht, ist beim Deploy ein Prüffehler und startet nicht. `LoadedBundles.stop(id)` und
`start(id | manifest, container?)` halten Bündel an bzw. starten sie (Test mit einem Schein-Bündel:
`packages/server/test/bundles.test.ts`). Ohne TSM (`plain`) gibt es das nicht.

**Installierte Bündel** (Bündel-Shop, `bundle-store.md` §10): außer den eingebauten lädt der Server Bündel aus
signierten Repositories zur Laufzeit (`/data/bundles/<id>/<version>/`: `server.js`, `editor.js`, `model/*.ecore`, je
eine ESM-Datei). Er startet sie mit `LoadedBundles.start(manifest)` wie oben; ihre Imports der gemeinsamen Bibliotheken
(`@ddsr-flow/engine-spi`, `@ddsr-flow/engine`, `@ddsr-flow/model`, `@ddsr-flow/catalog`, `@emfts/core`) löst ein
Resolve-Hook (`module.registerHooks`) auf die Instanzen des Servers auf. Ihre EPackages meldet er vor dem Start an.
`GET /api/bundles` nennt für sie `editor` als Datei des Servers mit `editorSha256`; der Editor prüft die Bytes, lädt
sie über eine Blob-URL und gibt ihnen seine Bibliotheken über das TSM-Laufzeitobjekt (`__tsm__.require`).

TSM kommt von npm (`@eclipse-daanse/tsm` 0.1.0-next.1). Der Server lädt alle neun Bündel
(`SERVER_BUNDLES` in `packages/server/src/bundles.ts`, Reihenfolge wie in der Tabelle oben); jedes hat
`tsm.json` und `dist/tsm.js`. Der LOCAL-Transport der Signale gehört einer Registry: Engines mit
derselben Registry teilen ihn.

**Java (Fennec, OSGi):** jede Schnittstelle von §3 ist ein Dienst (Declarative Services) unter dem
Namen der Dienst-ID, mit den Eigenschaften `key` und `bundle`. Die Engine bindet die Dienste
dynamisch (mehrfach, `key` als Filter). Ein Bündel = ein OSGi-Bundle mit dem EPackage seiner Klassen
und seinen Handlern. Konformität: dieselben Fälle (Modell + Skript der Quelle + erwartete Spur).

## 7. Grenzen und offene Punkte

- Viele-wertige Parameter und Ergebnisse von EOperations (`compile(elements[])`, `outgoing()`)
  erzeugt `emfts-codegen` als Einzelwert (Ticket C5 in `tickets-emfts-codegen.md`); maßgeblich ist das
  Ecore (`upperBound="-1"`).
- `SignalTransport` zwischen Engines (DDSR-Messaging) und die Auswahl je Signal über
  `flowbind:SignalBinding` fehlen noch; heute gilt immer LOCAL.
