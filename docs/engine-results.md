# Engine – Kern der Modellwelt (2026-11-17)

Umsetzung von Entscheidung 8 (Markus, 17.11.): eine **eigene Engine** führt Instanzquellen und
Instanz-Boxen aus, nicht Node-RED. Vertrag: `models-and-instances.md` Abschnitte 4, 5, 7, 9.

## Was steht

| Teil | Inhalt |
|---|---|
| Metamodell | `flow:InstanceSource` (abstrakt, `classifier`), `flow:InstanceBox` (`SubProcess`: `classifier`, `selector` als `FormalExpression` OCL/JavaScript/Glob, `callTimeout`), `ddsr:DdsrInstanceSource` (`broker`, `pollInterval`). `classifier` ist ein Katalogverweis (`ddsr://contracts#Vertrag`, später auch `nsURI#//Klasse`). Code neu erzeugt (`pnpm generate`), `DdsrInstance` unverändert |
| `packages/engine` (`@ddsr-flow/engine`, nur Node) | `Engine.deploy(defs, name)` / `undeploy(name)`, mehrere Modelle zugleich, `status()`, Ereignisse (`onEvent`). Je Box und passender Instanz eine **Aktivierung** mit eigenem `AbortSignal` |
| Aufrufe | asynchron mit Lieferart **ONCE** (Ergebnis oder Fehler, Zeitlimit), **STREAM** (Werte bis Ende/Abbruch, mit Gegendruck), **BROADCAST** (geteilter Strom, ohne Gegendruck; seit 18.11.), **NONE** (senden). DDSR: `VALUE`/`PROMISE` → ONCE, `STREAM` → STREAM, `BROADCAST` → BROADCAST |
| Elemente in der Box | Start (einmal je Aktivierung, Wert = Instanz), Operations-Eingang (Aufruf; ein Parameter: der Wert, mehrere: Objekt oder je `services:Parameter`), Operations-Ausgang (Ergebnis, Stromwert, Attribut, deklarierte Exception), `ExclusiveGateway` (OCL/JS), Warten (`timeDuration`), `ScriptTask` (OCL/JS), Ende |
| Exception-Ausgang | `BoundaryEvent` + `ErrorEventDefinition` an der Box (`errorCode` leer = alle, sonst Art oder Exception-Name). Arten: `call`, `timeout`, `declared`, `stream`, `script`, `selector`. Ohne Ausgang: Ereignis `unhandled` |
| Strenge Typen | `validate(defs, { types })`: Typ am Draht aus dem Ausgang (Rückgabetyp, Klasse beim Start, Weiche/Warten reichen durch, Skript = beliebig) gegen Parametertyp; kein impliziter Cast. Quelle → Box nur bei gleicher Klasse. `oracleFromCatalog(catalogModel(...))` |
| DDSR-Quelle | `DdsrConnector` über `FlowClient`: Anfangsbestand aus dem Katalog, dann Registry-Ereignisse (MQTT/SSE; ohne: Katalog alle `pollInterval`); Abgleich per Vergleich, `UNREGISTERING`/`RETIRED` entfernen sofort |
| Server | Modelle mit Instanzquelle/Box gehen an die Engine (Typprüfung mit den Katalogen ihrer Broker), alle anderen wie bisher an Node-RED. `GET /api/engine`: Boxen, aktive Instanzen, letzte Ereignisse. `preview` → 409 für Engine-Modelle |
| `messaging/testing` | `startVirtualPlug({ prefix })`: anderer Präfix der Implementierungs-ID (`plug:c`) |

Selektor: `self` ist die Instanz als JSON (`id`, `name` = Implementierungs-ID, `label`,
`provider`, `contracts`, `properties`); `name.startsWith('vplug')` geht in OCL.

Tests: **156 grün** (main vorher 139): 13 Engine-Unit-Tests mit Fake-Quelle, 1 Live-Abnahme,
1 Server-Test, Metamodell-Tests. Live-Tests werden ohne lokalen Stack übersprungen.

## Abnahme (live, lokal)

Beispielmodell `packages/engine/test/fixtures/virtual-plug-box.xmi`: Box „VirtualPlug“,
`changes` → Weiche (`self = true`) → 1 s → Skript `false` → `setOn`. Drei Steckdosen; damit die
`vplug:accept` des Hauptservers nicht geschaltet wird, tragen die IDs ein Lauf-Kennzeichen
(`vplug:e<pid>a`, `vplug:e<pid>b`, `plug:e<pid>c`, Selektor `name.startsWith('vplug:e<pid>')`).

