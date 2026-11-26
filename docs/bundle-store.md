# Bündel-Shop: Bündel aus signierten Repositories nachinstallieren (Konzept, Stand 2026-11-26)

Entwurf 1, wartet auf Freigabe durch Markus. Noch nichts davon ist gebaut.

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
offen (bei Node-RED skeptisch) → Versuch, bevor die Stufe trusted gebaut wird.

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
3. **Sandbox-Prozess** (Stufe restricted) mit Permission Model und RPC-Schicht.
4. **Shop-Seite** im Editor.
5. **SES** und Stufe trusted (nach dem Versuch mit `lockdown()`), Updates, TSM-Features (mehrere
   Bündel als Paket).

## 9. Offene Fragen an Markus

- Wo liegt unser eigenes Repository (GitHub Pages unter `vwfox/…`, oder auf dem Pi im Netz)?
- Admin-Schutz des Servers: welche Anmeldung (Token, Basic Auth, später OIDC)?
- Sollen Bündel auch in anderen Apps (Daanse Board) laufen? Dann `@ddsr-flow/bundle-trust` von Anfang
  an als eigenes, veröffentlichtes Paket.
