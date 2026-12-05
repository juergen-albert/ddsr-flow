# ddsr-flow – Stand und Übergabe (2026-11-17)

Zusammenstellung für den neuen Koordinator. Quellen: Git-Verlauf (30 Commits, 16.11.),
`docs/*`, Startsitzung im Home-Verzeichnis (Konzept, Start des ersten Koordinators).
Das Transkript des ersten Koordinators (`ddsr-flow-koordinator`, Sitzung `86e88273…`) ist
nicht mehr vorhanden; nur seine Commits und Dokumente sind übrig.

## 1. Herkunft

- 16.11. 07:47: Markus wählt **Variante 3** (eigenes Flow-Modell + Editor auf EMF/EMFTs,
  DDSR-Entitäten als Knoten, Ausführung durch eingebettetes Node-RED). Konzept `concept.md`,
  Auftrag `coordinator-brief.md`.
- 16.11. 08:52: erster Koordinator startet in eigenem CLI. Er arbeitet Phase 0–5 und danach
  den Editor bis 20:23 ab. Danach keine Aktivität mehr.
- 17.11.: neuer Koordinator (diese Übergabe), Startskript `dev/coordinator.sh`.

## 2. Was erledigt ist

| Phase | Ergebnis | Bericht |
|---|---|---|
| 0 Klärung & Spike | eingebettetes Node-RED gegen Pi-Broker, Wiederverwendung geprüft | `phase0-results.md` |
| 1 Metamodell + M2T | `flow.ecore`/`ddsr.ecore`/`red.ecore` (BPMN-orientiert), `@ddsr-flow/m2t`, Golden-Files; Abnahme an `matter:2/1` | `phase1-results.md`, `metamodel.md` |
| 2 DDSR-Kern | `@ddsr-flow/catalog`, `@ddsr-flow/ocl`, `node-red-contrib-ddsr`, `@ddsr-flow/server` | `phase2-results.md` |
| 5 Messaging (vorgezogen) | lokaler Stack `dev/docker-compose.yml`, `@ddsr-flow/messaging` (FlowClient, Push/Abfrage, Registry-Ereignisse), virtuelle Steckdose | `phase5-results.md` |
| 4 Anbieter-Seite | Flow bietet Vertrag über MQTT an (eigener oder Katalog-Vertrag), deklarierte Exceptions | `phase4-results.md` |
| 3 Editor | Vue-Editor, Composer-Formulare, SVG-Fläche, Palette aus Katalog und Node-RED, Live-Prüfung, Deploy | `phase3-results.md` |
| 6 Pi-Betrieb | seit 24.11. läuft der Server mit der Engine auf dem Pi (Container `ddsr-flow`, Port 1890), siehe §6 | – |

**Nach Phase 3 (16.11. 17:37–20:23, noch ohne eigenen Bericht):**

- Vertragsansicht als Klassendiagramm (Vue Flow + ELK), später als Overlay über der Fläche
  (ⓘ / Doppelklick, Esc schließt); kein eigener Reiter mehr.
- Vertrag und Operation als **Querverweise in den Katalog** (`ddsr://contracts#name@version/op`)
  statt Strings; `ContractRef` entfällt.
- `POST /api/invoke`: eine Operation einer Implementierung aus dem Editor auslösen;
  `scripts/virtual-plug.mjs` startet die virtuelle Steckdose am lokalen Stack.
- **`DdsrInstance`**: eine Implementierung als ein Knoten mit Ein-/Ausgängen je Operation;
  Drähte Port zu Port.
- **Typisierte Drähte** (Laufzeit und Editor): Typ folgt aus dem Ausgang, Eingänge haben den
  Parametertyp, Exception-Drähte rot gestrichelt, Typfarben und Legende, Typfehler in der Liste.
- Palette nach Vertrag gruppiert mit seinen Instanzen; Einzel-Operationsbausteine entfernt
  (alte Modelle laufen weiter).
- **Live-Zustand**: `GET /api/live` streamt je Instanz Registrierung, Werte der lesenden
  Operationen und Broadcasts (nie `toggle()`); Statuspunkt und Werte auf der Fläche.
- Fläche: Verschieben, Zoom um den Mauszeiger, „alles zeigen“ beim Öffnen.

Tests am 17.11.: **129 grün, 9 übersprungen** (die übersprungenen brauchen den lokalen Stack).

**18.11.:** Kleinkram (Log-Zeilen für gefiltert/cast-failed/Exception, Bedingung als OCL/JS-Wahl,
Etiketten an der Weiche, kurze Typnamen, Warnung „Schleife möglich“) und **Live-Ansicht**
(Token-IDs, `token-moved`/`token-ended`, `live.ts`, `GET /api/engine/live`, `LiveOverlay.vue`,
`LivePanel.vue`; `live-view.md`) übernommen. Konzept **`wires-and-messaging.md`** (Drähte,
Messaging, Zeit, Modelltrennung, SPI, Regeln): 8 Fragen an Markus offen; Umsetzung Schritt 1–4
erst nach seiner Antwort. TSM gefunden: `~/dev2/EMFTs/tsm`. DDSR nutzt Gecko Messaging Zweig
`osgitech`. Tests: **275 grün**.

**18.11. (später):** Konzept-Schritte 1–6 umgesetzt (`wires-and-messaging.md` §7 Entscheidungen, §8 Stand):
Strom-Ende + Gegendruck, `Clock` + Spurtests, `concurrency` je Box/Eingang (Vorgabe SERIAL),
`timerMode` DELAY/RESTART/KEEP_FIRST, `throttle`, `ParallelGateway` Fork/Join, Frist per Timer-Boundary,
BROADCAST eigene Lieferart; **Anzeigemodell `.flowdi`** getrennt (`x/y` raus aus `flow.ecore`, je Flow
`<name>.xmi` + `<name>.flowdi`, Migration beim Serverstart). Sicherung der alten Dateien:
`packages/server/data/flows-backup-2026-11-18`. Tests: **323 grün**.
Regel bestätigt: nach einem Merge **auf `main`** bauen (nicht nur im Worktree), sonst läuft altes `dist`.

**18.11. (abends):** Schritt 7 **Bindungsmodell `.flowbind`** (`flowbind.ecore`, `ddsrbind.ecore` mit dem
Broker; Bindung zeigt per href aufs Element; Migration beim Serverstart; Sicherung
`data/flows-backup-2026-11-18-vor-flowbind`). Schritt 8 **SPI als Ecore** (`packages/engine-spi`,
`engine.ecore`, `docs/engine-spi.md`), Registries statt `switch`, Bundles `engine-ddsr` und `engine-red`,
geladen mit **TSM** (npm `@eclipse-daanse/tsm` 0.1.0-next.1; `FLOW_BUNDLES=plain` als Ausweg),
**Signale zwischen Flows (LOCAL)**. Tests: **354 grün**.

**18.11. (Nacht):** offene Punkte geschlossen. Editor: Katalog lädt bei Broker-Änderung neu, Cast-Platzierung,
Log mit Namen, Drähte der gewählten Instanz betont, Zustand als Formular, Knickpunkte (`.flowdi`), Schleifen-
Warnung live, `DdsrProvider`-Transport in `.flowbind` (`ProviderEndpoint`; Sicherung
`data/flows-backup-2026-11-18-vor-provider`). Engine: Ereignis-Weiche, Join LATEST, Sammeln, Frist an der Box
(Editor), Typregeln im SPI-Ecore, TSM-Bundles dynamisch, Token-IDs bei Node-RED-Streams, deutsche
Prüfmeldungen. Codegen-Ticket C5 = emf.ts.codegen#69. Wackelnder Server-Test behoben. Tests: **390 grün**.
Offen: Message-Ereignisse nach der Ereignis-Weiche, „Frist“ per Palette auf die Box ziehen, Signale über DDSR
(optional).

**19.11. (editor-open):** Offene Editor-Punkte: Katalog lädt nach Änderung der Broker-URL selbst
neu (verzögert); „Cast/Serialisierer einfügen“ bei rückwärts laufendem Draht rechts der Quelle und
unter beiden Knoten (keine Schleifen); Log-Leiste zeigt den Knotennamen aus dem Modell; Live-Ansicht
betont die Drähte der gewählten Instanz, Zustand als Formular aus den Ergebnistypen; Knickpunkte an
Drähten (`.flowdi` `Edge.waypoints`); Warnung „Schleife möglich“ live (Editor-Prüfung mit den Typen
des Katalogs); `DdsrProvider.mqttUrl`/`channel` → `ddsrbind:ProviderEndpoint` mit Migration.

**18.11. (split-worker): Engine und Metamodell aufgeteilt (Schritt 1 von 2).** `flow.ecore` nur noch
BPMN; neue Pakete `instances.ecore` (`inst`), `operators.ecore` (`ops`), `codecs.ecore` (`codecs`),
nsURIs `http://eclipse.org/fennec/flow/<name>/1.0`; `ddsr` hängt von `instances` ab. Alte Dokumente
(`flow:FilterTask` …) werden beim Laden umgeschrieben (Server: Start, GET, PUT; Editor: Öffnen).
Engine: Kern (BPMN-Grundlagen, Token, Routing, `Mailbox`, Clock, Registry, Prüfrahmen) und Bündel
`engine-instances`, `engine-operators`, `engine-codecs`, `engine-lang-ocl`, `engine-lang-js`,
`engine-signals` (je `tsm.json`); der Server lädt alle acht. `ScriptTask` bleibt im Kern. Jedes Bündel
exportiert `contribution` (Palette, Inspektor, Prüfteil) für Schritt 2. Tests: **406 grün** (2 volle Läufe). Details:
`engine-spi.md` §6, `metamodel.md` „Pakete je Bündel“.