| Schritt | Ergebnis | Zeit |
|---|---|---|
| Deploy → `changes` von a und b abonniert | 2 Aktivierungen, c nicht ausgewählt | 815 ms |
| a, b, c ein | a und b aus, c bleibt an (1,5 s geprüft) | 1065 ms |
| `vplug:…d` zur Laufzeit angemeldet | gefunden, abonniert | 77 ms |
| d ein | d aus | 1043 ms |
| a ein, während des Wartens abgemeldet | Aktivierung endet, Timer abgebrochen, kein Aufruf, keine Exception | 30 ms |

Dazu über den Server auf `:1891` (eigene Instanz): Modell abgelegt (keine Probleme, Typen aus
dem lokalen Katalog), deployt (`engine: true`), Steckdose nach **1033–1043 ms** aus.

## Entwurf 2 (Markus, 17.11.): Box als Komponente

Vertrag: `models-and-instances.md` Abschnitt 5 (Entwurf 2). Was sich gegenüber oben ändert:

- **Metamodell:** `flow:InstanceBox` ist eine `Activity` (kein `SubProcess`, kein Inhalt) mit
  `classifier`, `selector`, `callTimeout` und den gewählten Anschlüssen `inputs`/`outputs`
  (`flow:InstancePort`: `operation`, später `feature` für Attribute). `Activity`, damit der
  Exception-Ausgang ein BPMN-`BoundaryEvent` bleibt. Details `metamodel.md`.
- **Logik außen:** Weiche, Warten, Skript, Ende laufen auf Prozessebene **je Token**. Drähte an der
  Box: `targetElement` = Operation (Aufruf, nur gewählte Eingänge), `sourceElement` = Operation
  (Ergebnis oder gepushte Werte, nur gewählte Ausgänge), ohne `targetElement` von einer Quelle =
  „Instanzen“. Kein Start-Ereignis je Aktivierung mehr.
- **Herkunft im Token:** jedes Token trägt die Boxen und Instanzen, aus denen es kam (nicht
  modelliert). Am Eingang einer Box: Token mit Herkunft in dieser Box → nur diese Instanz; sonst
  (Wert von außen) → **alle** Instanzen, die der Selektor gerade wählt. Ergebnisse und Werte
  einer Instanz tragen sie als Herkunft weiter.
- **Abbruch:** das Signal eines Tokens bricht ab, wenn eine seiner Herkunfts-Instanzen geht oder
  nicht mehr passt (Timer, offene Aufrufe, Ströme), ohne Fehler.
- **Exception-Ausgang:** Fehler eines Aufrufs gehen an die Box dieses Aufrufs, Fehler außen (Skript,
  Bedingung) an die Box, aus der das Token zuletzt kam; ohne Ausgang: `unhandled`.
- **Start-Ereignisse** auf Prozessebene: ohne Definition einmal nach dem Deploy (nach dem
  Anfangsbestand der Quellen), mit Timer `timeDuration` einmal danach, `timeCycle` `R[n]/<Dauer>`
  wiederholt (seit 25.11. auch zu Uhrzeiten: Abschnitt „Uhrzeit-Timer“). Damit kommt ein „Wert von außen“ in die Box.
- Gepushte Ausgänge, die kein Draht aufruft, öffnet jede Aktivierung beim Start (wie bisher).
- Lieferarten ONCE/STREAM/NONE, Zeitlimit je Box und strenge Typen bleiben; die Typprüfung läuft
  jetzt über alle Drähte des Prozesses (auch Box → Box).

Tests: **168 grün** (vorher 162). Neu: Routing-Tests mit Fake-Quelle (Wert von außen → alle
ausgewählten, Ergebnis je Instanz nur zurück an sie; Timer-Start trifft die zu dem Zeitpunkt
ausgewählten; Instanz passt nicht mehr → ihr Ablauf endet ohne Fehler, die andere läuft weiter;
Drähte an nicht gewählten Anschlüssen werden abgelehnt).

**Abnahme live (Engine-Test gegen den lokalen Stack, IDs mit Lauf-Kennzeichen):**

