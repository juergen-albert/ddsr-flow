# Bündel-Shop: Bündel aus signierten Repositories nachinstallieren (Konzept, Stand 2026-11-26)

Freigegeben durch Markus („App Store umsetzen“). **Gebaut (2026-11-26): Schritte 1, 2 und 4 von §8**, siehe §10,
und **Schritt 3 als WASM-Laufzeit** (Stufe `restricted`), siehe §11: die Rechte von WASM-Bündeln **werden
durchgesetzt**, und **Schritt 5** (SES, Stufe `trusted`, Features), siehe §12: JS-Bündel aus `trusted`-Repositories
laufen je in einem SES-Compartment mit Rechten, die durchgesetzt werden; JS-Bündel aus `core`-Repositories laufen im
Server-Prozess mit allen Rechten (nicht durchgesetzt). Es fehlt der Node-Sandbox-Prozess für fremde JS-Bündel (Stufe
`restricted`: nur WASM).

Ziel: Engine-Bündel (Handler, Sprachen, Codecs, Editor-Teile, eigene EPackages) ohne neuen Build
von ddsr-flow nachinstallieren. Die Bündel kommen aus Repositories, die der Admin einträgt. Jedes
Repository hat ein Schlüsselpaar; die Anwendung kennt den öffentlichen Schlüssel und installiert nur,
was das Repository signiert hat. Fremde Bündel laufen mit eingeschränkten Rechten.

## 1. Ausgangslage

| Was | Stand |
|---|---|
| Laden der Bündel | TSM (`@eclipse-daanse/tsm` 0.1.0-next.1, `ModuleLoader`), Server und Editor; auf dem Pi `GET /api/bundles` → `"mode":"tsm"` |
| Manifest | `tsm.json` je Paket (`id`, `version`, `entry` = `dist/tsm.js`, `dependencies`, `provides`) |
| Welche Bündel | fest im Code: `SERVER_BUNDLES` (`packages/server/src/bundles.ts`) |
| Start/Stopp zur Laufzeit | da (`LoadedBundles.start(manifest)`, `stop(id)`); Modelle ohne Handler halten an und laufen weiter, wenn der Handler zurückkommt. Kein HTTP-Endpunkt, nur Tests rufen `start` |
| Editor-Teil eines fremden Bündels | `bundle-loader.ts` importiert eine unbekannte `editor`-URL selbst; der Server liefert aber nur mitgebaute Bündel |
| Repositories in TSM | `PluginRegistry`: `addRepository({ id, name, url, token?, enabled?, priority? })`, `discoverAll`, `findModule(id, range)`, `checkUpdates`, eigene `fetchFn`. Aufbau: `<url>/index.json` (`RepositoryIndex`: `name`, `modules`), `<url>/<id>/manifest.json` |
| Pakete aus mehreren Bündeln | TSM-Features: `installFeature` (alles oder nichts), `unsatisfiedRequirements` |
| Gemeinsame Bibliotheken | TSM `sharedLibraries: 'runtime' \| 'import-map'` |
| Signaturen, Prüfsummen | in TSM nicht vorhanden |

## 2. Repository

Ein Repository ist ein statischer Ordner hinter einer URL (GitHub Pages, nginx, Ordner auf dem Pi).
Aufbau wie bei der TSM-`PluginRegistry`, ergänzt um Signatur und Prüfsummen:

```
<url>/
  index.json                 Index, signiert
  index.json.sig             Signatur von index.json (Ed25519, base64)
  <id>/<version>/
    manifest.json            TSM-Manifest + files (Prüfsummen) + permissions
    server.js                Engine-Teil, eine ESM-Datei
    editor.js                Editor-Teil, eine ESM-Datei (optional)
    model/<name>.ecore       eigene EPackages (optional)
  <id>/manifest.json         neueste Version (für die PluginRegistry)
```

`index.json`:

```json
{
  "name": "Beispiel-Bündel",
  "repository": "acme",
  "revision": 42,
  "updatedAt": "2026-11-26T10:00:00Z",
  "expires": "2027-02-26T10:00:00Z",
  "modules": ["@acme/flow-qvt"],
  "entries": [
    { "id": "@acme/flow-qvt", "version": "1.2.0", "manifest": "@acme/flow-qvt/1.2.0/manifest.json",
      "sha256": "…" }
  ],
  "nextKey": null
}
```

`manifest.json` (TSM-Manifest, ergänzt):

```json
{
  "id": "@acme/flow-qvt", "name": "QVT-Transformation", "version": "1.2.0",
  "description": "…",
  "entry": "./server.js",
  "editor": "./editor.js",
  "models": ["./model/qvt.ecore"],
  "dependencies": ["@ddsr-flow/engine-instances"],
  "requires": { "@ddsr-flow/engine-spi": "^1.0.0" },
  "provides": [{ "id": "flow.engine.ElementHandler" }],
  "permissions": ["engine:handler", "ddsr:invoke:matter/*"],
  "files": { "server.js": "sha256-…", "editor.js": "sha256-…", "model/qvt.ecore": "sha256-…" }
}
```

- **Eine Datei je Teil.** Der Bau bündelt alle eigenen Module in eine ESM-Datei (esbuild/Vite).
  Grund: der Browser führt den geprüften Code über eine Blob-URL aus (§4), dort gehen relative
  Imports nicht.
- **Gemeinsame Bibliotheken bringt das Bündel nicht mit**, es importiert sie nur:
  `@ddsr-flow/engine-spi`, `@emfts/core`, `vue` u. a. (Liste `SHARED` im Server, §6). `requires`
  nennt die Versionen, die es braucht; passt eine nicht, installiert der Server nicht.
- **Ein Bündel ist an seine Version gebunden.** Ein Update ist eine neue Version im eigenen Ordner;
  eine veröffentlichte Version ändert sich nie.

## 3. Signatur und Vertrauen

### Kette

```
öffentlicher Schlüssel (in der Anwendung)
  └─ prüft index.json.sig → index.json
       └─ sha256 je Eintrag → manifest.json
            └─ files: sha256 je Datei → server.js, editor.js, model/*.ecore
```

Eine Signatur deckt das ganze Repository ab. Verfahren: **Ed25519** über WebCrypto
(`crypto.subtle.verify`). Node 22 kann es (geprüft: `v22.22.2`), alle aktuellen Browser ebenso. Die
Prüfung ist ein eigenes kleines Paket **`@ddsr-flow/bundle-trust`**, gleich für Server und reine
Browser-Apps (z. B. Daanse Board).

### Prüfung beim Laden eines Repositorys

1. `index.json` und `index.json.sig` laden; Signatur mit dem hinterlegten Schlüssel prüfen.
2. `repository` im Index = ID des Eintrags (ein Index lässt sich nicht unter einem anderen
   Repository ausliefern).
3. `revision` ≥ zuletzt gesehene Revision dieses Repositorys (Schutz vor alten Ständen, Replay).
   Die Revision steht in `/data/bundles/state.json`.
4. `expires` nicht überschritten (Schutz davor, dass jemand neue Stände zurückhält).
5. Beim Installieren: Prüfsumme des Manifests aus dem Index, dann jede Datei aus `files`.

Schlägt ein Schritt fehl: nichts wird installiert, das Repository steht in der Shop-Seite rot mit
dem Grund. Bereits installierte Bündel laufen weiter (ihre Dateien wurden bei der Installation geprüft
und liegen lokal).

### Woher die Schlüssel kommen

1. **Eingebaut:** `packages/server/trusted-repositories.json` (`id`, `name`, `url`, `publicKey`,
   `trust`). Kommt mit dem Build; gilt überall gleich. Hier steht mindestens unser eigenes
   Repository.
2. **Vom Admin ergänzt:** Shop-Seite, URL + öffentlicher Schlüssel. Die Seite zeigt den
   Fingerabdruck (SHA-256 des Schlüssels, kurz) zum Vergleich mit dem, den der Betreiber nennt.
   Gespeichert in `/data/bundles/repositories.json`.

`FLOW_BUNDLES_TRUST=builtin` schaltet Stufe 2 ab: nur eingebaute Schlüssel.

### Schlüsselwechsel und Verlust

- **Wechsel:** der Index trägt `nextKey` (neuer öffentlicher Schlüssel), signiert mit dem alten. Die
  Anwendung nimmt ihn an und prüft ab dem nächsten Index, der mit dem neuen signiert ist, nur noch mit
  dem neuen.
