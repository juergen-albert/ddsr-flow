# Vendored DDSR TypeScript client

The DDSR TS client is not on npm. These tarballs are `pnpm pack` of
`eclipse-fennec/emf.services` `ddsr-ts-client/packages/*`, branch `snapshot`,
commit `8341b2e` (2026-11-15), the same code as the broker image
`eclipsefennec/emf.services:broker-0.1.0.202611152113-SNAPSHOT` in `dev/docker-compose.yml`.

| Tarball | Package |
|---|---|
| ddsr-model-1.0.0.tgz | @ddsr/model (generated from services.ecore; `packages/catalog/model/services.ecore` must stay identical, a test checks it) |
| ddsr-client-1.0.0.tgz | @ddsr/client |
| ddsr-telemetry-1.0.0.tgz | @ddsr/telemetry |
| ddsr-transport-mqtt-1.0.0.tgz | @ddsr/transport-mqtt |

The root `package.json` maps the four names to these files (`pnpm.overrides`), so the
client's own dependencies on each other resolve here too.

Refresh:

```sh
git clone --depth 1 -b snapshot https://github.com/eclipse-fennec/emf.services.git /tmp/emfs
cd /tmp/emfs/ddsr-ts-client && pnpm install --no-frozen-lockfile
for p in ddsr-telemetry ddsr-model ddsr-client ddsr-transport-mqtt; do
  (cd packages/$p && pnpm run build && pnpm pack --pack-destination <ddsr-flow>/vendor)
done
cp /tmp/emfs/org.eclipse.fennec.services.model/model/services.ecore <ddsr-flow>/packages/catalog/model/
```

Then update the commit above and the broker image tag. Replace with npm versions once published.