| Schritt | Ergebnis | Zeit |
|---|---|---|
| Deploy → `changes` von a und b abonniert | 2 Aktivierungen, c nicht ausgewählt | 748 ms |
| nur a ein | a aus, kein Aufruf an b, b bleibt aus | 1062 ms |
| a, b, c ein | a und b aus, c bleibt an | 1022 ms |
| d zur Laufzeit angemeldet → abonniert | d gefunden | 79 ms |
| d ein | d aus | 1052 ms |
| a ein, während des Wartens abgemeldet | Ablauf endet, kein Aufruf, keine Exception | 39 ms |
| Wert von außen (Start + 0,5 s → `true` → `setOn`) | b und d an, c nicht | 575 ms ab Deploy |
| danach | b und d je durch ihren eigenen Ablauf aus | 1059 ms |

Browser-Prüfung mit dem von Hand gebauten Modell: `editor-boxes.md`.

## Log-Knoten und Ereignisstrom (17.11.)

- **`flow:LogTask`** (Palette „Ablauf“ → „Log“): schreibt je Token ein Engine-Ereignis `log`
  (Level, Knoten, Herkunft Box/Instanz/Operation, Wert als JSON – über 4096 Zeichen gekürzt –,
  Nachricht aus optionalem OCL-/JS-Ausdruck) und reicht das Token unverändert weiter; Typ des
  Ausgangs = Typ des Eingangs. Details `metamodel.md`, Abschnitt „Log-Knoten“.
- **`GET /api/engine/events`** (SSE): Engine-Ereignisse live, Filter `?deployment=&type=`
  (Typen mit Komma). Jedes Ereignis hat eine `id` (Folgenummer); beim Verbinden kommen die
  gepufferten (max. 500), nach `Last-Event-ID` nur neuere. `event: status` trägt die Boxen mit
  ihren aktiven Instanzen (beim Verbinden und wenn sie sich ändern) und `boot` (Neustart des
  Servers). `GET /api/engine` bleibt.
- Server-Konsole: eine Zeile je Log-Eintrag, z. B. `log WARN  log-z/box-1 [vplug-z:a] Log: Steckdose vplug-z:a an`.
- Editor: Knopf „Log“ in der Werkzeugleiste blendet unten das Log ein (Zeit, Level, Knoten,
  Instanz, Nachricht, Wert zum Aufklappen; Filter Level ab / Instanz; „leeren“; Klick wählt den
  Log-Knoten). „n aktiv“ an den Boxen kommt jetzt aus demselben Strom statt aus der Abfrage alle 1,5 s.
- Live geprüft (lokaler Stack, virtuelle Steckdose `vplug-z:a`): Box VirtualPlug
  (`name.startsWith('vplug-z')`) → changes → Log → Weiche → 1 s → aus → setOn; Einschalten
  erzeugt die Einträge `true`/`false` mit Instanz `vplug-z:a`, die Steckdose geht nach 1 s aus.
- Offen: Node-RED-Transformation kennt den Log-Knoten nicht; die Auswahlfelder für Enums im
  Inspektor zeigen den gesetzten Wert nicht an (betrifft alle Enums, auch Broker).

## Manueller Start „Auslösen“ und Deployments über Neustarts (17.11.)

- **Metamodell:** `StartEvent` + `flow:ManualEventDefinition` (Wert als Literal/OCL/JavaScript,
  Typ primitiv oder Klasse, optional `timeCycle`), Details `metamodel.md`.
- **Engine:** `Engine.trigger(deployment, element)` → Token-ID (`<deployment>/<element>#n`), Ereignis
  `triggered` (Wert, Token). Fehler als `TriggerError`: `not-deployed`, `no-element`, `not-manual`,
  `value` (Wert passt nicht zum Typ). Beim Deploy feuert ein manueller Start nicht; mit `timeCycle`
  wiederholt er wie der Timer-Start. Der Token kommt von außen: an einer Box alle ausgewählten Instanzen.
  Code in `engine/src/manual.ts`, in `engine.ts` nur die Anbindung.
- **Server:** `POST /api/engine/:deployment/trigger/:element` → 200 `{ token }`, 404 (nicht deployt,
  kein solches Element), 409 (kein manueller Start), 422 (Wert passt nicht); Konsolenzeile `triggered …`.