- **Verlust oder Diebstahl des privaten Schlüssels:** Repository entfernen, mit neuem Schlüssel neu
  eintragen. Eingebaute Schlüssel: neuer Build.

### Werkzeuge für Betreiber

- `dev/bundle-keygen.sh <name>`: Schlüsselpaar; privater Schlüssel nur lokal, nie im Repository.
- `dev/publish-bundle.sh --key <privat> --repo <ordner> <paket>`: baut die Teile als je eine
  ESM-Datei, rechnet die Prüfsummen, schreibt Manifest und Index (Revision + 1), signiert.

### Was die Signatur sichert und was nicht

- Gesichert: Herkunft und Unverändertheit. Ein fremder Server unter derselben URL, eine geänderte
  Datei auf dem Webspace, ein Angreifer im Netz: die Prüfung schlägt fehl.
- Nicht gesichert: dass der Betreiber nichts Schädliches signiert. Dafür sind die Rechte (§5) da.

## 4. Reine Browser-Anwendungen

Dasselbe Repository, dieselbe Prüfung (`@ddsr-flow/bundle-trust`). Unterschiede:

- **Vertrauensbasis ist die Herkunft der App.** Der öffentliche Schlüssel steckt im JavaScript der
  App; wer deren Webserver kontrolliert, kann ihn tauschen. Mehr als „App über HTTPS vom eigenen
  Server“ (oder installierte PWA) geht im Browser nicht.
- **Genau den geprüften Code ausführen:** Bytes laden → Prüfsumme prüfen → Blob-URL
  (`URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))`) → `import()`. Kein zweites
  Laden über die ursprüngliche URL. Das Modul geht als `container` an TSM.
- **Gemeinsame Bibliotheken:** über die Import-Map der App (TSM `sharedLibraries: 'import-map'`).
- **CORS:** das Repository sendet `Access-Control-Allow-Origin`. **CSP:** `script-src` braucht `blob:`.
- **Speicher je Browser:** installierte Bündel, ergänzte Schlüssel, letzte Revision in IndexedDB.
  Zentrale Verwaltung nur über einen Server oder eine Konfiguration vom Webserver der App.
- **Keine Sandbox:** ein Editor-Teil läuft mit den Rechten der Seite (Tokens, Daten). Teile ohne
  Oberfläche könnten in einen Worker.

Im ddsr-flow-Editor: der Server lädt und prüft; der Editor bekommt die Dateien vom eigenen Server
und prüft zusätzlich selbst gegen die Prüfsummen des Manifests (schützt auch gegen Änderungen unter
`/data/bundles` auf dem Pi).

## 5. Rechte der Bündel auf dem Server

Ein Bündel im Server-Prozess kann ohne Gegenmaßnahmen alles: `node:fs`, `process.env`, `fetch`,
`child_process`, globale Objekte ändern. `node:vm` ist keine Sicherheitsgrenze.

### 5.1 Rechte im Manifest

`permissions` im Manifest (signiert, also nicht nachträglich änderbar):

| Recht | Bedeutung |
|---|---|
| `engine:handler`, `engine:language`, `engine:codec`, `engine:connector`, `engine:rule` | darf Dienste dieser Art anmelden |
| `ddsr:read:<provider>/<contract>` | DDSR lesen/abonnieren, Muster mit `*` |
| `ddsr:invoke:<provider>/<contract>` | DDSR-Operationen aufrufen (Geräte schalten) |
| `net:<origin>` | ausgehendes HTTP(S) zu diesem Ursprung |
| `storage:own` | eigener Datenordner `/data/bundle-data/<id>/` |
| `editor:ui` | Editor-Teil (Palette, Inspektor) |

- Die Shop-Seite zeigt die Rechte vor der Installation. Ein Update mit mehr Rechten braucht eine neue
  Zustimmung des Admins.
- Durchgesetzt werden die Rechte durch §5.2 und §5.3, nicht durch die Liste selbst.
- Erteilte Rechte stehen in `/data/bundles/installed.json`.

### 5.2 Nur Fähigkeiten übergeben (Hardened JavaScript, SES)

SES (Endo):

- `lockdown()` friert die eingebauten Objekte ein: kein Bündel ändert `Array.prototype` & Co.
- Jedes Bündel in einem eigenen **Compartment**. Der `importHook` lässt nur die gemeinsamen
  Bibliotheken zu (`@ddsr-flow/engine-spi`, `@emfts/core`, …), keine `node:*`-Module.
- Globale Objekte nur nach Recht: `fetch` als Hülle, die nur die `net:`-Ursprünge zulässt; der
  DDSR-Zugang als Proxy, der nur die `ddsr:`-Muster zulässt; Dateien nur über einen Dienst für den
  eigenen Ordner.

Grenzen: kein Schutz gegen Endlosschleifen und Speicherverbrauch (gemeinsamer Event-Loop).
`lockdown()` wirkt auf den ganzen Prozess; ob `@emfts/core`, Node-RED und Langium damit laufen, ist
offen (bei Node-RED skeptisch) → Versuch, bevor die Stufe trusted gebaut wird. **Ergebnis (§12):** alles läuft unter
`lockdown()` (zwei kleine Anpassungen für TSM), die ganze Testreihe ebenso.

### 5.3 Sandbox-Prozess

Ein eigener Node-Prozess für alle fremden Bündel (einer, nicht einer je Bündel: RAM des Pi):

- Permission Model von Node: `node --permission --allow-fs-read=<bündel> --allow-fs-write=/data/bundle-data`;
  ohne `--allow-child-process`, `--allow-worker`, `--allow-addons`, `--allow-wasi`. Das setzt Node
  selbst durch, auch wenn ein Bündel SES umgeht. Netz deckt das Permission Model in Node 22 nicht ab
  (geprüft: keine `--allow-net`) → `fetch`-Hülle und Docker-Netz.
- `--max-old-space-size` für Speicher; der Hauptprozess beendet den Sandbox-Prozess bei einer
  hängenden Schleife (Zeitlimit je Aufruf) und startet ihn neu. Die Engine läuft weiter; Modelle mit
  Elementen der Sandbox halten an, wie beim Stopp eines Bündels.
- In der Sandbox je Bündel ein SES-Compartment (Schutz der Bündel voreinander).
- RPC-Schicht: Handler, Sprachen, Codecs der Sandbox erscheinen im Hauptprozess als Stellvertreter
  unter denselben SPI-IDs. Token und Werte gehen serialisiert über die Grenze (JSON-Codec des Bündels
  codecs). Kosten: etwa 1 ms je Aufruf, 30–50 MB RAM für den Prozess.

### 5.4 Vertrauensstufen

| Stufe | Wer | Wo | Schutz |
|---|---|---|---|
| `core` | eigene Bündel, mit unserem Schlüssel signiert | Server-Prozess, wie heute | Signatur |
| `trusted` | Repositories, denen der Admin ausdrücklich voll vertraut | Server-Prozess, SES-Compartment | Signatur, Import-Liste, Rechte |
| `restricted` (Standard) | alle anderen | Sandbox-Prozess, je Bündel ein Compartment | wie trusted + Permission Model, Speicherlimit, Abbruch |

Die Stufe gehört zum **Repository-Eintrag**, nicht zum Bündel: ein Bündel kann sich nicht selbst
höher einstufen.

Bleibt offen (lässt sich nicht verhindern): ein Bündel sieht und ändert die Token, die durch seine
Elemente laufen; mit `ddsr:invoke:…` kann es Geräte schalten. Deshalb Rechte so eng wie möglich.

## 6. Server

### Ablage (`/data` ist auf dem Pi beschreibbar, `/app` nicht)

```
/data/bundles/
  repositories.json          vom Admin eingetragene Repositories (url, publicKey, trust, enabled)
  state.json                 letzte Revision je Repository
  installed.json             installierte Bündel: id, version, Repository, erteilte Rechte, aktiv
  <id>/<version>/            geprüfte Dateien (manifest.json, server.js, editor.js, model/)
/data/bundle-data/<id>/      eigener Datenordner eines Bündels (storage:own)
```

### Ablauf

- **Start:** eingebaute Bündel (`SERVER_BUNDLES`) wie heute, danach die installierten aktiven aus
  `installed.json` (Dateien erneut gegen die Prüfsummen geprüft). Eigene EPackages der Bündel werden
  vor dem Start ihres Bündels angemeldet.