**18.11. (contrib-worker): Editor aus den Bündeln (Schritt 2 von 2).** Jedes Bündel hat einen
Editor-Teil (Export `./editor`: Beitrag, EPackages, Code der Einträge, Panels, Texte auf der Fläche);
die Panels liegen jetzt bei ihren Bündeln (Box/Frist → instances, Quelle/Instanz/Bindung → ddsr,
Codec → codecs, Signal → signals, Node-RED-Formular → red). Der Server nennt seine Bündel
(`GET /api/bundles`), der Editor lädt deren Editor-Teile mit TSM im Browser (Fallback plain) und baut
daraus Palette, Inspektor, Package-Registry, Prüfung und Sprachauswahl. Ohne ein Bündel
(`FLOW_BUNDLES_WITHOUT=operators`): keine Einträge, keine Panels; seine Elemente erscheinen als
„unbekannt (fehlt ein Bundle?)“ und kommen beim Speichern unverändert zurück (rohes XML; `@emfts/core`
hat kein AnyType). Live geprüft (:1887/:5187): Palette wie main, ohne operators Filter/Log unbekannt,
Speichern byte-gleich bis auf die Änderung. Offen: Sonderformen der Fläche (Box, Quelle, Instanz,
Filter-Trichter, Log-Blatt, Live-Chips) und die Helfer der Panels liegen noch im Kern; die generierten
Klassen aller Pakete sind weiter im Editor-Build (`@ddsr-flow/model`); ein fremd gebautes Bündel
bräuchte die geteilten Bibliotheken (TSM `__tsm__`, `createTsmExternals`). Details: `engine-spi.md` §6.

**18.11. (sse-worker): BROADCAST/STREAM über REST (SSE).** `Messaging.subscribe` (und damit
`DdsrConnector.stream`) liest einen Strom auch über den `RestFlavor` als Server-Sent Events, wenn die
Implementierung keinen `MessagingFlavor` hat (Matter `stateChanges` auf dem Pi). CloudEvent → XMI →
einfaches JSON mit Feldnamen, dazu `online` aus dem CloudEvent; BROADCAST ohne Gegendruck (eigener Puffer,
`DISCARD_OLDEST`), neu verbinden 1 s → 30 s, Abbruch schließt die Verbindung; STREAM mit TCP-Gegendruck,
`end`/`error`. Nutzlastmodell: `DDSR_FLOW_MODELS` (lokale Ecore-Dateien) oder Broker `GET /models`, sonst
Lesen ohne Modell. Live (nur lesend) geprüft an `matter:1/2`, `matter:6/2`, `matter:2/1`. Offen: Pi-Broker
und Atlas haben das Matter-Modell nicht; `FlowClient.observe` (Node-RED) fragt Matter weiter ab. Details:
`wires-and-messaging.md` §9 „BROADCAST und STREAM über REST/SSE“.

**24.11. (Koordinator): Matter-Geräte über eine Seite koppeln.** Freigabe Markus. Die Matter-Runtime
auf dem Pi zeigt unter `http://192.168.60.106:8094/` eine Seite: Kopplungscode (11 Ziffern oder `MT:…`),
optional WLAN, Fortschritt, Liste der Nodes, „Share“ für eine andere App. API `POST/GET /commission`.
Die Runtime koppelt selbst (`peers.commission`), die Shell muss nicht laufen, die anderen Geräte bleiben
online; neue Nodes werden sofort beobachtet und beim Broker angemeldet. Container jetzt mit `BLE_HCI=1`,
`--cap-add NET_ADMIN --cap-add NET_RAW`; Thread-Datensatz aus dem Speicher der Shell. Nicht mit einem
echten Gerät geprüft (keins zur Hand); lokal geprüft: Seite, Code-Prüfung (400), Lauf (202), zweiter
Lauf (409). Achtung: matter.js liest jede Variable `MATTER_*` selbst (`MATTER_BLE_HCI` kollidiert mit
`ble.hci.id`). Backups: `~/backup-2026-11-24-matter-commission-ui`, Image
`matter-runtime:backup-2026-11-24-vor-commission-ui`, Container `matter-runtime-old-ui` (gestoppt).
Editor: `option`-Farben im dunklen Theme (Image `ddsr-flow:2026-11-24-c`).
Nachtrag 24.11.: Markus hat damit die Nodes 7 und 8 (TIMMERFLOTTE) über BLE/Thread gekoppelt – die Seite
ist damit mit echten Geräten geprüft. **DDSR-Tags bei der Anmeldung** (Freigabe Markus): je Node (und optional
je Endpunkt) Tag-Pfade in `/opt/matter-shell/ddsr-tags.json`, auf der Seite einstellbar (auch beim Koppeln),
API `GET/PUT /nodes/<node>/tags`; die Runtime gibt sie als `ServiceImplementation.tags` mit. Der Broker vergibt
nur vorhandene, selbst vergebbare Tags sofort, sonst Anfrage (`GET /tags/requests`). Lokal gegen den
Test-Broker geprüft (vergeben + Anfrage). Backup `~/backup-2026-11-24-matter-tags`, Image
`matter-runtime:backup-2026-11-24-vor-tags`, Container `matter-runtime-old-tags`. Noch keine Tags gesetzt.

**25.11. (tag-worker): Instanzen nach DDSR-Tags wählen.** Die DDSR-Instanz hat jetzt `data.tags`: die
wirksamen Tag-Pfade der Implementierung (Vereinigung über ihre Verträge, sortiert), vom Tag-Dienst des
Brokers `GET /tags/of?kind=implementation&key=<provider>/<vertrag>` (`engine-ddsr/src/tags.ts`). Je Schlüssel
höchstens eine Abfrage in 60 s (der Broker läuft auf dem Pi); 404 oder Fehler: keine Tags, ein Fehler nur einmal
im Log. Eine Änderung der Tags gibt ein `changed` der Instanz. Neue Selektor-Sprache **Tag**
(`http://eclipse.org/fennec/flow/tag`, `engine-instances`, nur Selektor): Komma-Liste von Tag-Pfaden, ein Pfad
wählt auch die Tags darunter (`haus` wählt `haus/eg/flur`); leerer Teil im Pfad (`a//b`, `/a`) ist ein
Prüffehler. Im Editor als „Tag“, ohne `selectInstance` (der Ausdruck nennt Tags, keine IDs). Nur mit Fakes
geprüft, nicht am Pi. Mit Registry-Ereignissen (SSE/MQTT) liest die Quelle den Katalog zusätzlich einmal je
Tag-TTL (60 s), denn eine Änderung nur der Tags gibt kein Registry-Ereignis (Nachtrag Koordinator).
Auf dem Pi seit 25.11. 10:43 (Image `ddsr-flow:2026-11-25`, alter Container `ddsr-flow-old-c`). Am selben Tag
hat der Koordinator auf Wunsch von Markus alle 72 offenen Tag-Anfragen der Matter-Runtime beim Broker angenommen
(`plug`, `klima`, `movmt`, `switch`, Räume, `10`, `12`, `8542` …; Backup `~/backup-2026-11-25-broker-tags`).
**25.11. (tag-editor): Tags im Editor.** Ansicht „Modelle“: Liste aller Tags des Brokers (mit Zahl der
Implementierungen, Klick filtert), Tag-Filter (ein Tag wählt auch die Tags darunter), Chips mit Herkunft an Verträgen
und Implementierungen, neuer Unterabschnitt „Implementations“ mit Zuweisen/Entfernen (ADMIN). Overlay
„Tags“: Baum anlegen/umbenennen/self-assignable/entfernen, offene Anfragen annehmen/verwerfen/alle annehmen. Server:
`/api/tags/*` (JSON aus dem XMI, 30 s Cache je Broker, viele Ziele in einer Anfrage), Änderungen für alle Rechner wie
Speichern/Deploy. Siehe `models-and-instances.md` §3. Geprüft mit Fakes und einem Fake-Broker (Pi-Katalog-Fixture,
flacher Baum wie am Pi), nicht am Pi und nicht im Browser angesehen.
Payload-Modelle: Der Broker hält `PUT /models` nur im Speicher; nach seinem Neustart am 24.11. fehlten Zigbee,
Shelly und Victron (Engine: `Factory not found … zigbee:ActionEvent`, Log `undefined`). Behoben durch Neustart
der drei Runtimes (sie geben ihr Modell beim Start ab). Offen: dauerhafte Lösung (Broker speichert die Modelle,
oder die Runtimes geben sie bei 404 erneut ab).
**25.11. (timer-worker): Uhrzeit-Timer.** Start zu Uhrzeiten und „Warten bis“: `timeCycle` als Cron
(`30 6 * * 1-5`, Listen, Bereiche, Schritte, `MON..SUN`) oder `R[n]/<Datum-Zeit>/<Dauer>`, `timeDate` einmal;
`R[n]/<Dauer>` und `timeDuration` wie bisher. Zone `Europe/Berlin`, einstellbar mit `DDSR_FLOW_TZ`, je Cron mit
`CRON_TZ=`; Sommerzeit: fehlende Zeit → erste gültige danach, doppelte → einmal. Lange Wartezeiten in Schritten
von 60 s, kein Nachholen nach Neustart oder Uhrsprung. Editor: Palette „Start (time of day)“, „Wait until“,
Inspektor mit Uhrzeit + Wochentagen, Feld „Advanced“ und Vorschau der nächsten 3 Zeiten; Fläche `⏰ 06:30 Mo–Fr`.
Details `engine-results.md` „Uhrzeit-Timer“. Nicht am Pi und nicht im Browser angesehen.