- **Editor:** Palette „Ereignisse“ → „Auslösen“ (`true : boolean`); Knopf ▶ links am Knoten wie beim
  Inject-Knoten von Node-RED, nur aktiv, wenn die Engine das Modell ausführt (sonst grau, Grund im
  Tooltip); Klick → kurzes Aufleuchten, Statuszeile „ausgelöst: … (Token)“. Inspektor: Typ (primitiv
  oder Klassen der Modellquellen), Wert (Wert/OCL/JavaScript), Wiederholen, Knopf „▶ auslösen“. Die
  Typ-Pille am Draht zeigt den deklarierten Typ.
- **Befund Neustart (behoben):** Deployments standen in einer Liste `deployed.json`. Startete ein
  Engine-Modell beim Hochfahren nicht, nahm der Server es aus der Liste im Speicher; der nächste
  Deploy/Undeploy schrieb die verkürzte Liste. Zwei Server auf demselben Datenverzeichnis
  überschreiben sich eine solche Liste gegenseitig. Jetzt liegt der Zustand **neben dem Modell**
  (`flows/<name>.deployed.json`); nur Deploy, Undeploy und Löschen ändern ihn; `deployed.json` wird
  beim Start übernommen. Ein Engine-Modell, das nicht startet, bleibt deployt, `GET /api/flows` meldet
  `running: false` und `error`, der Server versucht es erneut (5 s, verdoppelt bis 1 min).
- **Befund Enum-Felder (behoben):** der Standard-Editor von `@emfts/vue-registry` vergleicht den Wert
  mit der Nummer des Literals (`getValue()`), das generierte Modell hält aber den Namen (`'WARN'`).
  Eigener `EnumSelect.vue` (für alle Enums registriert, `main.ts`) arbeitet mit dem Namen (`forms.ts`).
- Tests: Engine (Modell, Typen, Auslösen, Fehlerarten, Wiederholen), Server (Endpunkt, Neustart,
  Modell startet nicht, Übernahme von `deployed.json`), Editor (Palette, Typen, Klasse, Enums).
- **Live** (eigener Server `:1895`, Vite `:5195`, `vplug-t:a`, `vplug-t:b`): Box VirtualPlug
  (`name.startsWith('vplug-t')`), Auslösen `true` → `setOn`, Ergebnis → Log. Vor dem Deploy Knopf grau;
  nach dem Deploy „2 aktiv“, Klick auf ▶ → beide Steckdosen an (Log `Ergebnis: true` je Instanz).
  Server beendet und neu gestartet: Modell weiter deployt und läuft; erneut ausgelöst → beide an.
  Inspektor zeigt `level = WARN`, Broker `transport = MESSAGING`, `events = MQTT`.

## Filter, Box-Zeilen, Palette (17.11.)

- **Filter** `flow:FilterTask` (Details `metamodel.md`, Abschnitt „Filter“): Bedingung wahr → Token
  weiter, sonst Ende mit Ereignis `filtered`. Prüfung: Bedingung fehlt/leer/fremde Sprache, mehr als
  ein Ausgang. Typ des Ausgangs = Typ des Eingangs.
- Beispiel `docs/examples/matter-plug-auto-off.xmi` nutzt jetzt den Filter `an?` (`self.onOff = true`)
  statt der Weiche (nicht deployt; ein Test prüft es gegen die Engine).
- Die Liste der Node-RED-Typen, die Engine-Modelle nicht nutzen können (`RED_UNSUPPORTED`, `RED_OWN`),
  liegt jetzt in der Engine (`engine/src/red.ts`); Server und Editor-Palette nutzen dieselbe Liste.

## Drähte: Parallelität, Zeit, Join, Strom-Ende (18.11.)

Umsetzung der Schritte 1–5 aus `wires-and-messaging.md` §6 mit den Entscheidungen §7.