- **Installieren:** Index prüfen (§3) → Abhängigkeiten auflösen (fehlende aus den Repositories mit,
  in einem Schritt; sonst nichts) → Dateien laden und prüfen → nach `/data/bundles/<id>/<version>/`
  → EPackages anmelden → `bundles.start(manifest)` (bzw. in der Sandbox). Kein Neustart.
- **Update:** neue Version daneben installieren, alte stoppen, neue starten; bei Fehler zurück auf
  die alte. Die alte Version bleibt bis zum nächsten erfolgreichen Start liegen.
- **Deinstallieren:** stoppen, Eintrag entfernen, Ordner löschen. Der Datenordner bleibt (Löschen
  auf Wunsch). Modelle, die das Bündel brauchen, halten an und zeigen den Grund.
- **Gemeinsame Bibliotheken (Server):** Liste `SHARED` mit Paket und Version. Der Server löst Imports
  der Bündel darauf auf (Node: Loader-Hook `module.register` mit `resolve`; Sandbox: `importHook`
  des Compartments). Ein Bündel, dessen `requires` nicht passt, installiert nicht.

### API (nur Admin)

| Methode | Pfad | Zweck |
|---|---|---|
| GET/PUT | `/api/bundles/repositories` | Repositories (eingebaute nur lesen) |
| GET | `/api/bundles/available` | Bündel aller Repositories, mit Prüfstatus je Repository |
| POST | `/api/bundles/install` | `{ id, version?, grant: [Rechte] }` |
| POST | `/api/bundles/:id/stop`, `/start` | Stopp, Start |
| DELETE | `/api/bundles/:id` | Deinstallieren |
| GET | `/api/bundles/updates` | verfügbare Updates (`PluginRegistry.checkUpdates`) |

`GET /api/bundles` (heute) liefert zusätzlich installierte Bündel; für sie ist `editor` eine URL des
Servers (`/api/bundles/<id>/<version>/editor.js`), die der Editor prüft und über eine Blob-URL lädt.

Voraussetzung: der Server hat heute keine Authentifizierung (status.md §5). Vor dem Shop braucht es
mindestens einen Admin-Schutz für diese Pfade.

## 7. Editor: Shop-Seite

Neuer Reiter „Bündel“:

- **Repositories:** Liste mit Name, URL, Fingerabdruck, Stufe, Status (grün geprüft / rot mit Grund).
  Hinzufügen (URL + Schlüssel, Fingerabdruck zum Vergleich), Abschalten, Entfernen.
- **Verfügbar:** Bündel aller Repositories: Name, Version, Beschreibung, Repository, benötigte
  Bündel, Rechte. Knopf „Installieren“ → Dialog mit den Rechten.
- **Installiert:** eingebaute und nachinstallierte Bündel: Status (aktiv, gestoppt, fehlende
  Abhängigkeit, Fehler), Stufe, Rechte; Stoppen, Starten, Deinstallieren, „Update auf x.y“.

## 8. Schritte

1. **Lokale Installation:** `/data/bundles` lesen, Prüfsummen, gemeinsame Bibliotheken auflösen,
   API Installieren/Stopp/Start/Deinstallieren. Prüfstein: das Bündel states auslagern und
   nachinstallieren (Engine-Teil, Editor-Teil, EPackage).
2. **Signierte Repositories:** `@ddsr-flow/bundle-trust`, `bundle-keygen.sh`, `publish-bundle.sh`,
   eigenes Test-Repository, eingebaute Schlüssel.
3. **Sandbox-Prozess** (Stufe restricted) mit Permission Model und RPC-Schicht. **Gebaut (2026-11-26) als
   WASM-Laufzeit** nach dem Prototyp `~/dev2/ddsr-bundles` (§11); der Node-Sandbox-Prozess für fremde JS-Bündel fehlt.
4. **Shop-Seite** im Editor.
5. **SES** und Stufe trusted (nach dem Versuch mit `lockdown()`), Updates, TSM-Features (mehrere
   Bündel als Paket). **Gebaut (2026-11-26)** (§12): `lockdown()` beim Start (`FLOW_SES`, Vorgabe an), je
   trusted-JS-Bündel ein Compartment mit Fähigkeiten nur nach Freigabe, Features im signierten Index.

## 9. Offene Fragen an Markus

- Wo liegt unser eigenes Repository (GitHub Pages unter `vwfox/…`, oder auf dem Pi im Netz)?
- Admin-Schutz des Servers: welche Anmeldung (Token, Basic Auth, später OIDC)?
- Sollen Bündel auch in anderen Apps (Daanse Board) laufen? Dann `@ddsr-flow/bundle-trust` von Anfang
  an als eigenes, veröffentlichtes Paket.

## 10. Umsetzung der Schritte 1, 2 und 4 (2026-11-26)

### Was gebaut ist

| Teil | Ort |
|---|---|
| Prüfung (Ed25519 über WebCrypto, Repository-ID, Revision, Ablauf, SHA-256 von Manifest und Datei, `nextKey`, Fingerabdruck), Liste der gemeinsamen Bibliotheken, Versionsprüfung `requires` | `packages/bundle-trust` (ohne Abhängigkeiten; Node 22 und Browser) |
| Bau eines Bündels (je Teil eine ESM-Datei), Manifest, Index, Signatur | `packages/bundle-tools`, `dev/bundle-keygen.sh`, `dev/publish-bundle.sh` |
| Test-Repository | `dev/bundle-repo/build.sh` (Schlüssel und Repository werden erzeugt, nicht eingecheckt), `dev/bundle-repo/serve.mjs` (HTTP) |
| Lokale Installation, Repositories, API | `packages/server/src/store/` (`store.ts`, `repositories.ts`, `shared.ts`, `models.ts`, `routes.ts`) |
| Eingebaute Schlüssel | `packages/server/trusted-repositories.json` (leer: unser Repository ist noch offen, §9) |
| Shop-Seite | Editor: Knopf „n Bundles“ in der Toolbar öffnet „Bundles“ (`packages/editor/src/store/`) |
| Editor-Teil laden | `editor/src/store/remote-editor.ts` (Prüfsumme im Browser, Blob-URL), `store/shared-libs.ts`, `bundle-loader.ts` (`syncEditorBundles`) |

Prüfstein erfüllt (Test `server/test/store.test.ts` und im Browser): `engine-states` als externes Bündel
(`server.js`, `editor.js`, `model/states.ecore`) in einen Server mit `FLOW_BUNDLES_WITHOUT=states` installiert; der
Zustandsautomat läuft, die Palette zeigt „State machine“, die Live-Chips erscheinen. Deinstallieren → das Modell hält
an mit Grund („no handler is registered for …StateMachineTask“); wieder installieren → es läuft wieder.

Ablauf für Betreiber (lokal):

```
pnpm -r build
dev/bundle-repo/build.sh 1.0.0            # Schlüssel (einmal) + Repository nach dev/bundle-repo/repo
node dev/bundle-repo/serve.mjs 18940      # Repository über HTTP
FLOW_BUNDLES_WITHOUT=states node packages/server/dist/main.js
# Editor → „n Bundles“ → URL http://127.0.0.1:18940 + öffentlicher Schlüssel → Install
```

### Entscheidungen dieses Schritts

1. **Gemeinsame Bibliotheken im Server:** ein Resolve-Hook mit `module.registerHooks` (Node ≥ 22.15, im selben
   Thread). Ein Modul unter `/data/bundles/` importiert `@ddsr-flow/engine-spi`, `@ddsr-flow/engine`,
   `@ddsr-flow/model`, `@ddsr-flow/catalog`, `@emfts/core` (mit Unterpfaden): der Hook löst den Namen auf, als ob der
   Server ihn importiert → dieselbe URL, dieselbe Instanz. Andere bloße Namen lösen nicht auf (das Bündel bringt alles
   andere in seiner Datei mit). Liste: `SERVER_SHARED` in `bundle-trust/src/shared.ts`.
2. **Gemeinsame Bibliotheken im Editor:** TSM-Modus `runtime` (`__tsm__.require`), nicht die Import-Map. Grund: Vite
   legt `vue`, `@emfts/core`, das SDK usw. in Chunks mit Hash und umbenannten Exporten; eine URL je Bibliothek gibt es
   nicht, und der Browser nimmt eine Import-Map nur vor dem ersten Modul. Der Editor meldet seine Instanzen beim
   TSM-Laufzeitobjekt an (`EDITOR_SHARED`: `vue`, `@emfts/core`, `@ddsr-flow/model/core`, `@ddsr-flow/editor/sdk`,
   `@ddsr-flow/engine` mit `/live`, `/expressions`, `/validate`, `/calls`, `@ddsr-flow/engine-spi`); der Bau des
   Editor-Teils (TSM-Vite-Plugin) macht aus diesen Imports `__tsm__.require('<name>')`. Das geht auch, wenn ein Bündel
   bei offenem Editor dazukommt. Kosten: der erste Chunk des Editors wächst um etwa 36 kB.