**25.11. (states-worker): Zustandsautomat.** Neues Bündel `@ddsr-flow/engine-states` mit EPackage `states`
(`StateMachineTask`, `State`, `Transition`), Palette „State machine“ (Flow). Je Instanz ein Zustand (ohne Instanz:
ein gemeinsamer), Übergänge per Token (Guard in jeder Sprache), Timeout des Zustands und Signal; erster passender
Übergang gewinnt, sonst endet das Token mit `filtered`. Ein Ausgang je Zustand (`sourcePort` = Name), Wert
`{ state, from, trigger, instanceId, value }`. Zustände bleiben über Deploy und Neustart:
`<Datenordner>/states/<deployment>.json` (entprellt, Restzeit des Timeouts läuft weiter; fehlender Zustand →
Anfangszustand; Löschen des Modells löscht die Datei). Neues Ereignis `state-changed` (Spurmodell `StateChanged`),
Live-Ansicht: Instanz-Chips je Zustandszeile. Inspektor: Zustände und Übergänge als Tabelle. Doku `states.md`.
Geprüft mit Tests (virtuelle Zeit, Fake-Quelle, Server-Neustart); nicht im Browser angesehen, nicht am Pi.

**25.11. (set-replace-worker): Setzen mit leerem Pfad = ganzen Wert ersetzen.** Statt eines neuen Knotens („Value“,
„Transform“ verworfen) kann „Set“ (`ops:SetTask`) jetzt mit leerem Pfad den ganzen Wert ersetzen. Neu im
`operators.ecore`: `valueType` (Primitiv wie beim Trigger) und `valueClassifier` (Klasse, `href="nsURI#//Name"`), nur bei
leerem Pfad. Neuer Wert: Literal `value` nach dem Typ gelesen, oder `expression` (OCL/JavaScript über das Token, z. B.
`!payload`, `payload.occupancy.occupied`). Engine: Payload = neuer Wert, `instanceId`/`instance` bleiben; Ergebnis vom
falschen Typ → Fehler Art `cast` an den Exception-Ausgang. Drahttyp = deklarierter Typ (Editor und Engine-Validierung).
Ein Modell mit leerem Set läuft in der Engine (`usesEngine`; m2t meldet es als nur Engine). Inspektor: „Replace the whole
value“ mit Typauswahl (Vorgabe: Eingangstyp, sonst boolean) und Wert (Value/OCL/JavaScript, bei boolean true/false);
Untertitel `= false : boolean`. Trigger und Set teilen sich `editor/src/typed-value.ts`. Beispiel: „Start (time of day)“
22:00 → Set (leerer Pfad) `false : boolean` → Eingang `setOn`. Doku `metamodel.md` „Holen und Setzen“. Nur Tests,
nicht im Browser angesehen, nicht am Pi.
**25.11. (state-machine-event): Zweiter Eingang „event“ am Zustandsautomaten.** Neues Attribut
`flow:SequenceFlow.targetPort` (Gegenstück zu `sourcePort`, regeneriert). Eingang `transition` (auch Draht ohne
`targetPort`, alte Modelle unverändert) wie bisher; Eingang `event`: Token geht aus dem Ausgang des aktuellen Zustands,
ohne Zustandswechsel, ohne `state-changed`, ohne Neustart des Timeouts, ohne Speichern; Wert mit `trigger: "event"`,
`from` = `state`. Unbekannte Instanz → Anfangszustand. Unbekannter `targetPort` am Automaten: Fehler. Editor: zwei
Eingangsgriffe links („transition“, „event“), Inspektor erklärt beide. Doku `states.md`. Geprüft mit Tests; nicht im
Browser angesehen, nicht am Pi.

**25.11. (Koordinator): Deployment des Flow-Servers auf dem Pi umgestellt.** Freigabe Markus. Der Container
`ddsr-flow` läuft jetzt mit dem Image `ddsr-flow-runtime:1` (nur Node, `/opt/ddsr-flow/runtime/Dockerfile`); die App ist
`/opt/ddsr-flow/app`, schreibgeschützt nach `/app` eingebunden (sonst gleiche Volumes und Variablen, dazu
`DDSR_FLOW_TZ=Europe/Berlin`). Update: `dev/deploy-pi.sh` (Bündel bauen, inhaltlich in `~/.cache/ddsr-flow-deploy/app`
abgleichen, als Hardlink-Kopie `app-next` auf den Pi, nur Änderungen per rsync, `app` → `app-prev`, Neustart, warten);
zurück: `dev/deploy-pi.sh --rollback`. Ohne Image-Bau; die Dauer bestimmt jetzt der Start des Servers (ca. 2 min auf dem
Pi). Der erste Lauf nach dem Füllen des Cache überträgt noch einmal alles. Alte Container `ddsr-flow-old-a` … `-old-e`
(gestoppt) und die Images `ddsr-flow:*` sind der Rückweg zur alten Art. Auf dem Pi seit 12:26 auch Uhrzeit-Timer
und Zustandsmaschine (Merge `34b7c9d`).

**26.11. (bundle-store): Bündel-Shop, Schritte 1, 2 und 4.** Freigabe Markus. Neue Pakete `@ddsr-flow/bundle-trust`
(Ed25519/WebCrypto, Prüfsummen, Revision, Ablauf, Schlüsselwechsel) und `@ddsr-flow/bundle-tools`
(`dev/bundle-keygen.sh`, `dev/publish-bundle.sh`, Bau mit Vite); Server `src/store/` (Installation unter
`<Datenordner>/bundles`, Repositories, API `/api/bundles/*`, Rollback beim Update, Prüfung beim Start); Editor: Seite
„Bundles“ (Knopf „n Bundles“ in der Toolbar). Prüfstein: states als externes Bündel in einen Server ohne states
installiert, läuft (Test und Browser). **Rechte werden angezeigt, nicht durchgesetzt** (Sandbox: Schritt 3).
Änderungen am Shop nur von localhost oder mit `DDSR_FLOW_ADMIN_TOKEN`. Doku `bundle-store.md` §10. Nicht am Pi.

**26.11. (bundle-store-step3): Bündel-Shop, Schritt 3 „Sandbox“ als WASM-Laufzeit.** Auftrag Markus („mit unserem
Prototypen bau mal bitte den dritten Part für unseren App Store“), Ansatz des Prototyps `~/dev2/ddsr-bundles`. Neues
Paket `@ddsr-flow/engine-wasm`: **ein** Worker für alle WASM-Bündel, Prüfung beim Laden (nur `ctx.*` aus dem Vertrag,
Exporte, Speicher-Maximum ≤ 16 Seiten), Zeitlimit je Aufruf (Worker beenden, neuer Worker, alle Module laden neu),
Host-Funktionen nach den Rechten (Rest: Stub −1, „refused“), zweite Prüfung im Server, Weiterleitungs-Handler je
`classKey` (Fehler → Failure `bundle`). Vertrag `flow-model/model/bundles.ecore`. Manifest `kind: wasm`; Rechte von
WASM-Bündeln **werden durchgesetzt**, Freigabe in `installed.json` an SHA-256 des Moduls + Unterzeichner gebunden,
Teilmenge erlaubt, mehr → 409; `POST /api/bundles/:id/grant|revoke`. JS-Bündel aus `restricted`-Repositories
installieren nicht mehr (kein Node-Sandbox-Prozess). Editor: Palette, Inspektor, Form aus Manifest + Ecore (kein Code
des Bündels); Shop-Seite zeigt Art, Modul-Hash, Unterzeichner, verlangte/erteilte Rechte, Grant/Revoke.
Test-Repository: `dev/bundle-repo/wasm/` (threshold, sneaky in WAT; scale-rs in Rust). `invoke` ist geprüft, aber
ohne DDSR-Zugang (refused). Doku `bundle-store.md` §11. Nicht am Pi.

**26.11. (store-step5): Bündel-Shop, Schritt 5 – SES, Stufe trusted, Features.** Auftrag Markus („Stufe 5 an“).
Versuch zuerst: Server mit allen Bündeln (TSM, Node-RED, Langium, express, `@emfts/core`) und die ganze Testreihe laufen
unter `lockdown()` (`ses@2.3.0`); nötig waren nur eine Kopie von `Reflect` für `reflect-metadata` (TSM) und
`evalTaming: 'unsafe-eval'` (TSM baut `new Function(… import(…))`). `FLOW_SES` ist **an** (Vorgabe; `0` = aus), auch alle
Tests laufen gesperrt. trusted-JS-Bündel laufen je in einem SES-Compartment (`server/src/ses/`): Importe nur eigene,
geprüfte Dateien und gemeinsame Bibliotheken (ohne `@ddsr-flow/catalog`), Fähigkeiten nur nach Freigabe (`fetch` für
`net:`, `storage` für `storage:own`, `ddsr` geprüft aber ohne Zugang, Dienst-Anmeldung nach `engine:*`); Freigabe an
SHA-256 von `server.js` + Unterzeichner. `core` = im Prozess wie bisher, `restricted`+JS = abgelehnt, WASM wie §11.
Features (TSM-Feature-Dokumente im signierten Index): Installieren/Update/Deinstallieren als Paket, eine Zustimmung
für die Vereinigung der Rechte; `installFeature` von TSM passt nicht (eigenes kleines Modell). Shop-Seite: Stufe, „Runs
in“, Compartment ja/nein, Features; Layout-Fehler der Tabelle „Available“ behoben (im Browser nicht geprüft).
Test-Repository `dev/bundle-repo/js/` + Feature `trusted-pair`. Tests 784 bestanden (neu `store-ses.test.ts`, 11).
Doku `bundle-store.md` §12. Nicht am Pi (dort beim nächsten Deploy `FLOW_SES` an).

