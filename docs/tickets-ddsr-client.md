# Ticket-Entwürfe für den DDSR-Client (`eclipse-fennec/emf.services`, `ddsr-ts-client`)

Stand 2026-11-16. Noch **nicht** angelegt – Markus: „EMF-Services warten wir noch“. Grundsatz (Markus): wenig Logik in
den Client; ddsr-flow baut seine Logik selbst und meldet nur echte Lücken.

---

## T1 – flavor-rest: encode the request body by `consumes` (JSON)

`buildRequest` (`packages/ddsr-flavor-rest/src/request-builder.ts:84`) always sends
`Content-Type: application/xml` with an XMI body. The REST flavors of the runtimes declare
`<consumes>application/json</consumes>` (for example `matter.OnOff.*` on the Pi broker) and
expect JSON. A TS consumer cannot call these operations with the client today.

Expected: choose the body codec by the first `consumes` entry (JSON through the EMF JSON
mapping, XMI otherwise). Same for decoding by `produces` (line 72 does this for `Accept` only).

## T2 – client: entry point without `node:` imports

`@ddsr/client` imports `node:crypto` (`fingerprint/service-description-fingerprint.ts:14`) and
`node:http`/`node:https` (`tls/tls-fetch.ts:14-16`). A browser application (catalog, fingerprint
check in an editor) cannot use the package.

Expected: a browser-safe entry point (for example `@ddsr/client/browser`) or Web Crypto for the
fingerprint and TLS only behind a separate export.

## T3 – client: dynamic invoke by operation name

`serviceProxy` needs a typed interface. Generic tools (flow nodes, dashboards) know the
contract only at run time.

Expected: `invoke(implementation, operationName, args: Record<string, unknown>)` on the
existing flavor plugins, nothing more (no catalog logic).

## T4 – messaging: status and gaps (question first)

Present: `@ddsr/transport-mqtt` (`MqttFlavorPlugin`, `MqttEventSource`, `MqttOperationServer`,
MQTT RPC). Not present: a protocol-neutral messaging flavor (Gecko Messaging style, as named
in the ddsr-flow concept). The Pi broker announces only `RestFlavor`s.

Questions: Is MQTT the messaging path for DDSR, or does a `MessagingFlavor` come? Does the TS
client receive broker events over MQTT with the same CloudEvent types as over SSE
(`/events`)? What is needed so a TS consumer gets state changes pushed (not polled)?

## T5 – broker (not client): serve the referenced EPackages

The catalog refers to eTypes by nsURI (`https://iwoms.org/emf/matter/1.6.1/clusters`,
`urn:zigbee-model:core:1.0`, …), but the broker does not serve these EPackages
(`/models`, `/packages` → 404). A generic client cannot type the payloads (needed for OCL over
the data and for generated forms).

Expected: `GET {base}/packages/{nsURI}` (or a link in the catalog) that returns the `.ecore`.

## T6 – `@ddsr/model`: publish it, or align the `@emfts/core` version

`@ddsr/model` is not on npm and pins `@emfts/core 0.3.0-next.4`; the Daanse Board and ddsr-flow
use `0.3.0-next.6`. Linking the package locally loads two copies of `@emfts/core` (separate
registries, `instanceof` fails). ddsr-flow therefore types `ContractRef.resolved` and
`DdsrProvider.ownContract` as `EObject` and loads `services.ecore` at run time.

Expected: `@ddsr/model` published (next tag) with `@emfts/core` as a peer dependency.