3. **Editor-Teil:** der Server nennt ihn als Datei des eigenen Servers (`/api/bundles/files/<id>/<version>/editor.js`) mit
   `editorSha256`; der Editor lädt die Bytes, prüft die Prüfsumme und importiert genau diese Bytes über eine Blob-URL.
   Installieren, Update, Stopp und Deinstallieren übernimmt der Editor ohne Neuladen (`syncEditorBundles`). Ein offenes
   Modell zeigt Elemente eines neuen Bündels erst nach erneutem Öffnen (sonst Platzhalter).
4. **Bau:** Vite (schon im Workspace, Rolldown) für beide Teile, kein esbuild als neue Abhängigkeit. Die generierten
   Klassen des eigenen EPackages (bei states `@ddsr-flow/model/states`) gehören in die Datei des Bündels; deren Imports
   des Flow-Kerns werden zum gemeinsamen `@ddsr-flow/model/core`. Vue-Styles kommen in die JS-Datei (ein `<style>` beim
   Import). `requires` schreibt das Werkzeug selbst: `^<Version>` jeder gemeinsamen Bibliothek, die ein Teil importiert.
   Die Felder `models` und `permissions` stehen in `tsm.json` des Pakets (states: `engine:handler`, `storage:own`,
   `editor:ui`).
5. **EPackages (`models`):** Server: vor dem Start des Bündels aus der `.ecore`-Datei geparst und angemeldet, wenn der
   Server die nsURI noch nicht kennt (ein Verweis `flow.ecore#//Task` wird zur nsURI der bekannten Package); kennt er sie
   (generierte Klassen, z. B. states in `@ddsr-flow/model`), bleiben die generierten. Beim Deinstallieren werden
   angemeldete Packages wieder entfernt (`unregisterModelPackages`, neu in `flow-model`). Editor: die Package kommt mit
   dem Code (`epackages`); bringt der Code sie nicht, wird die `.ecore` geladen, geprüft und dynamisch angemeldet.
6. **Repository-URL:** `http(s)://` oder `file://` (Ordner auf dem Server-Rechner). Die ID eines vom Admin ergänzten
   Repositorys ist `repository` aus seinem Index; die Signatur mit dem angegebenen Schlüssel muss passen.
7. **TSM PluginRegistry:** genutzt für „Verfügbar“ (`discoverFromRepository` mit eigener `fetchFn`: die `fetchFn` prüft
   den Index, bevor die Registry ihn sieht, und beantwortet `<id>/manifest.json` mit dem geprüften Manifest der neuesten
   Version aus dem Index). Installieren und Update lesen den geprüften Index direkt (bestimmte Version, Dateien). Updates
   errechnet der Server aus der Liste „Verfügbar“ (nicht `checkUpdates`: es lädt alles noch einmal).
8. **Rechte:** jedes deklarierte Recht muss in `grant` stehen (sonst HTTP 409 mit `needs`); ein Update mit neuen Rechten
   braucht deren Erteilung. Gespeichert in `installed.json` (`permissions` = erteilt). **Nicht durchgesetzt** (Shop-Seite:
   „Permissions are shown and granted, but not enforced yet“). Die Vertrauensstufe eines Repositorys (`core`, `trusted`,
   `restricted`; ergänzte Repositories: Vorgabe `restricted`) wird gespeichert und gezeigt, sonst nicht verwendet.
9. **Admin-Schutz:** alle ändernden Pfade des Shops nur von Loopback (`127.0.0.1`, `::1`) oder mit
   `Authorization: Bearer <DDSR_FLOW_ADMIN_TOKEN>`, wenn die Variable gesetzt ist; sonst 403. Lesende Pfade für alle
   (die Shop-Seite zeigt den Stand; ohne Admin-Recht sind die Knöpfe aus, ein Token kann eingegeben werden; es bleibt im
   `sessionStorage` des Tabs). Achtung: hinter einem Reverse-Proxy auf demselben Rechner sieht jede Anfrage wie Loopback
   aus. Auf dem Pi (Docker, Port-Weiterleitung) kommen Anfragen aus dem LAN nicht von Loopback.
10. **Eingebaute Bündel** stehen unter „Installiert“ (Stufe `core`); Stopp/Start gilt bis zum nächsten Start des Servers,
    Deinstallieren geht nicht. Ein Bündel, das der Server eingebaut lädt, lässt sich nicht installieren; mit
    `FLOW_BUNDLES_WITHOUT=<x>` schon.
11. **Abhängigkeiten:** fehlende Bündel kommen beim Installieren aus den Repositories mit (alles oder nichts). Ein
    Bündel, das ein anderes installiertes braucht, verhindert dessen Deinstallation. Ein Update holt keine neuen
    Abhängigkeiten (sie müssen aktiv sein).
12. **Update:** neue Version daneben, alte stoppen, neue starten; schlägt der Start fehl, läuft die alte wieder (Antwort
    „update … failed, back to …“). Nach Erfolg bleibt die alte Version liegen (`previous`), die davor wird gelöscht.
13. **Start des Servers:** nach den eingebauten Bündeln die installierten aktiven, Abhängigkeiten zuerst; jede Datei wird
    erneut gegen Manifest und Index-Prüfsumme geprüft. Eine geänderte Datei: Status `error` mit Grund, das Bündel startet
    nicht. Das Modul wird mit `?sha=` in der URL geladen (neue Datei = neues Modul für Node).
14. **Ohne TSM** (`FLOW_BUNDLES=plain`) gibt es den Shop nicht (503, Grund in `GET /api/bundles/store`).
15. **Test-Repository:** kein privater Schlüssel im Git. Die Server-Tests erzeugen Schlüssel und Repository zur Laufzeit;
    `dev/bundle-repo/build.sh` erzeugt einen lokalen TEST-ONLY-Schlüssel in `dev/bundle-repo/.keys/` (`.gitignore`).
16. **Oberfläche englisch** wie der Rest des Editors (Seite „Bundles“, Hinweis „not enforced yet“).