**26.11. (forms-bundle): Bündel `@ddsr-flow/engine-forms` – Formular-Start und Ausgabe.** EPackage `forms`
(`Form`, `FormEventDefinition`, `FormResultEventDefinition`, `PageTask`), Palette „Formulare“: **Start (Formular)**
(jedes gültige Absenden startet ein Token mit dem Objekt der Klasse), **Formular-Ergebnis** (der Wert geht an die
wartende Formularseite zurück; Fehler des Tokens → Fehler; nichts in `PT10S` → „Empfangen“), **Seite** (hält letzten
Wert / je Instanz / letzte N, live unter `/pages/<deployment>/<element>`, Token läuft weiter; nur im Speicher). Server:
Dienst `flow.forms.registry` (Hub), Routen `/api/forms…`, `/api/pages…`, Seite `/forms/…` (zweiter Einstieg
`forms.html` im Editor-Build, `FormViewComposer` mit eigenem Feld-Widget). Prüfung im Server je Feld (`objectProblems`
in engine-codecs, neu mit `upperBound`), 422 mit Fehlern am Feld. Nur von diesem Rechner, außer
`DDSR_FLOW_FORMS_LAN=1` (Pi: aus lassen); JSON + gleiche Herkunft, 64 kB. Beispiel
`docs/examples/formular-bestellung.xmi`. Doku `forms-bundle.md` §12. Tests und Browser (headless Chrome) geprüft;
nicht am Pi.

**27.11. (relational): Prototyp O/R-Mapping auf EMF, Bündel `@ddsr-flow/engine-relational`.** Entscheidung
Markus: in ddsr-flow, Teil der Transformationsschicht. Metamodell `relational-mapping.ecore` (nsURI
`http://eclipse.org/fennec/flow/relational/1.0`, Aufbau nach daanse `orm.ecore`, Objektseite Ecore statt CWM core,
Tabellenseite CWM `resource.relational`; CWM-Kopien aus daanse-cwm `6344838`, `eorm.ecore` aus Fennec), dynamisches
EMF. Validator (Regeln E1–E11, TYPE, mit Pfad), Ableitung Schema + Mapping aus einem EPackage (Regeln des
Gene-eorm-Assistenten; SINGLE_TABLE, JOINED), Export nach eorm, DDL PostgreSQL/SQLite, Flow-Elemente
`reltasks:ObjectToRowsTask` und `RowsToObjectTask` (rein, ohne Datenbank; Palette „Flow“). Beispiel Kunde/Bestellung
in `packages/engine-relational/example/`. Doku `relational-mapping.md` (mit offenen Punkten). Nicht am Pi.

**27.11. (shop-service): Ende-zu-Ende-Prototyp `shop.Bestellservice@1.0`.** Entscheidung Markus: SQLite über
`node:sqlite`, REST-Routen im Flow-Server, Masken als eigenes kleines Modell. Neu: Masken (`mask.ecore`,
`DomainToMaskTask`/`MaskToDomainTask`), `DbWriteTask`/`DbQueryTask` (eine Transaktion, erzeugte Schlüssel der
Datenbank, Bedingungssprache ohne SQL, Fehlerart `persistence`), Bündel `@ddsr-flow/engine-rest` (Anfrage/Antwort,
ein Bearer-Token `DDSR_FLOW_REST_TOKEN`, Prüfung der Rümpfe, 256 KB, Zeitlimit, OpenAPI 3.1 unter
`/rest/openapi.json`). Ableitung: Generator nur mit Annotation `generated`. Drei Beispiel-Flows mit `try.sh` in
`packages/engine-relational/example/service/`. Doku `shop-service.md` (mit offenen Punkten). Nicht am Pi.

**03.12. (relational-mapping): ORM-Mapping-Knoten und DB-Box.** Neu in `reltasks`: `OrmMappingNode` (verweist auf
eine `.orm.xmi`; Doppelklick → Mapping-Ansicht mit Klassen/Features ↔ Tabellen/Spalten, Meldungen des Validators und
„Proposal from domain“, nur lesend) und `DbBox` (Komponente wie die Instanz-Box: `mapping`, `database`, Ports
Wurzelklasse × CREATE/READ/UPDATE/DELETE mit Eingang links und Ausgang rechts, Exception-Ausgang; ⚙ wählt die Ports;
die Prüfung meldet Ports, die das Mapping nicht anbietet). Server: `/api/relational/mapping(s)`, `/proposal`. Die drei
Shop-Flows nutzen die Box; `shop-service.test.ts` unverändert grün, `try.sh` gibt dieselben Antworten. Alte Aufgaben
bleiben. Doku `relational-mapping.md` §9.1, `shop-service.md` §5/§7. Nicht am Pi.

**04.12. (relational-mapping): Mapping-Draht, Fehlerausgang je Port, getypte Ports.** Die DB-Box hat oben links den
Eingang „Mapping“; der Mapping-Knoten verbindet sich mit einem echten Draht (Typ „Mapping <Datei>“, Farbe
`--t-mapping`, Legende). Referenz `DbBox.mapping`, Auswahl im Inspektor und gestrichelte Linie entfallen. Ohne Draht
keine Ports (Prüfung meldet es); ein Knoten speist mehrere Boxen. Jeder Port hat einen Fehlerausgang (Randereignis mit
`errorCode` = `Klasse.OPERATION`; sonst Exception-Ausgang der Box, sonst normale Fehlerbehandlung). Ports getypt aus
den Klassen des Mappings (nur Editor). Ansicht „Modelle“: Abschnitt „ORM mappings“ (Ziehen → Box + Knoten + Draht,
Doppelklick → Mapping-Ansicht). `shop-bestellung-anlegen` hat **eine** Box mit vier Ports (404/422/422/409). Tests
896 grün, 1 übersprungen; `try.sh` gibt dieselben Antworten. Nicht am Pi.

**04.12. (relational-mapping): eine DB-Box je Klasse.** Wie DDSR (Quelle → Instanz-Box je Klasse): `database` sitzt
jetzt am `OrmMappingNode` (Mapping + Ort der Daten), die `DbBox` hat `entity` (eine Wurzelklasse), ihre Ports sind nur
die Operationen dieser Klasse (`DbPort.entity` entfällt; Name weiter `Klasse.OPERATION`, Fehlerausgang je Port und
Exception-Ausgang wie bisher). Kopf „Kunde · DB shop“; Klasse im Inspektor (Wurzelklassen des verdrahteten Mappings),
⚙ zeigt create/read/update/delete der Klasse. Ansicht „Modelle“: Mapping mit Wurzelklassen als Kinder; Klasse ziehen →
Box + (vorhandener) Mapping-Knoten + Draht, Mapping ziehen → nur der Knoten. Prüfung: ohne Klasse bzw. keine
Wurzelklasse → Fehler, Mapping-Knoten ohne Datenbank → Fehler. `shop-bestellung-anlegen`: vier Boxen Kunde, Lieferant,
Besteller, Bestellung auf einer Linie, ein Mapping-Knoten; die zwei anderen Flows migriert. Tests 898 grün,
1 übersprungen; `try.sh` gibt dieselben Antworten. Nicht am Pi.

**05.12. (relational-mapping): READ gibt immer die Klasse; Prozessdaten.** `DbPort.result` ist jetzt `ReadResult`
(LIST/FIRST); kein EXISTS am Port (`ResultKind.EXISTS` nur noch für die alte `DbQueryTask`). FIRST ohne Zeile →
`NotFound` an den Fehlerausgang. Neu im Kern: Datenassoziationen jeder Aktivität setzen Felder der Nachricht, die mit
dem Token weiterreisen (`engine-spi.md` §3.4a). `shop-bestellung-anlegen` hält Anfrage, Kunde, Lieferant, Besteller als
Prozessdaten; „Bestellung bauen“ setzt Referenzen auf die gelesenen Objekte, CREATE schreibt die Fremdschlüssel daraus.
`shop-bestellung-lesen`: 404 über den Fehlerausgang statt Weiche. Editor: READ-Ausgang `Klasse` bzw. `Klasse[*]`, alle
drei Flows „no problems“. Tests 904 grün, 1 übersprungen; `try.sh` gibt dieselben Antworten. Nicht am Pi.

**05.12. (relational-mapping): sichtbarer Datenfluss mit Fork/Join; Fall je Anfrage.** Entscheidung Product Owner:
keine verborgenen Daten auf den Drähten. `shop-bestellung-anlegen`: Fork in vier Zweige (drei mal „Holen“ des Schlüssels
→ READ FIRST, ein Zweig trägt die Anfrage), Join `[Kunde, Lieferant, Besteller, Anfrage]`, „Neu: Bestellung“ statt
Script; `shop-lieferant-bestellungen`: Fork/Join + „Holen“ Schritt `1`. Keine Datenassoziationen mehr in den Shop-Flows
(Engine-Unterstützung bleibt). Engine: `Case` je REST-Anfrage – Join paart nur Tokens desselben Falls, warten alle
Tokens eines Falls an Joins, enden sie (keine Barriere bleibt), 500 erst am Ende des Falls; `status().joins`
(`wires-and-messaging.md` §10). Klein: READ mit einzelnem Wert als Parameter, CREATE nimmt Objekt ohne `eClass`,
„Neu“ setzt Querverweise, „Holen“ mit Zahl als Listen-Index, Editor-Typ des Joins `[A, B, …]`. Tests 911 grün,
1 übersprungen; `try.sh` gibt dieselben Antworten; 7 parallele POSTs je mit eigener Antwort. Nicht am Pi.