| Teil | Semantik |
|---|---|
| Aufrufe in eine Box | **Postfach je (Eingang, Instanz).** `InstanceBox.concurrency` (Vorgabe **SERIAL**), je Eingang `InstancePort.concurrency` (Vorgabe INHERIT = wie die Box). SERIAL: ein Aufruf zugleich, die anderen warten in Reihenfolge. PARALLEL: alle sofort (bisheriges Verhalten). LATEST: höchstens einer wartet, ein neuer ersetzt ihn. DROP_WHILE_BUSY: verwerfen, solange ein Aufruf läuft. Ein Aufruf ist fertig bei Ergebnis/Fehler/Zeitlimit (ONCE), wenn der Strom offen ist (STREAM/BROADCAST), wenn gesendet (NONE). **Alte Modelle laufen jetzt seriell je Instanz** (Entscheidung 1) |
| Warten | `IntermediateCatchEvent.timerMode` je Schlüssel (= Instanz des Tokens): DELAY (Vorgabe, jeder für sich), RESTART (Entprellen: der neue startet neu, der alte endet `replaced`), KEEP_FIRST (der wartende bleibt, neue enden `dropped`) |
| Drosseln | `CatchEvent.throttle` (ISO-8601) wird jetzt ausgeführt: je Schlüssel höchstens ein Token je Zeitraum (der erste geht durch), die anderen enden `dropped`. Ein Warten ohne Timer und mit `throttle` ist ein reiner Drossel-Knoten |
| `ParallelGateway` | Ein Eingang: Fork (Kopie je Ausgang). Mehrere Eingänge: **Join**, Barriere je Schlüssel, ein Token je Eingang; weiter geht ein Token mit der Liste der Werte in der Reihenfolge der Eingänge (Ereignis `joined`, die anderen enden `joined`). `ParallelGateway.timeout`: nicht vollständig → Fehler Art `timeout` an den Exception-Ausgang der Box, aus der der Token kam |
| Join „neuester je Eingang“ | `ParallelGateway.joinMode = LATEST` (Vorgabe `BARRIER`): je Schlüssel gilt der neueste Wert jedes Eingangs (combine latest). Hatte jeder Eingang einmal einen Wert, geht **jeder neue Wert** weiter, als Liste der neuesten Werte in der Reihenfolge der Eingänge (Ereignis `joined`); vorher endet das Token `joined` (sein Wert bleibt). Die Werte eines Schlüssels gehen, wenn die Instanz seines ersten Tokens geht. `timeout` gilt hier nicht (Warnung) |
| Ereignis-Weiche | `EventBasedGateway`: danach nur `IntermediateCatchEvent` mit einem Timer (`timeDuration`) oder einem Signal (Nachrichten: noch nicht, Prüffehler), ohne Drosseln/Zeitart, je Ereignis nur der Draht von der Weiche; mindestens zwei Zweige. Je Token wartet die Weiche auf alle Zweige; das erste Ereignis gewinnt: das Token geht über dessen Draht und aus dem Ereignis weiter (`timer-fired` bzw. `signal-caught` mit dem Wert des Signals), die anderen Wartezeiten enden (kein Ereignis). Signale nur derselben Instanz (Korrelation wie bei „Auf Signal warten“); geht die Instanz, endet das Token `aborted` |
| Sammeln | `AggregateTask` (`key`, `size`, `timeout`): ein Fenster je Schlüssel (leer: die Instanz; sonst der Wert des Ausdrucks `key`); der erste Wert öffnet es. Fertig bei `size` Werten oder nach `timeout` ab dem ersten Wert, was zuerst kommt; dann geht das letzte Token mit der Liste der Werte weiter (Ereignis `joined`, die anderen enden `joined`). Ein leeres Fenster (Tokens abgebrochen) gibt nichts. Ohne `size` und `timeout`: Prüffehler |
| Frist an der Box | `BoundaryEvent` + `TimerEventDefinition` (`timeDuration`) an der Box: ist ein Aufruf nicht rechtzeitig fertig, geht der Token aus diesem Ausgang; mit `cancelActivity` (Vorgabe) endet der Aufruf ohne Fehler. Editor: „⏱ Frist hinzufügen“ im Box-Inspektor, gezeichnet am unteren Rand rechts vom Exception-Ausgang, Inspektor mit Dauer und „Aufruf abbrechen“ |
| Node-RED STREAM | jede Antwort ist ein eigenes Token (`DeploymentContext.fork`, Live-Ansicht); das Token des Aufrufs wartet am Knoten und endet `aborted` beim Zurückziehen |
| Strom-Ende | Ereignis `stream-ended` mit Grund `completed`, `failed`, `declared:<code>`, `cancelled`; ein gescheitertes Ende geht zusätzlich an den Exception-Ausgang (Art `stream`) |
| Gegendruck | STREAM: höchstens `streamWindow` (Vorgabe 16) Tokens eines Stroms laufen zugleich; darüber nimmt die Engine den nächsten Wert erst an, wenn einer endet. `messaging.ts subscribe` holt den nächsten Wert erst danach – die DDSR-Session gibt Credit nur für genommene Werte (`@ddsr/transport-mqtt` `took()`), so bremst die Engine den Anbieter. Der TS-Client erlaubt keinen eigenen Credit-Wert; wirksam ist der Puffer der Session |
| BROADCAST | eigene Lieferart (Entscheidung 8): geteilter Strom ohne Gegendruck; die Engine nimmt jeden Wert sofort an. Editor: Port `changes ⇉ boolean` |
| Live-Ansicht | `token-ended` hat neue Gründe `replaced`, `dropped`, `joined`; neue Ereignisse `dropped` (mit `reason`), `joined`, `stream-ended`. Zähler am Knoten: ⤼ (verworfen/ersetzt), ⋈ (zusammengeführt) |
| Uhr | `Clock` (`engine/src/clock.ts`): `realClock`, `VirtualClock` (`advance`, `advanceTo`). Timer, Zeitlimits, Zeit-Starts und `at` der Ereignisse laufen über `EngineOptions.clock` |
| Editor | Palette „Entprellen“ (RESTART, 1 s), „Drosseln“ (throttle 5 s), „Parallel / Zusammenführen“, „Ereignis-Weiche“, „Sammeln“ (10 Werte / 5 s); Inspektor zeigt die Literale deutsch („erster bleibt, neue verwerfen (KEEP_FIRST)“), Art des Zusammenführens, Anzahl und Zeitlimit |
| Prüftexte | Meldungen der Kern-Handler, der manuellen Starts und von `validate.ts` sind deutsch (gleiche Bedeutung; „Cast nötig“ bleibt der Anfang, den der Editor liest). Laufzeit-Fehler (Cast, Codec) bleiben englisch |