### API (umgesetzt)

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/bundles/store` | `{ available, admin, trust, enforced: false }` |
| GET | `/api/bundles/repositories` | Repositories mit Fingerabdruck, Status (`ok`, `reason`), Revision |
| POST | `/api/bundles/repositories` | `{ url, publicKey, name?, trust? }` |
| PUT, DELETE | `/api/bundles/repositories/:id` | `{ enabled?, trust?, name? }`; Entfernen (eingebaute: 400) |
| POST | `/api/bundles/repositories/:id/check` | jetzt prüfen |
| GET | `/api/bundles/available` | `{ bundles, repositories, updates }` |
| GET | `/api/bundles/installed` | eingebaute und installierte mit Status |
| GET | `/api/bundles/updates` | neuere Versionen |
| POST | `/api/bundles/install` | `{ id, version?, repository?, grant }`; 409 `{ needs }` |
| POST | `/api/bundles/:id/update` | `{ version?, grant? }` |
| POST | `/api/bundles/:id/stop`, `/:id/start` | |
| DELETE | `/api/bundles/:id` | deinstallieren (Datenordner bleibt) |
| GET | `/api/bundles/files/<id>/<version>/<datei>` | geprüfte Datei eines installierten Bündels |

`:id` URL-kodiert (`%40ddsr-flow%2Fengine-states`). `GET /api/bundles` liefert für installierte Bündel `installed`,
`editor` (URL des Servers), `editorSha256`, `models` und dazu `shared` (Versionen der gemeinsamen Bibliotheken).

Umgebung: `FLOW_BUNDLES_TRUST=builtin` (nur eingebaute Repositories), `DDSR_FLOW_ADMIN_TOKEN`.

### Was Schritt 3 (Sandbox-Prozess) braucht

- Einen Kind-Prozess mit `node --permission --allow-fs-read=<bündel> --allow-fs-write=/data/bundle-data/<id>` und
  eigenem `--max-old-space-size`; dort ebenfalls den Resolve-Hook (oder eigene Kopien der gemeinsamen Bibliotheken: dann
  geht der Austausch nur über die RPC-Schicht).
- RPC-Stellvertreter für `ElementHandler` (`compile`, `arrive`, `start`, `started`, `stop`), `ExpressionLanguage`,
  `Codec`, `InstanceSourceConnector`; den `DeploymentContext` (`fire`, `end`, `drop`, `fail`, `emit`, `service`) als
  Rückkanal. Token und EObjects serialisiert (EMF-JSON). `validate`, `outputType`, `inputProblem` sind synchron und laufen
  auch im Editor: Prüfteil als Kopie im Hauptprozess, oder Ergebnisse vorab.
- Zeitlimit je Aufruf und Neustart des Prozesses; Modelle mit Elementen der Sandbox halten an (wie beim Stopp heute).
- `fetch`-Hülle nach `net:`-Rechten, DDSR-Proxy nach `ddsr:`-Rechten (die erteilten Rechte stehen in `installed.json`).
- Die Stufe (`installed.json` `trust`) entscheidet dann: `core` im Prozess, sonst Sandbox.
- Der Editor-Teil bleibt ohne Sandbox (§4); `editor:ui` ist das Recht dafür.

## 11. Umsetzung von Schritt 3: WASM-Laufzeit (2026-11-26)

Auftrag Markus: „mit unserem Prototypen bau mal bitte den dritten Part für unseren App Store“. Ansatz des Prototyps
`~/dev2/ddsr-bundles` (dort `docs/konzept.md` §4–§6, §10): fremde Bündel sind **signierte WebAssembly-Module**; sie
laufen in einem Worker des Servers; der Server (die Hauptanwendung) hält die Freigaben und prüft jeden Rückruf. Ein
WASM-Modul hat keinen Weg nach außen außer den Host-Funktionen, die der Server ihm gibt (kein `fs`, kein Netz, kein
`child_process`: nicht verboten, sondern nicht vorhanden).

### Was gebaut ist

| Teil | Ort |
|---|---|
| WASM-Laufzeit: Prüfung beim Laden (nur Importe `ctx.*` des Vertrags, Exporte `memory`/`alloc`/`execute`, erster Speicher mit Maximum ≤ Limit), **ein** Worker für alle WASM-Bündel, Zeitlimit je Aufruf, Host-Funktionen nach den Rechten (Rest: Stub, Ergebnis −1, Meldung „refused“), `invoke` mit `Atomics.wait` | `packages/engine-wasm` (`runtime.ts`, `worker-source.ts`, `check.ts`, `permissions.ts`) |
| Zweite Prüfung jedes Rückrufs im Server gegen die Freigabe genau des aufgerufenen Bündels | `engine-wasm/src/context.ts` (`CheckedContext`) |
| Weiterleitungs-Handler (Flavor `local`, im Prozess) je `classKey`; Fehler → `Failure` der Art `bundle` | `engine-wasm/src/handler.ts`; neue Fehlerart `bundle` in `engine-spi` (`types.ts`, `engine.ecore`) |
| Vertrag als Ecore: `ElementHandler.execute`, `Context` (`emit`, `outside`, `log`, `invoke`, `number`, `config`) mit Annotation `permission` | `packages/flow-model/model/bundles.ecore`; Tabelle `engine-wasm/src/contract.ts`, Rust `engine-wasm/contract/contract.rs` (kopiert; `contract.test.ts` vergleicht mit dem Ecore) |
| Manifest `kind: "wasm"`, Freigaben an Modul und Unterzeichner gebunden, `grant`/`revoke`, Regel der Stufen | `bundle-trust` (Prüfung des Manifests), `server/src/store/store.ts`, `routes.ts`, `repositories.ts` |
| Objekte dynamischer EPackages mit Eigenschaften je Feature (`node.id`, `task.threshold`) wie generierte Klassen | `flow-model` `withFeatureProperties` (Server: `store/models.ts`; Editor: `store/wasm-editor.ts`) |
| Editor: Palette-Eintrag (Gruppe „Bundles“), Inspektor (Attribute aus dem Ecore im allgemeinen Formular, dazu Panel „wasm-element“), Form mit einem Ausgang je Port, Prüfung der Ports – alles aus Manifest und Ecore, kein Code des Bündels | `editor/src/store/wasm-editor.ts`, `WasmElementPanel.vue`, `bundle-loader.ts` |
| Shop-Seite: Art (WASM/JS), Modul-Hash kurz, Unterzeichner, verlangte und erteilte Rechte, „Grant…“, „Revoke“; der Install-Dialog erlaubt bei WASM eine Teilmenge | `editor/src/store/BundleStore.vue`, `store-api.ts` |
| WAT-Assembler (aus dem Prototyp), Bau und Veröffentlichung von WASM-Bündeln (WAT oder Rust) | `bundle-tools/lib/wat.mjs`, `lib/publish-wasm.mjs`, `dev/publish-bundle.sh --wasm <ordner>` |
| Test-Bündel | `dev/bundle-repo/wasm/threshold` (WAT), `sneaky` (WAT), `scale-rs` (Rust, `rustc +stable --target wasm32-unknown-unknown`, Speicher fest auf `memoryMaxPages` wie `build-bundles.ts` des Prototyps) |
| Tests | `engine-wasm/test/runtime.test.ts` (11), `contract.test.ts` (3), `server/test/store-wasm.test.ts` (11), `editor/test/wasm-editor.test.ts` (2) |

Lokal ausprobieren:

```
export PATH=$HOME/.local/share/pnpm:$PATH
pnpm install && pnpm -r build
dev/bundle-repo/build.sh                  # Schlüssel (einmal); states, threshold, sneaky, scale-rs nach dev/bundle-repo/repo
node dev/bundle-repo/serve.mjs 18941      # Repository über HTTP
DDSR_FLOW_DATA=/tmp/flow-wasm DDSR_FLOW_PORT=18970 node packages/server/dist/main.js
# Editor http://127.0.0.1:18970 → „n Bundles“ → URL http://127.0.0.1:18941 + öffentlicher Schlüssel (Stufe restricted)
#   → threshold installieren (Rechte wählen) → Palette „Bundles“ → Threshold; Ports above/below verdrahten
```

### Entscheidungen dieses Schritts

1. **Ein Worker für alle WASM-Bündel** (RAM des Pi; Prototyp: ca. 14–21 MB je Worker). Der Code des Workers ist ein
   String (`new Worker(code, { eval: true })`): derselbe Code aus `src` (Tests) und `dist` (Server). Aufrufe stehen in
   einer Schlange (ein Aufruf zur Zeit). **Zeitlimit:** der Worker wird beendet, der Aufruf scheitert mit `timeout`, der
   nächste Aufruf startet einen neuen Worker und lädt **alle** Module wieder (die anderen Bündel verlieren nur ihren
   WASM-Speicher). Vorgabe 1000 ms (`FLOW_WASM_TIMEOUT_MS`), höchstens 16 Seiten (1 MiB) Speicher je Modul, Heap des
   Workers 32 MB. Keine Quarantäne für Bündel, die das Limit reißen (Prototyp-Konzept §13, Frage 3).
2. **Signatur und SHA-256:** die Kette des Shops (signierter Index → Manifest → Datei) prüft das Modul; der Prototyp hatte
   eine Signatur je Manifest (`manifest.sig`). **Unterzeichner** = Fingerabdruck des Schlüssels, der den Index signiert
   hat (beim Installieren bzw. Update gespeichert: `installed.json` `signer`).
3. **Freigabe** (`installed.json` `grant`: `sha256` des Moduls, `signer`, `requested`, `granted`, `approvedAt`,
   `approvedBy`). Vor jedem Aufruf prüft der Server, dass die Freigabe zu genau diesem Modul und Unterzeichner passt;
   sonst `Failure` `bundle` („not approved“, „another module“, „another signer“). Ein Update mit gleichem Modul behält
   die Freigabe; ein geändertes Modul braucht eine neue (`POST /api/bundles/:id/grant`, oder `update` mit `grant`).
4. **Teilmenge der Rechte:** bei WASM erteilt der Admin einen Teil der verlangten Rechte; ein nicht verlangtes Recht →
   409 `{ notRequested }`. Ohne `grant` beim Installieren → 409 `{ needs }` wie bisher. Bei JS bleibt es bei „alle
   erteilen“.
5. **Rechte dieses Schritts:** `engine:emit`, `engine:outside`, `log`, `ddsr:invoke:<provider>/<contract>` (Muster mit
   `*`). `number` und `config` (eigene Eingabe) brauchen keins. Ein WASM-Manifest mit anderen Rechten (`net:`,
   `storage:own`) installiert nicht.
6. **`invoke`:** die Prüfung ist gebaut (Stub ohne Recht; zweite Prüfung im Server), aber **der Server hat keinen
   DDSR-Zugang für Bündel**, der zu `provider/contract` passt (die vorhandenen Connectoren rufen Instanzen einer
   Instanzquelle, keine Ziele nach Namen). Ein erteiltes `invoke` wird darum mit Grund abgelehnt (−1, Log „the server
   has no DDSR access for bundles in this step“). Der Handler nimmt eine `invoke`-Funktion an (`ContextSinks.invoke`);
   im Test mit einer Attrappe geprüft.
7. **Stufen:** `core` und `trusted`: JS-Bündel im Server-Prozess wie bisher. **WASM-Bündel laufen immer in der
   WASM-Laufzeit**, gleich welche Stufe (auch `core`), und ihre Rechte gelten immer. `restricted` + JS: Installieren
   (und Start nach einem Neustart) abgelehnt („… the sandbox process, which is not built“). Der **Node-Sandbox-Prozess
   (§5.3) ist nicht gebaut**. Maßgeblich ist die Stufe des Repositorys jetzt (ohne Repository: die beim Installieren).
   Der Server-Test des Shops (`store.test.ts`) trägt sein Repository darum mit Stufe `trusted` ein.
8. **Ports und Drähte:** `emit(port, payload)` schickt das Token über die Drähte mit `sourcePort = port`; leerer
   `payload` = unverändert. Die Ausgaben gehen erst nach `execute` = 0 weiter (die erste behält das Token, die weiteren
   sind Kopien über `fork`); ohne `emit` endet das Token. `outside(payload)`: ein neues Token über die Drähte ohne Port.
   `log` wird ein Engine-Ereignis `log` (Stufe 0–3 → debug … error); ein abgelehnter Rückruf ein `log` mit Stufe `warn`
   („refused: … needs …“).
9. **Fehler:** Rückgabe ≠ 0, Trap, Zeitlimit, Worker weg, keine gültige Freigabe → `FlowFailure('bundle', …)` →
   `fail(token, …)`: Exception-Ausgang der Box, aus der das Token zuletzt kam, sonst `unhandled` (engine-spi §3.3). Die
   Engine und die anderen Modelle laufen weiter. Im Server-Test geprüft über das Ereignis `exception` (`kind: bundle`);
   ein Fall mit Box und Fehler-Randereignis ist nicht eigens getestet.
10. **Element und Token für das Bündel:** Element = `eClass` + seine Attribute (keine Referenzen, keine Kinder); Token =
    `{ id, payload, instanceId?, previous? }`, beides JSON.
11. **Modell eines WASM-Bündels in der Engine:** ein Modell mit einem Element einer aktiven WASM-Klasse läuft in der
    Engine, nicht in Node-RED (`FlowServer.isEngineModel`).
12. **Dynamische Klassen:** das Ecore des Bündels wird zur Laufzeit geparst (keine generierten Klassen). Engine und
    Editor lesen Features als Eigenschaften (`node.id`); darum bekommt jedes Objekt dieser Pakete Eigenschaften je
    Feature (`withFeatureProperties`, über `registerCreator` der Fabrik).
13. **Editor ohne Code des Bündels:** `GET /api/bundles` liefert für WASM-Bündel `editor: "wasm:<id>@<version>"` und
    `wasm` (Klasse, Ports, Palette, erteilte Rechte, Modul-Hash); das `.ecore` lädt der Editor vom Server und prüft die
    Prüfsumme. Die Felder im Inspektor kommen aus dem allgemeinen Formular der Klasse (wie bei jedem Element).
14. **Vertrag:** `model/bundles.ecore` ist die Quelle; die Host-Tabelle und `contract.rs` sind Kopien aus dem Generator
    des Prototyps (`tools/gen-contract.ts`). **Kein Generator in `packages/m2t`** in diesem Schritt; `contract.test.ts`
    prüft, dass Tabelle, Rust-Datei und Ecore übereinstimmen. Dienstnamen wie im Prototyp: `flow.bundles.ElementHandler`,
    `flow.bundles.Context` (nicht `flow.engine.*`, damit keine Verwechslung mit den TSM-Dienst-IDs).
15. **Manifest:** `kind: "wasm"`, `entry: "./module.wasm"` (das Modul ist der Code; die TSM-PluginRegistry verlangt
    `entry`), `classKey`, `ports`, `memoryMaxPages`, `models` (Ecore der Klasse), `palette` (optional), `permissions`.
    Ein WASM-Manifest darf keinen Editor-Teil haben.
16. **Nur Flavor `local`:** keine Anmeldung und Suche über DDSR, kein IPC-Flavor, keine Änderung an emf.services.

### API (neu)

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/bundles/:id/grant` | `{ permissions }` (WASM): Teil der verlangten Rechte; mehr → 409 `{ notRequested }` |
| POST | `/api/bundles/:id/revoke` | WASM: Freigabe entfernen (Elemente scheitern mit `bundle`) |
| POST | `/api/bundles/install` | zusätzlich 409 `{ notRequested }`; ohne `grant` 409 `{ needs }` |
| GET | `/api/bundles/store` | zusätzlich `wasm: { enforced: true }` |