**05.12. (relational-mapping): benannte Eingänge des Joins.** Wunsch Product Owner: Namen statt Positionen. Der Name
eines eingehenden Drahts (`SequenceFlow.name`, kein neues Attribut, keine Änderung an Ecore oder Persistenz) ist der
Schlüssel seines Werts: haben **alle** Drähte eines Joins einen Namen (eindeutig), gibt der Join `{name: Wert, …}`
(BARRIER und LATEST); ohne Namen die Liste wie bisher; gemischt oder doppelt: Liste und Warnung der Prüfung
(`packages/engine/src/join.ts`, `wires-and-messaging.md` §10.1). Editor: Typ `{kunde: Kunde, …}`, Name als
Beschriftung am Draht, Hinweis im Inspektor des Drahts; „Holen“ bietet die Eingänge zur Auswahl. „Neu“ hat die
Sprache **Pfad** (`http://eclipse.org/fennec/flow/path`): die Engine liest den Wert am Pfad, der Editor prüft den Typ
gegen das Merkmal. Shop-Flows: Join-Eingänge `kunde`, `lieferant`, `besteller`, `anfrage` bzw. `lieferant`, `anfrage`;
„Neu: Bestellung“ mit Pfaden statt `payload[0]` …, „Holen anfrage“ mit Pfad `anfrage`. Getypt: `kunde`, `lieferant`,
`besteller`; nicht getypt: `anfrage.*` (Masken-Aufgabe gibt `any`), Schritte in DB-Box-Klassen, JavaScript-Felder.
Offen: m2t (Node-RED) kennt die Pfad-Sprache und benannte Joins nicht. Tests 919 grün, 1 übersprungen; `try.sh`
gibt dieselben Codes. Nicht am Pi.

## 3. Entscheidungen (Markus, 16.11.) – Kurzfassung

Details in `concept.md` Abschnitt 6.

1. Code bleibt in `ddsr-flow`; Lücken im DDSR-Client nur als Ticket melden.
2. Eigener Editor mit EMFTs-Mitteln.
3. Ausdrücke: OCL gesetzt, dazu JavaScript, JSONata optional.
4. Flows dürfen eigene Verträge in den Katalog schreiben.
5. Eigenes BPMN-orientiertes Metamodell, bis Mark sich zur Regelsprache festlegt.
6. Messaging früh, lokal gegen emf.services-Broker.
7. Node-RED lokal, nicht auf dem Pi.
8. **(17.11.) Eigene Engine** für die Modellwelt; Node-RED nur optionaler Adapter; Aufrufe asynchron (Promise, Lieferart einmal/Strom/ohne Antwort); Exception-Ausgang an der Box; strenge Typen, Serialisierer/Cast nur sichtbar. Details `models-and-instances.md` Abschnitt 7.

Weitere feste Regeln: Schalttests **nur `matter:2/1`**, **Node 5 nie schalten** (Fernseher);
Commits nur in diesem Repo, **kein Push ohne Markus**; Board-Repo nur lesen.

## 4. Tickets

| Datei | Stand |
|---|---|
| `tickets-emfts-codegen.md` | angelegt: C1–C4 = #65–#68 in `eclipse-fennec/emf.ts.codegen` |
| `tickets-ddsr-client.md` | Entwürfe T1, T2, T5, T6 – **nicht angelegt** („EMF-Services warten wir noch“) |
| `tickets-ocl.md` | Entwürfe O1–O5 – **nicht angelegt** |

## 5. Offene Punkte (aus den Berichten gesammelt)

- **Neu (19.11.): Datenbank als DDSR-Provider** – Entwurf `database-provider.md` (Weg 2: Java-Runtime `db-runtime`, eine Entity = ein Vertrag, Zeilen sind Werte; freigegeben 19.11.: eigenes Repo, PostgreSQL/TimescaleDB, Knoten „Neu“ in ddsr-flow, ein DB-Nutzer). 19.11.: Knoten „Neu“ (ops:NewTask) auf main; db-runtime Phase 1 in ~/dev2/db-runtime (5f661d9, lokal: Broker :8897, Runtime :8896, TimescaleDB :15442).

- **Neu (26.11.): Formulare aus dem Modell** – Konzept `forms-bundle.md` (Bündel engine-forms mit EMFTs UI: Formular-Start, FormTask; Spike `packages/editor/test/forms-spike.test.ts`; wartet auf Freigabe durch Markus, 8 offene Fragen §11).
- **Neu (26.11.): Persistenz und REST** – Konzept `persistence-and-rest.md` (Bündel engine-rest und engine-persistence, Muster aus eclipse-fennec emf.persistence-jpa/emf.jakarta.rest/emf.util; Speicher im Flow-Server FILE→SQLite; wartet auf Freigabe, 10 offene Fragen §8).
- **Bündel-Shop** (`bundle-store.md`): Schritte 1, 2, 4 gebaut (26.11.), Schritt 3 als WASM-Laufzeit (26.11., §11), Schritt 5 SES + Features (26.11., §12); offen: DDSR-Zugang für `ddsr:invoke`, Node-Sandbox-Prozess für fremde JS-Bündel, `net:`/`storage:own` für WASM, Generator des Vertrags in m2t, Messung auf dem Pi (auch `lockdown()` auf armv7), Filter für `DeploymentContext.service` in Compartments, Ort unseres eigenen Repositorys, Anmeldung statt Loopback/Token.

Editor:
- Bericht für die Editor-Arbeit nach Phase 3 schreiben (siehe Abschnitt 2).
- **Neu (17.11.): Modelle und Instanzen trennen** – Konzept `models-and-instances.md` (Entwurf 1, wartet auf Freigabe durch Markus).
- ~~Lücke: neuer Flow ohne Broker~~ – behoben 17.11. („Neu“ legt den lokalen Broker an).
- **17.11. erledigt:** Ansicht „Modelle“ (links, neben „Bausteine“): DDSR-Katalog, Model-Atlas
  (Pakete per nsURI), Upload `.ecore`; Klassendiagramm je Paket/Klasse. Quellen noch Editor-Zustand
  (localStorage), nicht im Modell.
- **17.11. erledigt: Engine-Kern** (`@ddsr-flow/engine`, Bericht `engine-results.md`), auf main
  übernommen; 156 Tests grün. Modelle mit Boxen laufen in der Engine, die übrigen weiter in Node-RED.
- ~~Befund: Server beendet sich bei SIGTERM nicht bei offenem Editor~~ – behoben 17.11. (`closeAllConnections`). Alt:
  bleibt; vermutlich offene SSE-Verbindungen von `/api/live`).
- **17.11. erledigt: Editor für Boxen** (`editor-boxes.md`): Klasse aus „Modelle“ ziehen → Box +
  DDSR-Instanzquelle; Selektor-Badge, Ports gespiegelt (Werte links, Aufrufe rechts), Exception unten,
  Live-Liste der Instanzen an der Quelle, „n aktiv“ an der Box; im Browser abgenommen. Neuer Broker
  hat die Vorgaben des lokalen Stacks (MQTT-Ereignisse, Messaging). 162 Tests grün.
- **17.11. Box Entwurf 2** (Markus): Box = Komponente ohne Logik, Eingänge links, Ausgänge rechts,
  Anschlüsse per ⚙ im Klassendiagramm, Logik außen, Herkunft im Token. Metamodell, Engine, Editor
  umgebaut; 168 Tests grün; live und im Browser abgenommen. Beispiel `steckdosen-box` auf dem Server.
- **17.11. echte Steckdose:** `docs/examples/matter-plug-auto-off.xmi` (Pi-Broker, Selektor exakt
  `name = 'matter:2/1'`, `getState` alle 2 s → an? → 5 s → `off`). Live: aus nach 6,6–7,5 s; `matter:5/1`
  nie ausgewählt. Befund: Docker gab dem lokalen Stack `192.168.48.0/20` → Pi unerreichbar; jetzt fest
  `10.250.48.0/24`. Rückgabetyp `OnOffCluster` unbekannt (Broker liefert Matter-Pakete nicht, T5) →
  „beliebig“; mehrfache `off`-Aufrufe durch überlappende Abfragen (harmlos).
- **17.11. Log-Knoten** (`flow:LogTask`) + Log-Leiste im Editor + Ereignisstrom `/api/engine/events`
  (SSE); „n aktiv“ kommt aus dem Strom. 176 Tests grün.
- **17.11. Auslösen** (manueller Start mit typisiertem Wert, Knopf ▶ am Knoten,
  `POST /api/engine/:deployment/trigger/:element`), Details `engine-results.md`. Behoben: Deployments
  überleben den Neustart (Zustand neben dem Modell), Enum-Felder zeigen ihren Wert.
- Befunde offen: (3) Weiche mit nur einem Ausgang ist eigentlich ein Filter; Vorschlag „Filter“-Baustein und
  sichtbare Bedingungen an Drähten (wartet auf Markus). (4) Live-Ansicht `live-view.md` (entschieden).
- **17.11. „Auslösen“** (manueller Start mit ▶, typisierter Wert) und **Node-RED-Adapter** (`red-adapter.md`):
  Felddefinitionen aus dem Node-HTML → Formular im Inspektor; RedTask läuft in der Engine über Node-RED
  (Promise, Aufruf-ID); Quellen (`inject` mit ▶); „Cast nötig“/„Serialisierer nötig“. Deployments
  überleben Neustart; Enum-Anzeige behoben. 220 Tests grün.
- **17.11. Filter, Box-Zeilen, Palette** (Markus): `flow:FilterTask` (Bedingung wahr → weiter, sonst
  Ereignis `filtered`), Bedingungen an Weichen-Drähten („sonst“), Box-Zeilen (Aufruf und Ergebnis
  gegenüber), Palette nur mit Node-RED-Typen für Engine-Modelle, RedTask-Inspektor ohne generische
  Felder; Beispiel `matter-plug-auto-off.xmi` mit Filter. Live mit `vplug-u:a` geprüft.
- **17.11. Serialisierer/Cast** (`codecs.md`): `SerializeTask` (JSON/XMI → Text), `CastTask` (→ primitiv oder
  Klasse, streng); Fehler → Exception der Box bzw. „cast-failed“; Editor bietet „Cast/Serialisierer
  einfügen“. 248 Tests.
- **18.11. Konzept Drähte und Messaging** (`wires-and-messaging.md`, Entwurf 1, wartet auf Markus):
  Semantik heute (Lücken), Draht als Kanal (`WirePolicy`), Zeit-Operatoren, Join, Modelle
  `.flow`/`.flowdi`/`.flowbind`, Engine-SPI + Konformitätssuite, Regeln; 8 offene Fragen.
