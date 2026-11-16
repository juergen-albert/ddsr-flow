# Phase 5 – Messaging (2026-11-16)

Vorgezogen vor Phase 3 und 4 (Entscheidung 6). Ganz lokal, ohne Pi (Markus, 2026-11-16).

## Ausgangslage

Der aktuelle Stand von emf.services (Branch `snapshot`, 15.11.) kann deutlich mehr als im
Konzept angenommen:

- Registry-Ereignisse als CloudEvents über SSE (`/events`) und MQTT (`ddsr/events/<Vertrag>`).
- Aufrufe über `MessagingFlavor` (MQTT oder AMQP); hieß früher `MqttFlavor`.
- Rückgabewerte mit `delivery = STREAM` (Session je Aufruf) und `BROADCAST` (ein Kanal für
  alle Empfänger, Überlaufregel im Vertrag). Damit ist **Gerätezustand per Push** möglich,
  sobald ein Anbieter so eine Operation anbietet.

Der Pi-Broker (Build vom 5.11.) enthält die MQTT-Bündel bereits, sie sind aber aus
(`DDSR_MQTT_URL` fehlt). Am Pi wurde nichts geändert.

## Was steht

| Teil | Inhalt |
|---|---|
| `dev/docker-compose.yml` | lokaler Stack: DDSR-Broker (`eclipsefennec/emf.services:broker-0.1.0.202611152113-SNAPSHOT`, offen, MQTT-Ereignisse an) auf `:18887`, Mosquitto auf `:18830` (1883 ist lokal belegt). Start: `docker compose -f dev/docker-compose.yml up -d` |
| `vendor/` | DDSR-TS-Client (`@ddsr/model`, `client`, `telemetry`, `transport-mqtt`) als Tarballs vom selben Commit wie das Broker-Image; per `pnpm.overrides` eingebunden. Auffrischen: `vendor/README.md` |
| `packages/catalog` | `services.ecore` auf den Snapshot gehoben (Test: byte-gleich zu `@ddsr/model`); `Broker.invalidate()` |
| `packages/messaging` (`@ddsr-flow/messaging`, nur Node) | `Messaging`: typisierter Katalog, Aufruf über `MessagingFlavor`, Abo von `BROADCAST`/`STREAM`, Registry-Ereignisse über SSE oder MQTT (Doppelte gefiltert). `FlowClient`: je Implementierung REST oder Messaging, Beobachten per Push oder Abfrage, Neuentscheidung bei Registry-Ereignissen. `testing`: virtuelle Steckdose (`flow.test.VirtualPlug`, nur MQTT, `changes` als Broadcast). Die Draht-Logik ist die des Clients |
| `ddsr.ecore` | `Broker.events` (NONE/SSE/MQTT), `Broker.mqttUrl`, `Broker.transport` = Vorliebe bei beidem; `DdsrStateEventDefinition.operation` (Push-Operation, leer = die einzige des Vertrags); neu `DdsrRegistryEventDefinition` (Start-Ereignis: Implementierung erscheint/verschwindet) |
| M2T / Validierung | Broker-Felder, `ddsr-in.operation`, Start-Ereignis → `ddsr-registry`; Registry-Ereignis braucht Broker mit Ereignissen, MQTT braucht `mqttUrl` |
| Node-RED | `ddsr-broker` hält einen `FlowClient`; `ddsr-call` ruft je Implementierung über REST oder MQTT; `ddsr-in` Push, sonst Abfrage, Status „waiting“ statt Fehler ohne Implementierung; neu `ddsr-registry` |

Tests: 92 grün. Die Tests gegen den lokalen Stack (Messaging, FlowClient, Node-RED) laufen nur,
wenn er läuft; sonst werden sie übersprungen.

**Abnahme (live, lokal):** Server gestartet, virtuelle Steckdose `vplug:accept` angemeldet,
Modell `auto-off` (Golden-Datei) per `PUT` abgelegt und deployt (keine Probleme, 11 Knoten).
Steckdose „von Hand“ eingeschaltet → der Flow hat sie per Push erfahren und nach **1056 ms**
(Timer 1 s) über MQTT ausgeschaltet. Beim Rückzug genau ein `FLOW REGISTRY UNREGISTERING`.

## Befunde

- Der Broker liefert ein `UNREGISTERING` über MQTT mehrfach (gewollte Überlieferung, EVENTING.md).
  `Messaging` filtert nach Typ, Referenz und Zeitpunkt.
- Broadcasts sind nicht „retained“: `ddsr-in` meldet im Push-Modus erst die erste Änderung,
  nicht den Anfangszustand (wie ein BPMN-Ereignis). Wer den Zustand braucht, ruft eine
  lesende Operation.
- Zwei EMF-Registrierungen derselben nsURI (`services`): der Katalog nimmt die schon
  registrierte (die generierte aus `@ddsr/model`); beide Wege lesen den Katalog fehlerfrei.
- Die echten Geräte am Pi bieten nur REST an; Push für sie braucht Anbieter mit
  `BROADCAST`-Operation (Runtime-Seite, nicht ddsr-flow).

## Offen

- Pi: MQTT-Ereignisse einschalten (`DDSR_MQTT_URL`) – nur wenn gewünscht, nicht nötig für lokal.
- AMQP-Flavors (Client kann es, `Messaging` ruft vorerst nur MQTT).
- `STREAM` mit Argumenten (Abo mit Parametern) – Modell hat noch keine Bindings an `ddsr-in`.
- Anbieter-Seite über MQTT (Phase 4): `MqttOperationServer` + Publish sind im Client vorhanden
  und in der virtuellen Steckdose schon erprobt.