`GET /api/bundles/installed` und `/available` liefern zusätzlich `kind`, `classKey`, `ports`, `moduleSha256`;
installierte dazu `signer`, `grantValid`, `grantReason`, `enforced`.

### Was offen ist

- **DDSR-Zugang für `ddsr:invoke`** (Ziel `provider/contract` → Implementierung beim Broker, Aufruf mit der Identität
  des Servers). Heute: geprüft und abgelehnt.
- **Node-Sandbox-Prozess** für fremde JS-Bündel (§5.3) und **SES** für `trusted` (Schritt 5).
- `net:` (Host-Funktion `fetch`) und `storage:own` für WASM-Bündel.
- Generator des Vertrags in `packages/m2t` (Tabelle, `contract.rs`, WIT, DDSR-`ServiceInterface`).
- **Pi nicht geprüft:** V8-WASM auf armv7, Speicher des Workers, Zeit je Aufruf (Annahme des Prototyps: 5–10× Laptop).
- DDSR-Flavors (Anmeldung beim Broker, IPC, Laufzeit als eigener Prozess ohne Netz), Abbruch eines Aufrufs beim Ende
  des Tokens (`$/cancelRequest`), `deploy`/`start`/`stop` des Vertrags, Prüfteil des Bündels im Editor
  (`.uimodel.xmi`, WASM-Prüfmodul).
- Quarantäne für Bündel, die das Zeitlimit oft reißen; Zeitlimit je Element.
- Ein schon offenes Modell zeigt ein neues WASM-Element erst nach erneutem Öffnen (wie bei JS-Bündeln, §10).

## 12. Umsetzung von Schritt 5: SES, Stufe trusted, Features (2026-11-26)

Auftrag Markus: „Stufe 5 an.“ Erst der Versuch mit `lockdown()` (§5.2), dann der Bau.

### Phase A: Versuch mit `lockdown()`

`ses@2.3.0` (Endo). Geprüft: Start des Servers mit allen eingebauten Bündeln (TSM, Node-RED 4.0.9, Langium/OCL,
express, `@emfts/core`, Engine-Bündel, WASM-Worker) und die ganze Testreihe (`npx vitest run`), jeweils mit
`lockdown()` vor allen Modulen des Servers.