- **18.11. Feinschliff** (Polish-Worker): Log-Leiste zeigt auch `filtered` (debug), `cast-failed`
  (error), `exception` (warn) und `unhandled` (error) als Zeilen mit kurzem deutschem Text;
  Bedingungen im Inspektor (Filter, Weichen-Drähte) mit Auswahl „OCL / JavaScript“ statt URI und
  Textfeld in Monospace (Modellwerte bleiben, OCL wird nicht geschrieben); Bedingungen an Drähten
  unter der Typ-Pille, ohne Überlappung (auch bei 3+ Ausgängen); Typ-Pillen mit Kurznamen
  (`int`, `double` statt `integer`, `number`); Warnung „Schleife möglich“, wenn Werte einer Box
  (BROADCAST/STREAM) ohne Filter oder Weiche einen Eingang derselben Box erreichen (braucht die
  Typen des Katalogs, d. h. Server-Prüfung nach dem Speichern). Live (:1896, `vplug-p:a`): die
  Schleife changes → Log → setOn schwang tatsächlich endlos (an/aus alle ~100 ms) – Warnung
  berechtigt. „Cast einfügen“ im Browser geprüft: Cast → boolean zwischen den Enden, verdrahtet.
- Offen: Live-Ansicht (`live-view.md`); ~~Log-Leiste zeigt Ereignisse `filtered` nicht~~ – erledigt
  18.11. Kleinigkeiten: „Cast einfügen“ setzt den Knoten bei rückwärts laufendem Draht links oberhalb
  der Quelle (Drähte machen Schleifen); `cast-failed` trägt keinen Knotennamen (Log zeigt die id);
  Schleifen-Warnung im Editor erst nach dem Speichern (Editor-Prüfung ohne Katalog-Typen) – alle drei
  erledigt 19.11. ~~Palette mit catch/link/comment; generische
  RedTask-Felder; Filter + Bedingungen an Drähten~~ – erledigt 17.11.
- **War geplant für den Editor (erledigt, s. o.):** Box mit Selektor-Badge, Exception-Ausgang am Rand, Klasse aus
  „Modelle“ auf die Fläche ziehen, Instanzliste der Quelle.
- Auto-Layout (ELK) für Modelle ohne Koordinaten.
- Ausdrucks-Editor mit OCL-Prüfung (`@emfts/ocl.lsp.worker`).
- Vorschau des erzeugten `flows.json`; Rückgängig/Wiederholen (`emfts-command`).
- Feldbeschriftungen aus dem Modell statt „name (EString)“.

Laufzeit:
- Full-Deploy startet alle Flows neu (Anbieter melden sich kurz ab) → nur geänderte Tabs neu.
- Node-RED-4.0.9-Fehler beim Re-Deploy mit `catch`+`scope` upstream melden (Umgehung: zweistufig).
- Anbieter über REST (`restDispatcher`); Fehler im Flow sofort beantworten statt Zeitlimit.
- `STREAM`-Operationen anbieten; `STREAM` mit Argumenten an `ddsr-in`.
- AMQP; Selektor-Filter (LDAP).
- OCL-Typprüfung gegen eTypes (braucht T5 und O4); OCL arbeitet heute auf JSON.
- Noch nicht abgebildete BPMN-Elemente (Message/Signal, ParallelGateway, …), siehe Phase 1.

Betrieb / Klärung mit Markus:
- Server ohne Authentifizierung, nur `127.0.0.1` – vor Netzbetrieb klären.
- Pi: MQTT-Ereignisse (`DDSR_MQTT_URL`) nur auf Wunsch.
- Mark: Metamodell zur Ansicht geben (`metamodel.md`, `rules-in-flow.md`).
- Tickets T*/O* anlegen – wann?

## 6. Starten und prüfen

```sh
docker compose -f dev/docker-compose.yml up -d     # lokaler Broker :18887, Mosquitto :18830
pnpm -r build && pnpm --filter @ddsr-flow/server start   # http://127.0.0.1:1890/
pnpm test
```

Nach dem Zusammenführen neuer Pakete oder Exporte: `pnpm install`, `pnpm -r build`, Server **und**
Vite neu starten (Vite merkt sich fehlgeschlagene Importe; `--force` leert den Cache). Beim Stoppen
den Node-Prozess selbst beenden, nicht nur die `sh -c`-Hülle.

Koordinator wiederherstellen: `dev/coordinator.sh` (siehe `coordinator-brief.md`).

**18.11. (spät): Bündelung fertig (Schritt 1 + 2).** Metamodell: `flow` (BPMN-Kern), `instances` (inst),
`operators` (ops), `codecs`; Migration der `xsi:type` beim Laden (Sicherungen `data/flows-backup-2026-11-18-vor-split`
und `-vor-contrib`). 8 TSM-Bundles (instances, operators, codecs, lang-ocl, lang-js, signals, ddsr, red), Server
`GET /api/bundles`, `FLOW_BUNDLES_WITHOUT=<name>`; der Editor lädt den Editor-Teil je Bundle per TSM im Browser
(Palette, Panels, EPackages, Prüfung). Fehlt ein Bundle: Elemente „unbekannt“, Speichern verlustfrei oder gesperrt.
Tests **417 grün** (3 volle Läufe); `engine-ddsr/test/live.test.ts` (lokaler Stack) wackelt selten unter Last.
Noch im Kern: Sonderformen der Fläche (Box, Quelle, Filter, Log, Live-Chips), generierte Modellklassen im Editor-Build.

**18.11. (spät): Bündelung Schritt 3 – Formen der Fläche in den Bündeln.** Editor-Teile geben `shapes`
(`ShapeDef` je Klasse: Komponente `body`/`inner`/`live`, Größe, Ports, Griffe, Randereignisse; `engine-spi.md`
§6 „Formen auf der Fläche“). Box, Quelle, Live-Chips → instances; DDSR-Instanz, Farbe der Service-Task → ddsr;
Filter, Log → operators; Farbe, Ausgänge, ▶ inject → red. `FlowCanvas.vue` 796 → 579 Zeilen, nur noch
Grundformen, Drähte, Gesten. Screenshots vorher/nachher (5 Modelle, Fläche pixelgleich; ohne instances und
operators: wie vorher, nur die DDSR-Quelle ist jetzt die Grundform, weil ihre Form bei instances liegt).
Tests **424 grün** (+7 `shapes.test.ts`). Offen: Regeln von `connect` (Box, Instanz, Filter) und die
Typen der Ports (`types.ts`) noch im Kern; Live-Chips nur per Typprüfung, nicht live geprüft.


**18.11. (Koordinator): Schritt 3 übernommen** (b11f50e). Auf `main` gebaut, Typprüfung grün, 424 Tests: ein
voller Lauf grün, zwei Läufe mit 1–2 Ausfällen in `server.test.ts` („deploys a second model…“, Flur-Modell
teilt die Fake-Steckdose) und `engine-ddsr/test/live.test.ts` – beide einzeln grün, beide gegen den geteilten
lokalen Stack. Offen: diese zwei Tests unter Last stabil machen. Browser: `matter-steckdose` sieht aus wie vorher.

**18.11. Entscheidungen Markus:** (1) Bundle `ddsr` hängt von `instances` ab. (2) Log-Stufen-Farben am
Log-Blatt beheben (Aussehen ändert sich). (3) Bündelung weiter: generierte Modellklassen **und**
Verbindungsregeln/Anschlusstypen in die Bundles. (5) Signale über DDSR bleiben optional. (6) Kein Push, lokal.
(4) Nachrichten-Ereignis an der Ereignis-Weiche: noch offen, Rückfrage.
**18.11. Entscheidung Markus (4, Teil):** Nachricht kommt, bevor ein Token wartet: einstellbar, Standard wie
BPMN verwerfen. Befund DDSR (origin/snapshot): ein Ereignis einer Instanz ist eine Operation mit
`returnValue.delivery = BROADCAST` (ohne Argumente, abonniert statt gerufen, Overflow FAIL|DISCARD_OLDEST|BLOCK;
Java `@Broadcast Flow.Publisher<T>`) oder STREAM; Broker-`ServiceEvent`s sind nur Lebenszyklus. Die Matter-Verträge
auf dem Pi haben keine BROADCAST/STREAM-Operation (nur `getState`), daher Polling.
**18.11. (flaky-worker): die zwei wackelnden Tests stabil.** `server.test.ts` „deploys a second model…“: Ursache
nicht das Flur-Modell (es ruft nur `OnOff/on`, nie `toggle`), sondern der Full-Deploy von `hallway` startet den
laufenden Flow `toggle` neu; dessen Lauf schaltet die Fake-Steckdose 0,5 s und 2,5 s später. Kam der nächste
Deploy unter Last > 0,5 s später, zählte der Test drei Toggles. Jetzt wartet der Test auf das Ende dieses Laufs
(`FLOW DONE`), dann zählt er nur den neuen Lauf (`after=false` jetzt fest). `engine-ddsr/test/live.test.ts`:
das Zurückziehen von a muss innerhalb des 1-s-Timers ankommen; unter Last (voller Lauf, geteilter Broker) kann es
länger dauern, dann feuert der dritte Timer (nachgestellt: 1,5 s Verzögerung vor `a.stop()` → genau dieser
Fehler). Jetzt eine `HoldableClock` (Wanduhr, SPI-Clock): für diesen Schritt hält sie die Timer bis zum Ende der
Aktivierung; alle anderen Timer laufen echt. Dazu ein Lauf-Tag mit Trennzeichen (`e<pid>-<zeit>-`), damit kein
Tag Präfix eines anderen ist. 5 volle Läufe grün.

