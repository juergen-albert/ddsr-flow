# Phase 4 – Anbieter-Seite (2026-11-16)

Ein Flow setzt einen Vertrag um und meldet sich beim Broker als Implementierung an.
Über MQTT, ganz lokal (`dev/docker-compose.yml`).

## Was steht

| Teil | Inhalt |
|---|---|
| `ddsr.ecore` | `DdsrProvider.mqttUrl` (leer = die des Brokers), `DdsrProvider.channel`; neu `DdsrBroadcastEventDefinition` (Wurf-Ereignis: nächster Wert einer `BROADCAST`-Operation). Schon da: `DdsrOperationEventDefinition` (Start: Aufruf kommt an), `DdsrReplyEventDefinition` (Ende: Antwort oder deklarierte Exception), `ownContract` (eigener Vertrag, Entscheidung 4) |
| M2T | `DdsrProvider` → Konfig-Knoten `ddsr-provider` (eigener Vertrag als XMI-Text); Start mit Aufruf → `ddsr-provide`; Ende mit Antwort → `ddsr-reply`; Zwischen-/End-Wurf mit Broadcast → `ddsr-broadcast` |
| Validierung | Anbieter braucht Broker, `implementationId`, Vertrag oder eigenen Vertrag und einen MQTT-Broker; Operation höchstens einmal behandelt; beim eigenen Vertrag: unbekannte Operation = Fehler, unbehandelte = Warnung, Exception ohne `code` = Warnung; Aufruf nur am Start, Antwort nur am Ende, Broadcast nur als Wurf |
| `@ddsr-flow/messaging` | `FlowProvider`: Vertrag aus dem Katalog oder eigener (vorher `ensureEntry`), `MessagingFlavor` je Operation, `MqttOperationServer` des Clients, Anmelden; `stop()` zieht erst zurück, dann endet das Bedienen. `DeclaredError` für deklarierte Exceptions. `FlowClient` liefert deklarierte Exceptions über MQTT wie über REST (`err.exception` = Name) |
| Node-RED | `ddsr-provider` startet nach allen Knoten des Deploys; `ddsr-provide` → `msg.payload` = benannte Argumente, `msg._ddsrCall`; `ddsr-reply` beantwortet den Aufruf (Zeitlimit 30 s); `ddsr-broadcast` sendet `msg.payload` |
| Server | lädt Modelle mit eigenem Vertrag; Katalogprüfung auch für Anbieter eines Katalog-Vertrags |

Beispiel und Abnahme: Modell `presence` (Golden-Datei) bietet den eigenen Vertrag
`flow.test.Presence` an (`setPresent` speichert und sendet per Broadcast, `isPresent`,
`setMode` mit deklarierter Exception `UnknownMode`).

Tests: 100 grün.

**Abnahme (live, lokal, über den Server):** `presence` und `auto-off` per REST abgelegt und
deployt; von außen über MQTT aufgerufen: `setPresent(true)` → `true`, `isPresent` → `true`,
`setMode("party")` → Exception `UnknownMode`; nach dem Undeploy ist die Implementierung weg.

## Befunde

- **Deklarierte Exceptions über MQTT** brauchen am `ServiceException` eine Eigenschaft
  `code` (IntProperty); ohne sie kommt nur ein einfacher Fehler an. Über REST zählt der
  Status. Die Validierung warnt beim eigenen Vertrag.
- **Jedes Deploy startet alle Flows neu** (Full-Deploy, siehe Phase 2). Ein Anbieter zieht sich
  dabei kurz zurück und meldet sich neu an; Konsumenten sehen `UNREGISTERING`/`REGISTERED`.
  Abhilfe später: nur geänderte Tabs neu starten.
- **Lautes `@emfts/core`:** Beim Lesen des Broker-Katalogs schreibt der XMI-Parser für jeden
  Verweis auf das nicht geladene Tags-Paket (`http://eclipse.org/fennec/tags/1.0`) eine Zeile
  `Forward ref UNRESOLVED` auf die Konsole. Harmlos, aber es füllt das Log (Kandidat für ein
  EMFTs-Ticket: Logging abschaltbar).
- Der Abnahme-Server der Phase 5 lief versehentlich weiter (falsche PID beim Beenden); jetzt
  beendet. Der Server zieht bei SIGTERM sauber zurück.

## Offen

- Anbieter über REST (`restDispatcher` aus `@ddsr/flavor-rest`, Endpunkt im Server).
- Fehler im Flow (Knoten wirft) beantworten den Aufruf noch nicht sofort, erst das Zeitlimit.
- `STREAM`-Operationen anbieten (Session je Aufruf) – im Client vorhanden, im Modell noch nicht.