| Bruch | Ursache | Lösung |
|---|---|---|
| TSM startet nicht: „Cannot define property decorate, object is not extensible“ | TSM lädt `reflect-metadata`; das ergänzt `Reflect` um Funktionen. Nach `lockdown()` ist `Reflect` eingefroren. | siehe nächste Zeile |
| `reflect-metadata` vor `lockdown()` geladen: `lockdown()` scheitert („Cannot delete property Symbol(@reflect-metadata:registry)“) | `reflect-metadata` legt ein nicht konfigurierbares Symbol an `Reflect` an; `lockdown()` entfernt unbekannte Eigenschaften der eingebauten Objekte und kann es nicht. | Nach `lockdown()` bekommt das Start-Compartment eine eigene Kopie von `Reflect` (die globale Bindung ist schreibbar); `reflect-metadata` füllt die Kopie, dann `harden()`. Die Compartments sehen das echte, eingefrorene `Reflect`. |
| TSM: „Possible import expression rejected (SES_IMPORT_REJECTED)“ | `ModuleLoader.js` baut oben `new Function('specifier', 'return import(specifier)')`; der sichere Evaluator lehnt jeden Quelltext mit `import(` ab. | `evalTaming: 'unsafe-eval'`: nur das Start-Compartment behält `eval`/`Function`; die Compartments der Bündel haben den sicheren Evaluator (geprüft: `(function(){}).constructor(…)` scheitert dort). |
| vitest selbst läuft nicht, wenn der Prozess vor vitest gesperrt wird („Cannot assign to read only property 'UTC'“, `MockDate` im Worker) | Fehler beim Überschreiben einer eingefrorenen Eigenschaft (override mistake) im Code von vitest, nicht in unserem | `lockdown()` in einer Setup-Datei von vitest (nach dem Start des Workers): `packages/server/test/ses-setup.ts` |

Ergebnis: Server mit allen Bündeln läuft; Testreihe unter `lockdown()` 108 Dateien, 773 bestanden, 1 übersprungen –
gleich wie ohne. Node-RED, Langium, `@emfts/core`, express: keine Änderung nötig.

Optionen (`packages/server/src/ses/boot.ts`): `evalTaming: 'unsafe-eval'`, `errorTaming: 'unsafe'` (Stacks im Log),
`overrideTaming: 'severe'`, `consoleTaming: 'unsafe'`, `stackFiltering: 'verbose'`, `errorTrapping` und
`unhandledRejectionTrapping: 'none'` (Node behandelt Fehler wie ohne SES), `domainTaming: 'unsafe'`.

### Was gebaut ist

| Teil | Ort |
|---|---|
| `lockdown()` vor allen Modulen (`main.ts` lädt den Server danach dynamisch), Kopie von `Reflect` für TSM | `server/src/ses/boot.ts`, `server/src/main.ts` |
| Compartment je trusted-JS-Bündel: `importHook` nur für eigene Dateien (beim Import gegen die Prüfsumme des Manifests geprüft) und die gemeinsamen Bibliotheken; Fähigkeiten nach Freigabe; Prüfung der Dienst-Anmeldung | `server/src/ses/compartment.ts`, `server/src/ses/permissions.ts` |
| Stufen: `modeOf` (wasm, core, compartment, refused), Freigabe für trusted-JS an SHA-256 von `server.js` + Unterzeichner, `grant`/`revoke` startet das Bündel neu | `server/src/store/store.ts` |
| Features im signierten Index (`features`: TSM-Feature-Dokumente), Prüfung mit `readFeature`/`validateFeature` von TSM und gegen den Index; Installieren, Update, Deinstallieren als Paket | `bundle-trust` (`FeatureDocument`, `featureProblems`, `splitFeatureId`), `server/src/store/repositories.ts`, `store.ts`, `routes.ts` |
| Werkzeug: `publish-bundle.sh --feature <feature.json>`; `buildServer` entfernt die leere Zeile `import "node:module"` (Rolldown-SSR) | `bundle-tools/lib/publish.mjs`, `bin/publish.mjs`, `lib/build.mjs` |
| Shop-Seite: Stufe je Repository und Bündel, „Runs in“ (WASM runtime, server process, SES compartment), Compartment ja/nein, Prüfsumme von `server.js`, Abschnitt „Features“ (Bündel, Vereinigung der Rechte, Installieren/Update/Deinstallieren), Dialog mit Teilmenge für erzwungene Bündel; Layout-Fehler behoben | `editor/src/store/BundleStore.vue`, `store-api.ts` |
| Test-Repository: `@example/well-behaved` (Handler `flow:SendTask`, `storage:own`, `net:`), `@example/forbidden` (verbotene Versuche, Ergebnis im Log), `@example/rule-pass` (Handler `flow:BusinessRuleTask`), Feature `@example/trusted-pair` (well-behaved + rule-pass) | `dev/bundle-repo/js/`, `dev/bundle-repo/features/`, `build.sh` |
| Tests | `server/test/store-ses.test.ts` (11); alle Tests laufen unter `lockdown()` (`vitest.config.ts`, `setupFiles`) |

Lokal ausprobieren:

```
export PATH=$HOME/.local/share/pnpm:$PATH
pnpm install && pnpm -r build
dev/bundle-repo/build.sh                  # dazu jetzt well-behaved, forbidden, rule-pass und das Feature trusted-pair
node dev/bundle-repo/serve.mjs 18941      # die JS-Bündel verlangen net:http://127.0.0.1:18941
DDSR_FLOW_DATA=/tmp/flow-ses DDSR_FLOW_PORT=18970 node packages/server/dist/main.js     # Log: "(SES lockdown)"
# Editor → „n Bundles“ → Repository mit Stufe trusted eintragen → Features: „Trusted pair“ installieren
#   (ein Dialog für die Rechte beider Bündel) → Available: „Forbidden attempts“ installieren → Server-Log:
#   "[@example/forbidden] attempts: {…}" – jeder Versuch "refused (…)"
```

### Entscheidungen dieses Schritts

1. **`FLOW_SES` ist an** (Vorgabe; `FLOW_SES=0` schaltet ab), weil die ganze Testreihe unter `lockdown()` besteht.
   Auch die Tests laufen immer gesperrt (`vitest.config.ts`), damit sie den Server so prüfen, wie er läuft.
2. **Ohne `lockdown()` kein Compartment:** mit `FLOW_SES=0` installieren und starten trusted-JS-Bündel nicht (Grund
   „…runs without lockdown (FLOW_SES=0)…“). Ein Compartment ohne `lockdown()` schützt nicht (ein Bündel ändert
   `Array.prototype` für alle). WASM- und core-Bündel laufen weiter.
3. **Stufen:** `core` = im Prozess wie bisher (Resolve-Hook, Rechte gezeigt, nicht durchgesetzt), `trusted` + JS =
   Compartment, `restricted` + JS = abgelehnt (kein Node-Sandbox-Prozess), WASM = WASM-Laufzeit bei jeder Stufe.
   Maßgeblich ist die Stufe des Repositorys jetzt (ändert der Admin sie von core auf trusted, braucht das Bündel beim
   nächsten Start eine Freigabe).
4. **Freigabe wie bei WASM:** `installed.json` `grant` = SHA-256 von `server.js`, Unterzeichner, verlangt, erteilt.
   Der Admin erteilt eine Teilmenge; ein nicht verlangtes Recht → 409. Passt die Freigabe nicht (anderer Code, anderer
   Schlüssel, widerrufen), startet das Bündel nicht (Status `error`, „not approved …“). `grant` startet das Bündel mit
   den neuen Fähigkeiten neu; `revoke` hält es an. Erlaubte Rechte eines trusted-JS-Bündels:
   `engine:handler|language|codec|connector|rule`, `ddsr:read|invoke:<provider>/<contract>`, `net:<origin>`,
   `storage:own`, `editor:ui`; andere → Installation abgelehnt.
5. **Update eines trusted-JS-Bündels:** gleicher Unterzeichner und keine neuen Rechte → die Zustimmung bleibt (die
   neue `server.js` bekommt eine Freigabe mit den bisher erteilten Rechten). Ein neues Recht → 409 `needs`;
   `grant` beim Update ergänzt die bisherige Zustimmung. Anderer Unterzeichner → neue Zustimmung für alle Rechte.
   (WASM bleibt wie in §11: ohne `grant` gilt die alte Freigabe nur für dasselbe Modul.)