**18.11. (Koordinator): Broker auf dem Pi aktualisiert** (Freigabe Markus, „mit Sicherung vorher“). Sicherung:
Pi `~/backup-2026-11-18-vor-broadcast` (alter `broker.jar` vom 5.11., `/var/lib/ddsr-broker`, `env.conf`,
`/opt/matter-model`, Image-Tag `matter-runtime:backup-2026-11-18-vor-broadcast`), lokal
`~/dev2/backup/matter-model-2026-11-18-vor-broadcast.tgz`. Neu: `broker.jar` aus Image
`eclipsefennec/emf.services:broker-0.1.0.202611152113-SNAPSHOT` (BROADCAST, Streams über REST);
`env.conf` + `DDSR_AUTH_MODE=none` (neuer Standard wäre bearer). Vorher lokal mit Kopie des Pi-Zustands geprobt.
Danach: 47 Verträge / 39 Implementierungen (vorher 45/37; neu nur broker-eigene `ddsr-tags` und ein BrokerXxx),
`matter-steckdose` aktiv nur auf 2/1. Bekannt: `OclParserSupport` startet nicht (Build von Marc) → Invarianten
werden beim Registrieren nicht geprüft. Rückweg: alten Jar + State-Tarball zurück, Zeile AUTH_MODE löschen.
Nächstes: Matter-Runtime `stateChanges(): BROADCAST <Cluster>` (matter-worker, nur lokal; Deploy macht der Koordinator).
**18.11. (motion-worker): Beispiel Bewegungsmelder (Ereignis als BROADCAST).** Virtueller Melder
`flow.test.MotionSensor` (`getState` VALUE, `movements` BROADCAST/DISCARD_OLDEST; `vmotion:<name>`, Eigenschaft
`room`), `startVirtualMotionSensor` + `trigger()`, Skript `virtual-motion.mjs` (Enter oder `POST :18990/motion`).
Beispiel `docs/examples/bewegungsmelder-licht.{xmi,flowdi,flowbind}`: Box nur mit `movements ⇉ Movement` →
an → Steckdose → 30 s RESTART → aus; nur vorhandene Elemente. Test `engine-ddsr/test/motion.test.ts`
(lokaler Stack). Im Editor auf eigenem Server (1951/5251) geprüft und deployt: an nach ~0,1 s, aus 30,2 s
nach der letzten Bewegung, Küche ohne Wirkung. Anleitung und Lücken: `wires-and-messaging.md` §9 „Beispiel
Bewegungsmelder“ (Strukturwerte nur als JSON-Text; `MessageEventDefinition` und Korrelation fehlen für die
Ereignis-Weiche; Schlüssel von `timerMode` nicht einstellbar).

**18.11. (Koordinator): Matter-Runtime auf dem Pi mit `stateChanges`.** `~/dev2/matter-model` (kein Git;
Sicherung siehe oben) von matter-worker: neues `services.ecore` (Broker 15.11.), je Cluster
`stateChanges(): BROADCAST <Cluster>` (DISCARD_OLDEST, upperBound -1), SSE `GET /nodes/<n>/<e>/<Cluster>/stateChanges`
(CloudEvent broadcast, Daten = XMI ServiceInvocationResult; `?format=json` nur für curl). Deploy: `deploy/deploy.sh`,
Container mit gleichen Optionen neu (`--network host --restart unless-stopped -v /opt/matter-shell:/root`, Env
HTTP_PORT/DDSR_BROKER/DDSR_ADVERTISE). Alte Vertragsversionen (alter sd1) per DELETE `/catalog/<name>?fingerprint=`
entfernt → 47/39 wie vorher. Melder 1/2 und 6/2 liefern `occupancy.occupied`. Offen: ddsr-flow liest BROADCAST nur über
MQTT, nicht REST/SSE; Nutzlastmodell `clusters.ecore` (CSA-Lizenz, nicht ins Repo) → sse-worker.
**18.11. (bundle4-worker): Bündelung Schritt 4 – Entscheidungen Markus 1–3 und Kleinkram.** (1) `ddsr` hängt
von `instances` ab (`package.json`, `tsm.json` `dependencies`, Server, Editor); ohne instances lädt ddsr nicht,
Log und `GET /api/bundles` (`skipped`) sagen warum; die DDSR-Quelle nimmt die Quellen-Form von instances direkt,
ohne instances ist sie „unbekannt“. (2) Log-Stufen-Farben am Log-Blatt sichtbar (debug grau, info blau, warn
gelb, error rot; auch das Blatt-Symbol). (3) Generierte Klassen je Bündel: `@ddsr-flow/model/core` (flow,
flowdi, flowbind) und Einstiege `/instances`, `/operators`, `/codecs`, `/ddsr`, `/red`; Editor-Kern nur `/core`,
Objekte von Bündel-Klassen über `newObject`; erste Ladung des Editors 2 640 075 → 2 551 452 Byte (gzip
726 220 → 714 709). (4) Verbindungsregeln und Anschlusstypen als Beitrag `EditorBundle.wires` (Typen,
Weitergabe, Umleitung des Exception-Ausgangs, Regeln je Stufe); Golden-Test: dieselben Ergebnisse und Meldungen.
(5) Prüf- und Laufzeitmeldungen deutsch (m2t, Node-RED, DDSR-Quelle, Auslösen; „red-4: der Node-RED-Knoten ist
nicht verdrahtet“); `metamodel.md` mit `inst:`/`ops:`/`codecs:`. Screenshots vorher/nachher: Fläche gleich bis auf
die Log-Farben. Tests **440 grün** (2 volle Läufe). Offen: Cast-/Ausdrucks-Meldungen der Laufzeit und Zeitspuren
der Konformität (`no result within`) noch englisch; `instance.ts` (Zeilen), `boxes.ts`, `codec.ts`, `red.ts` als
SDK-Helfer im Kern (ohne generierte Klassen).

**18.11. (Koordinator): Bewegungsmelder auf dem Pi läuft bis in den Flow.** sse-worker übernommen (BROADCAST/STREAM
über REST/SSE in `packages/messaging`, Nutzlast ohne Modell generisch als JSON; mit `DDSR_FLOW_MODELS` voll).
461 Tests. Lese-Flow `melder-pi` (Datenordner des Servers, nur Log, schaltet nichts) deployt: `matter:1/2`, `matter:6/2`
aktiv, Werte kommen als push (`stateChanges`) mit `occupancy.occupied`, `online`. Echte Bewegung noch nicht gesehen.

**18.11. Entscheidung Markus: Get-/Set-Knoten statt Attribut-Ausgänge.** Ein Attribut ist kein Ereignis; Attribut-
Ausgänge am Rand der Box haben keinen klaren Auslöser. Neu im Bündel `operators`: **Get** (typisierter Pfad über
Features, z. B. `occupancy` ▸ `occupied`; Ausgang hat den Typ des letzten Features; fehlender Wert: verwerfen
oder Ausnahme-Ausgang, Standard verwerfen) und **Set im Wert** (Kopie mit geänderter Eigenschaft). `sourceFeature`
an der Box bleibt im Modell (alte Flows), der Editor bietet es nicht mehr an. Set an einer Instanz = Aufruf einer
Setter-Operation (gibt es schon); eigene Instanzen mit eigenem Zustand: späteres Thema. **Wertform vereinheitlichen:**
Enums überall als Literal-Name (`getState` lieferte Zahl, `stateChanges` Namen). Worker: getset-worker, shape-worker.

**18.11. (Koordinator): Get/Set und Wertform fertig.** Übernommen: shape-worker (Enums überall als Literal, eine
Stelle `withLiterals` in `plain-values.ts`; Ursache: JSON der Matter-Runtime schreibt Zahlen, XMI Namen),
getset-worker (`ops:GetTask` „Holen“, `ops:SetTask` „Setzen“, `ops:PathStep`, `MissingValue` DROP/EXCEPTION,
FailureKind `path`, Pfad-Panel), models-worker (`GET /api/models`, `/api/models/content` nur für diesen Rechner,
CSA-Lizenz; Editor lädt die Nutzlast-Modelle des Katalogs; Klassen in Unterpaketen werden gefunden). Eigener
Fix: GET mit STREAM/BROADCAST ist keine Zustandslesung (stateChanges-SSE endet nie). Tests **493 grün** (2 Läufe).
Server läuft mit `DDSR_FLOW_MODELS` (Matter-Modell). `melder-pi` hat jetzt „belegt?“ (occupancy.occupied, Draht
boolean) → Log „Belegt“; live `Belegt: false` für 1/2 und 6/2. Offen: Matter-Runtime-JSON sollte Literale
schreiben; `featureMap` drei Formen; Datentypen aus types.ecore (Uint16, Map32) noch nicht in den Typfamilien
(`family` über instanceClassName); Node-RED-Abbildung von Get/Set (change); 404-Anfragen für unbekannte Pakete
je Katalogladen; Pi-Broker hat kein `/models`.

**18.11. Matter-Runtime: JSON mit Literalen.** matter-json-worker: JSON schreibt Enums als Literal (wie XMI),
`featureMap` überall Zahl (Modell: `types:Map32`; lesbar über das Feature-EEnum), Bitmap-Klassen bleiben Objekte;
unbekannte Enum-Zahl im XMI → `unknown`. Auf dem Pi eingespielt (deploy/deploy.sh, Container neu mit denselben
Optionen). Sicherungen: Pi `~/backup-2026-11-18-vor-json-literals/opt-matter-model.tgz`, Image-Tag
`matter-runtime:backup-2026-11-18-vor-json-literals`; lokal `~/dev2/backup/matter-model-2026-11-18-vor-json-literals.tgz`.
Geprüft: `1/2` OccupancySensing `"PIR"`, `featureMap: 2`, `online: true`; `melder-pi` hat sich selbst neu verbunden.
**Entscheidung Markus 18.11.:** Produktsprache Englisch (Oberfläche, Meldungen); Usability-Runde (Icons, Kopieren/Einfügen,
Layout nach Daanse Board) nach der Umstellung.