Beispiel `docs/examples/matter-plug-auto-off.xmi`: das Warten `5 s` steht auf **KEEP_FIRST**. Abfrage
alle 2 s → `an?` → 5 s → `off` gibt in virtueller Zeit **genau ein** `off` je Einschalten (Test
`engine/test/semantics.test.ts`); mit DELAY waren es mehrere. Entprellen (RESTART) passt hier nicht:
die Abfrage startet den Timer alle 2 s neu, er läuft nie ab. Entprellen gehört zu einem Änderungsstrom.

### Konformitätsformat (erster Stand)

`engine/test/conformance.ts`: `runScenario({ xmi, setup, steps, until, types })` – Modell, Skript der
Instanzquelle (Instanzen, Antworten, Stromwerte zu virtuellen Zeiten) und die erwartete Spur. Eine
Zeile je Engine-Ereignis, stabil:

```
<ms> <type> [box=<id>] [inst=<id>] [el=<id>] [op=<name>] [reason=<grund>] [value=<JSON>]
```

`ms` = virtuelle Zeit ab Deploy. Token-IDs und Texte (`message`) gehören nicht dazu. Vorgabe: alle
Typen außer `token-moved`, `deployed`, `undeployed`. Fälle: `conformance.test.ts`,
`semantics.test.ts`, `operators.test.ts` (Ereignis-Weiche, Join LATEST, Sammeln). Das EMF-konforme `trace.ecore` folgt später mit derselben Form.

## Uhrzeit-Timer (25.11.)

`packages/engine/src/schedule.ts` (ohne Bibliothek; Zonen-Rechnung mit `Intl.DateTimeFormat`, läuft auch im Editor).

| Feld | Form | Start-Ereignis | Warten (`IntermediateCatchEvent`) |
|---|---|---|---|
| `timeDuration` | `PT5S` | einmal nach der Dauer | wartet die Dauer (wie bisher) |
| `timeCycle` | `R[n]/<Dauer>` | wiederholt ab dem Deploy (wie bisher) | Prüffehler |
| `timeCycle` | Cron `Minute Stunde Tag Monat Wochentag` | zu jeder passenden Zeit | bis zur nächsten passenden Zeit |
| `timeCycle` | `R[n]/<Datum-Zeit>/<Dauer>` | ab dem Startdatum, n-mal insgesamt | bis zum nächsten Termin |
| `timeDate` | `2026-11-25T22:00` | einmal | bis zu dieser Zeit (vorbei: sofort weiter) |

