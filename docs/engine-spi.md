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
| Kern der TS-Engine | `packages/engine` (Token, Routing, Boxen, Postfächer, Timer, Join, Signale, Prüfung) |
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
hat einen `ElementHandler`, registriert unter dem Schlüssel `nsURI#Name` ihrer EClass. Die Klassen
der Kerns (`flow.ecore`: Gateways, Ereignisse, Skript, Log, Filter, Serialisieren, Cast, Box) haben
eingebaute Handler (`packages/engine/src/core-handlers.ts`). Eine Klasse ohne Handler (auch über
ihre Oberklassen) ist ein **Prüffehler**, kein Absturz:

> `RedTask führt die Engine nicht aus: kein Handler für http://eclipse.org/fennec/flow/red/1.0#RedTask registriert (fehlt ein Bundle?)`

Was nur der Kern kann und deshalb nicht in Handlern steckt: Token und ihre Herkunft (Box, Instanz),
das Routing an Box-Eingängen (von außen: alle gewählten Instanzen; aus einer Instanz: nur diese),
die Postfächer je (Eingang, Instanz) mit `concurrency`, Timer-Modi und Drosseln, Join-Barrieren,
Fristen an Boxen, Exception-Ausgang, Signale, Live-Ereignisse. Die Kern-Handler für Box, Warten,
Join, Log und Signale rufen diese Teile über eine interne Schnittstelle (`CoreHost`) auf; ein Bündel
bekommt nur den `DeploymentContext`.

## 2. Dienste und Dienst-IDs

Ein Bündel registriert Dienste unter festen IDs (TS: `SERVICE` in `spi.ts`; OSGi: Dienstname). In
TSM und OSGi trägt jeder Dienst die Eigenschaften `bundle` und `key` (`classKey`, `uri` oder
`format`), damit ein Filter einen wählen kann: `(key=http://…/red/1.0#RedTask)`.

| Dienst-ID | Schnittstelle (`engine.ecore`) | Schlüssel | Kern bringt mit |
|---|---|---|---|
| `flow.engine.ElementHandler` | `ElementHandler` → `ElementRuntime` | `classKey` = `nsURI#Name` | alle Klassen von `flow.ecore`, die die Engine ausführt |
| `flow.engine.InstanceSourceConnector` | `InstanceSourceConnector` → `Connector` | `classKey` | – (DDSR ist ein Bündel) |
| `flow.engine.ExpressionLanguage` | `ExpressionLanguage` → `CompiledExpression` | `uri` | OCL, JavaScript, Glob |
| `flow.engine.Codec` | `Codec` | `format` | JSON, XMI |
| `flow.engine.ValidationRule` | `ValidationRule` | `classKey` oder `*` | – |
| `flow.engine.SignalTransport` | `SignalTransport` | – | LOCAL (in einer Engine) |
| `flow.red.adapter` | (Bündel Node-RED) `RedAdapter` | – | der Server (eingebettetes Node-RED) |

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
| `fail(Token, Failure)` | der Fehler geht an den Exception-Ausgang der Box, aus der das Token zuletzt kam; ohne einen: `unhandled`, Token endet mit `error` |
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

Eingebaut: OCL `http://www.omg.org/spec/OCL` (auch ohne Angabe), JavaScript
`http://ecma-international.org/ecma-262`, Glob `http://eclipse.org/fennec/flow/glob` (nur
Selektor). **Erweiterungspunkt** für QVT (`http://www.omg.org/spec/QVT`) und Python
(`https://www.python.org`): ein Bündel registriert die Sprache unter der URI; bis dahin ist jede
Verwendung ein Prüffehler:

> `script format: Ausdruckssprache „http://www.omg.org/spec/QVT“ ist in der Engine nicht registriert (fehlt ein Bundle?)`

Eine Sprache, die eine Rolle nicht kann: `selector: Glob ist als Wert nicht erlaubt`. Der Wert
eines Auslösers als Literal (`http://eclipse.org/fennec/flow/literal`) ist keine Sprache, sondern
Teil des Kerns.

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
registriert und für die Rolle erlaubt, Syntax), `language(uri)`, `bindings(element)`.

Den Rahmen der Prüfung behält der Kern: eindeutige IDs, Drähte im selben Prozess, Ports der Boxen,
strenge Typen der Drähte (mit `TypeOracle` aus dem Katalog), Schleifen-Warnung. Die Meldungen der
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
`Triggered.name`, `SignalThrown.name`, `SignalCaught.name`. `Trace` hält eine Folge. `toTrace(events)`
(TS) baut sie; die Konformitätsfälle vergleichen die Folge in virtueller Zeit
(`packages/engine/test/conformance.ts`: Zeile je Ereignis, Token-IDs und Texte ohne Bedeutung).

## 6. Bündel

Ein Bündel ist ein Paket mit einem `EngineBundle { id, version, register(sink) }`. `register` gibt
seine Dienste an eine Senke (`ServiceSink.register(id, dienst)`): die Registry der Engine direkt,
oder eine TSM- bzw. OSGi-Dienst-Registry.

| Bündel | Dienste | braucht |
|---|---|---|
| `@ddsr-flow/engine-ddsr` | `InstanceSourceConnector` für `ddsr:DdsrInstanceSource` | Broker aus der Bindung (`brokerOf`, die einzige Stelle) |
| `@ddsr-flow/engine-red` | `ElementHandler` für `red:RedTask` | Dienst `flow.red.adapter` (zum Deploy) |

Die DDSR-Prüfung (`@ddsr-flow/engine-ddsr/validation`) hat keinen Transport und läuft im Browser;
der Editor prüft mit Kern + Prüfteil DDSR + Node-RED (`packages/editor/src/engine-registry.ts`).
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

TSM ist heute als `link:` auf `~/dev2/EMFTs/tsm` (gebautes `dist`) eingebunden; für andere Rechner
braucht es ein veröffentlichtes Paket oder ein Tarball in `vendor/`.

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