**18.11. Englisch, Typen, Licht-Flow.** english-worker übernommen (alle sichtbaren Texte und Meldungen englisch,
Golden-Test: gleiche Entscheidungen 1225 erlaubt/2441 verboten, 933 Meldungen 1:1), types-worker (eigene
Datentypen wie Uint16/Map32 über instanceClassName in die Familien; Get/Set nach Node-RED als change/switch/function;
404-Merkliste 10 min im Editor; Datei-Cache nach mtime im Server; „Forward ref UNRESOLVED“ als eine Zeile je Ladung).
Tests **515 grün** (2 Läufe). Neuer Flow `melder-licht` (Datenordner; Beispiel `docs/examples/melder-licht-pi.*`):
Melder `1/2` → Holen `occupied` → Weiche: true → Signal `presence` → `2/1 on`; false → Ereignis-Weiche: 30 s → `2/1 off`
oder `presence` → Ausschalten abgebrochen. Deployt; geprüft ohne Bewegung: nach 30 s `off` an `2/1` (war schon aus).
Läuft: ux-worker (Icons, Kopieren/Einfügen, Layout nach Daanse Board).

**18.11. Usability (ux-worker) übernommen.** Icons Material Symbols (`@material-symbols/svg-400` 0.48.2, wie im
Daanse Board, aber als SVG im Bundle, kein CDN); Kopieren/Ausschneiden/Einfügen/Duplizieren über die System-
Zwischenablage (auch zwischen Tabs), Mehrfachauswahl (Shift+Klick, Shift+Rahmen), Kontextmenü, Undo/Redo
(neu, `FlowDocument`; Inspector-Änderungen noch keine Undo-Schritte); Layout mit Token nach Daanse (Rollen-Farben,
Typo-Skala), Panels einklappbar und in der Breite verstellbar, dunkles Thema. „⚡ exception“, ein Text für fehlenden
Pfad (Engine und Node-RED). Tests **530 grün** (2 Läufe). Offen: Box-/Quell-Formen ohne neues Kopf-Icon; Einfügen
per Menü braucht `navigator.clipboard` (localhost/HTTPS).

**25.11. Ausdrucksfeld mit CodeMirror (code-editor-worker).** Alle Ausdrücke im Inspektor sind ein Feld `CodeField`
(CodeMirror 6, Versionen wie im Daanse Board: state 6.7.4, view 6.43.11, language 6.13.1, lsp-client 6.3.0 …;
`lang-javascript` 6.2.5): Bedingungen, Skript, Trigger-Wert, Box-Selektor, Wächter, Setzen, New. Hervorhebung OCL/JS,
Vervollständigung aus dem ankommenden Typ (`self.`/`payload.` mit Pfaden, Variablen je Rolle, `->`-Operationen,
Instanz-IDs, Tag-Pfade), Lint (OCL-Language-Server im Web Worker aus `@emfts/ocl.langium`, Langium 3.5;
unbekannte Features; JS-Syntax). Schreiben wie bisher bei Verlassen/Enter. Größe: Start-JS +9 KiB (gzip +5);
CodeMirror-Chunk 462 KiB (gzip 154) beim ersten Ausdruck, Worker 781 KiB (gzip 171) beim ersten OCL-Fokus.
Details `engine-spi.md` (Editor-Teile). Offen: Node-RED-Code-Felder noch Textarea; Hover/Signaturen des
Servers nicht genutzt; die Server-Vervollständigung kennt das Modell nicht (das Modell bleibt im Editor, wie die
Cube-Metadaten im Board).

### Server auf dem Pi (seit 24.11.2026, Freigabe Markus)
- Container `ddsr-flow` auf `192.168.60.106`, `--network host`, Port 1890 (Editor und API), Neustart `unless-stopped`.
  Image `ddsr-flow:2026-11-24` aus `node:22-bookworm-slim` (für armv7 gibt es kein Node-24-Image; Node 22 ist geprüft).
- Bauen: `pnpm --filter @ddsr-flow/server deploy --prod <dir>`, `data/ test/ src/` entfernen, nach `/opt/ddsr-flow/build/app`,
  dort `docker build -t ddsr-flow:<datum> .` (Dockerfile in `/opt/ddsr-flow/build`). Reines JS: Node-RED nimmt ohne natives
  `@node-rs/bcrypt` `bcryptjs`.
- Daten `/opt/ddsr-flow/data`. Matter-Modelle nur lesend aus `/opt/matter-model/model` (`DDSR_FLOW_MODELS`); sie gehen nur an
  Anfragen vom Pi selbst.
- Gemessen: Start ca. 60 s, danach ca. 190 MB RAM. `--memory 300m` greift nicht (Kernel ohne Memory-Cgroup). Der Pi hat danach
  ca. 300 MB frei, Swap ca. 600 MB belegt.
- Die API hat keine Anmeldung: jeder im VLAN 60 kann Flows deployen (auch JavaScript-Ausdrücke).
- Payload-Modelle beim Broker (24.11., Freigabe Markus: das Pi-Netz ist abgeschlossen, die CSA-Lizenz spielt dort keine
  Rolle): Shelly und Victron geben ihr Modell jetzt wie Zigbee mit `PUT /models` an den Broker und pinnen es in jedem
  Vertrag (`/opt/{shelly,victron}-model`, Backup Pi `~/backup-2026-11-24-model-pins`, lokal `*.bak-20261124`). Der Broker
  ergänzt den Pin auch in schon vorhandenen Verträgen. Der Server gibt das Modell des Brokers jetzt auch an einen Editor
  auf einem anderen Rechner (13220ce); lokale Dateien weiter nur an den eigenen Rechner. **Offen: Matter.**
  `clusters.ecore` hat 3 MB, der Broker nimmt bei `PUT /models` höchstens 1 MiB (`WireBody.MAX_BYTES`, fest).
  Wege: je Cluster-Unterpaket ein Modell (größtes 178 KB), ein Model Atlas, oder die Grenze in emf.services anheben.
  **Gelöst 24.11.:** emf.services PR #318 (`models.max.bytes` / `DDSR_MODELS_MAX_BYTES`, Sign-off vwfox
  <markus.hochstein@software-hochstein.de>). Pi-Broker: altes Jar (18.11.) mit nur dem neuen `broker.rest` (EMF-Importbereiche
  auf 2.44/2.41 zurückgesetzt), `DDSR_MODELS_MAX_BYTES=8388608` in `ddsr-broker.service.d/env.conf`. Ein voll neu aufgelöstes
  Jar (EMF 2.46, neue m2x-OCL) lehnt den eigenen Tags-Dienst ab (`scopesNeedAPerCallScheme` in Modus none) – Fehler in
  emf.services, nicht in #318; liegt als `broker-full-reresolve.jar` im Backup `~/backup-2026-11-24-broker-models-limit`.
  Matter-Runtime gibt `types` und `clusters` an den Broker und pinnt beide (8 Verträge); Backup
  `~/backup-2026-11-24-matter-model-pins`, Image-Tag `matter-runtime:backup-2026-11-24-vor-model-pins`.
- Laptop: Deploy-Markierungen liegen in `packages/server/data/deployed-moved-to-pi-2026-11-24/`; der Laptop-Server
  startet keine Flows mehr. Backup Pi `~/backup-2026-11-24-vor-flow-engine`, Laptop `~/dev2/backup/ddsr-flow-server-data-2026-11-24-vor-pi.tgz`.

**27.11. Katalog-Cache (Tastendruck 1–3 s auf dem Pi).** Ursache: der Katalog des Brokers (XMI, 237 KB) wurde
alle 30 s und bei jedem Registry-Ereignis neu geholt und geparst, in `Broker` und `Messaging` je einmal, je
FlowClient; ein Parse blockiert den Event-Loop auf dem Pi ~1 s, ein Befehl wartete darauf. Neu: `CatalogStore`
(`packages/catalog/src/catalog-store.ts`), **ein Cache je Broker-URL** im Prozess (`sharedCatalogStore`, Zählung der
Nutzer, freigegeben bei `close`), gemeinsam für `Broker`, `Messaging` und alle FlowClients/Deployments; der Editor-
Server nutzt denselben. **Ein Parse je Änderung:** `Messaging.registry()` nimmt die typisierte Registry aus dem
geparsten Katalog (beide Wege lesen mit dem generierten Paket aus `@ddsr/model`); ein unveränderter Text wird nicht
neu geparst. **Mit Ereignissen (SSE/MQTT) kein TTL;** ein Ereignis und `RESYNC` starten ein Nachladen im Hintergrund
(Entprellung 300 ms, `debounceMs`; Ereignis während des Ladens → genau ein weiteres Laden danach). Bis dahin liefert
der Cache den alten Katalog (stale-while-revalidate); nur das erste Laden und `force` (`?refresh` im Editor) warten.
Die Zuhörer von `watch()` bekommen das Ereignis erst nach dem Nachladen (sie lesen dann den neuen Katalog). Ohne
Ereignisse: TTL (`catalogTtlMs`, Vorgabe 30 s) startet das Nachladen im Hintergrund, kein Warten. Fehlgeschlagenes
Nachladen: alter Katalog bleibt, eine Log-Zeile. `DdsrConnector` liest ohne `registry(true)`; Abfrage und die
Nachlese 500/2000 ms nach einem Ereignis holen nur den Text, geparst wird nur bei Änderung. `FlowProvider` nimmt
einen eigenen Cache (`catalogStore: 'private'`), weil er den Vertrag aus der Registry herausnimmt. Tests **544 grün,
1 übersprungen** (neu: `catalog-store.test.ts`, `catalog-sharing.test.ts`, `connector-catalog.test.ts`; sie zählen
Abrufe und Parses). Auf dem Pi noch nicht eingespielt.