- **Cron:** 5 Felder; `*`, Listen `1,3`, Bereiche `1-5`, Schritte `*/15`, `5/20`; Wochentag 0–7 (0 und 7 = Sonntag)
  oder `MON..SUN`, Monat auch `JAN..DEC`; `@daily`, `@hourly` usw. Sind Tag und Wochentag beide gesetzt, reicht einer
  (wie cron). Ein Cron, der in 5 Jahren nie passt (`0 0 31 2 *`), ist ein Prüffehler. Ein Text mit mehr als einem
  Feld gilt als Cron, sonst als ISO 8601.
- **Zeitzone:** Cron und Datum-Zeit ohne Versatz gelten in `EngineOptions.timeZone`, sonst Umgebungsvariable
  `DDSR_FLOW_TZ`, sonst `Europe/Berlin` (der Container läuft in UTC). Je Element: Präfix `CRON_TZ=<Zone> ` vor dem
  Cron (das Metamodell hat kein Feld dafür). Datum-Zeit mit `Z` oder `+01:00` gilt wie geschrieben.
- **Sommerzeit:** eine Zeit, die es am Umstelltag nicht gibt (29.03.2026 02:30), feuert zur ersten gültigen Zeit
  danach (03:00); eine Zeit, die es zweimal gibt (25.10.2026 02:30), feuert einmal (beim ersten Mal).
  `R/<Datum-Zeit>/P1D` ohne Versatz zählt ganze Tage auf der Wanduhr (22:00 bleibt 22:00).
- **Lange Wartezeiten:** die Engine rechnet die nächste Zeit und wartet in Schritten von höchstens 60 s
  (`calls.ts` `sleepUntil`, `timerAt`); nach jedem Schritt schaut sie wieder auf die Uhr (Grenze von `setTimeout`
  ca. 24,8 Tage, Uhrsprung nach NTP). Endet die Wartezeit eines Start-Timers mehr als 2 min zu spät (die Uhr ist
  gesprungen), fällt diese Zeit aus und die nächste wird geplant. Nach einem Neustart oder neuen Deploy plant der
  Start die nächste Zeit; verpasste Zeiten werden nicht nachgeholt.
- **Prüfung:** falscher Cron, falsches Datum, falsche Zeitzone → Fehler am Element, z. B.
  `Cron "0 25 * * *": the hour "25" is not valid (0–23)`.
- Modelle mit Uhrzeit-Timer laufen in der Engine (`usesEngine`), nicht in Node-RED (m2t kennt nur `R/PTnM`).
- **Editor:** Palette „Start (time of day)“ (`0 22 * * *`) und „Wait until“ (Gruppe Events). Inspektor
  „Timer“ (`TimerPanel.vue`, `timer.ts`): Uhrzeit HH:MM und Wochentage (schreiben den Cron), Feld „Advanced“ für
  jeden Wert (Datum → `timeDate`, `P…` → `timeDuration`, sonst `timeCycle`), Vorschau „next:“ mit den nächsten
  3 Zeiten. Auf der Fläche `⏰ 06:30 Mo–Fr`. Der Editor kennt `DDSR_FLOW_TZ` nicht: Vorschau in `Europe/Berlin`
  (oder der `CRON_TZ` des Crons).
- Tests: `engine/test/schedule.test.ts` (Cron, Umstelltage, ISO mit Start, `timeDate`), `engine/test/clock-timers.test.ts`
  (Engine in virtueller Zeit, Uhrsprung, Prüfung), `editor/test/timer.test.ts` (Formular ↔ Cron, Text, Vorschau).

## Befunde

- Der Katalog kann einem Registry-Ereignis nachlaufen: die Quelle liest nach jedem Ereignis
  sofort und noch einmal nach 0,5 s und 2 s.
- DDSR kennt keine Lieferart ohne Antwort; NONE ist für Node-RED-Stücke gedacht.
- Ein abgebrochener Aufruf läuft beim Anbieter weiter; die Engine verwirft nur die Antwort.

## Offen

- ~~Editor: Box mit Selektor-Badge, Ports an Operationen, Exception-Ausgang am Rand, Quelle~~ → `editor-boxes.md`.
- Serialisierer/Cast und Node-RED-Adapter; Unterklassen bei der Klassenprüfung (`EClass`).
- Attribut-Typen am Draht (braucht die Pakete der Ergebnisklassen), Anbieter-Seite in der Engine.
- `ddsr:DdsrInstance` beim Öffnen in Box + Quelle umwandeln; Beispiele auf die Engine umziehen.