6. **Fähigkeiten (Globale des Compartments):** immer `console` (Zeilen ins Log des Shops mit `[<id>]`), Zeitgeber
   (Zahlen als Handle, beim Stopp alle gelöscht), `queueMicrotask`, `URL`, `URLSearchParams`, `TextEncoder`,
   `TextDecoder` (gehärtet: `lockdown()` deckt sie nicht ab). Nur mit Recht:
   - `fetch` (`net:<origin>`): nur diese Ursprünge, `redirect: 'manual'`, Antwort als einfaches gehärtetes Objekt
     (`ok`, `status`, `headers`, `text()`, `json()`, `bytes()`), kein `Response` des Hosts.
   - `storage` (`storage:own`): `read`, `write`, `list`, `remove` unter `<data>/bundle-data/<id>/`; relative Pfade ohne
     `..`, kein absoluter Pfad, kein symbolischer Link nach außen (`realpath`).
   - `ddsr` (`ddsr:read|invoke:…`): jede Anfrage gegen die Muster geprüft; erlaubt → trotzdem abgelehnt mit Grund
     „the server has no DDSR access for bundles in this step“ (wie §11, Entscheidung 6).
   - Dienste: `activate(context)` bekommt `context.services.register`, das die Dienst-ID gegen das Recht prüft
     (`flow.engine.ElementHandler` → `engine:handler` usw.); andere IDs (z. B. `flow.red.adapter`) und nicht erteilte
     Arten werden abgelehnt (der Start scheitert mit dem Grund). Kein `get` auf die Dienste des Servers.
   Ohne Recht ist die Globale **nicht da** (ein unbekannter Name liest sich im Compartment als `undefined`).
7. **Importe:** eigene Dateien (im Manifest gelistet, Prüfsumme beim Import geprüft) und `COMPARTMENT_SHARED` =
   `SERVER_SHARED` **ohne `@ddsr-flow/catalog`**: dessen `invoke`, `readImplementation` usw. rufen das `fetch` des Hosts
   und würden `net:`/`ddsr:` umgehen. Kein `node:*`, kein anderes Paket; `import('…')` zur Laufzeit geht durch denselben
   Hook. ESM-Text → Modul über `@endo/module-source` (Babel; erst beim ersten trusted-Bündel geladen).
8. **Gemeinsame Klassen eingefroren:** beim ersten Import einer gemeinsamen Bibliothek in ein Compartment werden die
   Prototyp-Ketten ihrer exportierten Klassen eingefroren (`Object.freeze`), z. B. `BasicEObject.prototype`. Ein Bündel
   kann die Methoden von `@emfts/core` oder der Engine nicht für den Server ändern. Die Testreihe läuft damit.
9. **Features:** Format = TSM-Feature-Dokument (OSGi 159: `id` `name@version`, `bundles` `[{ id: name@version }]`) im
   Feld `features` des signierten Index (also mitsigniert); gelesen mit `readFeature`/`validateFeature` von TSM.
   **`installFeature` von TSM passt nicht:** es registriert die Manifeste beim Loader und ruft `loadAll()` – ohne unsere
   Prüfung der Dateien, ohne Compartment-Container, ohne Freigaben und ohne „alles oder nichts“. Darum ein kleines
   eigenes Modell im Shop: Installieren = ein Plan aller Bündel des Features (mit fehlenden Abhängigkeiten), **eine
   Zustimmung für die Vereinigung der Rechte**, alles oder nichts; jedes Bündel trägt `feature: name@version` in
   `installed.json`. Update des Features: geänderte Versionen → Update je Bündel, neue Bündel → Installieren,
   weggefallene → Deinstallieren; nur Rechte, die die Bündel vorher nicht verlangt haben, brauchen eine neue
   Zustimmung (409 `needs`). Jedes Bündel fällt beim Update für sich zurück (kein Zurück für das ganze Feature).
10. **Bau-Werkzeug:** Rolldown (SSR) setzt `import "node:module";` an den Anfang von `server.js` (nicht benutzt).
    `buildServer` entfernt genau diese Zeile; ältere gebaute Bündel (z. B. das states-Bündel eines alten Test-Repositorys)
    müssen neu gebaut werden, sonst lehnt das Compartment sie ab („may not import node:module“).
11. **Prüfung der Quelle durch SES:** der sichere Evaluator lehnt Quelltext mit direktem `eval(` oder einem Muster wie
    `import(` in Kommentaren/Zeichenketten ab, die `@endo/module-source` nicht umschreibt. Ein solches Bündel startet
    nicht (Grund im Status).

### API (neu)

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/bundles/features` | Features der Repositories: Bündel (Art, Rechte), Vereinigung der Rechte, Stufe, Probleme, installierte Version |
| POST | `/api/bundles/features/install` | `{ id: name[@version], repository?, grant }`; ohne `grant` 409 `{ needs }` (Vereinigung) |
| POST | `/api/bundles/features/:id/update` | `{ version?, grant? }`; neue Rechte → 409 `{ needs }` |
| DELETE | `/api/bundles/features/:id` | alle Bündel des Features deinstallieren |
| POST | `/api/bundles/:id/grant`, `/revoke` | jetzt auch für trusted-JS-Bündel (Neustart mit neuen Fähigkeiten bzw. Stopp) |
| GET | `/api/bundles/store` | zusätzlich `ses: { lockdown, enforced }` |

`GET /api/bundles/installed` liefert zusätzlich `mode` (`wasm`, `core`, `compartment`, `refused`), `compartment`,
`codeSha256` (trusted-JS), `feature`; `enforced` ist jetzt auch für Compartment-Bündel `true`. `/available` liefert
`trust` je Bündel. Umgebung: `FLOW_SES` (Vorgabe an; `0` = aus).

### Ergebnisse

- Testreihe (`npx vitest run`, alles unter `lockdown()`): 109 Dateien, 784 bestanden, 1 übersprungen; `pnpm -r build`
  besteht.
- `store-ses.test.ts`: jede verbotene Handlung scheitert – `require`, `import('node:fs')` (auch statisch: Installation
  abgelehnt), `process.env`, `Function`-Konstruktor, `Array.prototype`/`Object.prototype` ändern, Prototyp einer
  gemeinsamen Klasse ändern, `fetch` zu einem nicht erteilten Ursprung (der andere Server bekommt keine Anfrage),
  Schreiben mit `..`, absolutem Pfad und über einen Link nach außen, Dienst ohne Recht, fremde Dienst-ID. Erteilte
  Handlungen gehen (Handler läuft in der Engine, eigene Datei, `fetch` zum erteilten Ursprung erst nach `grant`).
  `globalThis` ändern geht nur am eigenen globalen Objekt (der Server sieht nichts). Core-Bündel laufen weiter im
  Prozess (`mode: core`).
- `store.test.ts`: das states-Bündel (Repository `trusted`) läuft jetzt im Compartment, der Zustandsautomat arbeitet.
- Von Hand (Port 18976, Test-Repository auf 18977): Feature `trusted-pair` installiert, `forbidden` zeigt im Log zehn
  Mal „refused“.
- Shop-Seite: Layout-Fehler („Available“: rechte Spalte mit Install-Knopf und Rechten am Rand abgeschnitten) behoben:
  Abschnitte nicht breiter als das Panel (`min-width: 0`), lange IDs/URLs/Rechte brechen um, eine zu breite Tabelle
  rollt in ihrem eigenen Kasten. **Im Browser nicht geprüft** (der Browser der Test-Werkzeuge war belegt); Typprüfung
  und Bau bestehen.

### Was offen ist

- **Pi nicht geprüft:** `lockdown()` auf armv7, Startzeit und RAM (`@endo/module-source` mit Babel wird erst beim ersten
  trusted-Bündel geladen). Beim nächsten Deploy ist `FLOW_SES` an; bei Problemen `FLOW_SES=0` setzen.
- Kein Schutz gegen Endlosschleifen und Speicherverbrauch eines trusted-Bündels (gemeinsamer Event-Loop, §5.2).
- **Engine-Kontext:** die Engine gibt Handlern `DeploymentContext.service(id)` – damit erreicht auch ein Bündel im
  Compartment Dienste des Servers (z. B. den Speicher der Zustände). Ein Filter nach Rechten fehlt noch.
- Gemeinsame Bibliotheken sind eine große gemeinsame Fläche: eingefroren sind nur die Prototypen exportierter Klassen,
  nicht veränderliche Objekte (Registries, Singletons), die eine Bibliothek exportiert.
- Token und Objekte, die die Engine dem Handler gibt, sind Objekte des Servers (das Bündel kann sie ändern, §5.4).
- DDSR-Zugang für `ddsr:read|invoke` (wie §11), Node-Sandbox-Prozess für `restricted`-JS-Bündel (§5.3).
- Features: kein Zurück für das ganze Feature bei einem gescheiterten Update; Bündel eines Features lassen sich noch
  einzeln deinstallieren (danach ist das Feature unvollständig); keine Konfigurationen/Variablen der TSM-Features.
- Der Editor-Teil (`editor:ui`) eines trusted-Bündels läuft im Browser wie bisher ohne Compartment (§4).
