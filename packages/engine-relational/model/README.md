# Modelle des Bündels relational

| Datei | Herkunft | Lizenz |
|-------|----------|--------|
| `relational-mapping.ecore` | **neu** (dieses Repo): O/R-Mapping, Objektseite Ecore, Tabellenseite CWM; Aufbau nach daanse `mapping.relational/model/orm.ecore` (siehe `docs/relational-mapping.md`) | EPL-2.0 |
| `mask.ecore` | **neu** (dieses Repo): Masken Domäne ↔ Vertrag (siehe `docs/shop-service.md`) | EPL-2.0 |
| `cwm/core.ecore` | `org.eclipse.daanse.cwm` `model/cwm/objectmodel.core/model/core.ecore` | EPL-2.0 |
| `cwm/datatypes.ecore` | `model/cwm/foundation.datatypes/model/datatypes.ecore` | EPL-2.0 |
| `cwm/keysindexes.ecore` | `model/cwm/foundation.keysindexes/model/keysindexes.ecore` | EPL-2.0 |
| `cwm/behavioral.ecore` | `model/cwm/objectmodel.behavioral/model/behavioral.ecore` | EPL-2.0 |
| `cwm/instance.ecore` | `model/cwm/objectmodel.instance/model/instance.ecore` | EPL-2.0 |
| `cwm/relational.ecore` | `model/cwm/resource.relational/model/relational.ecore` (mit dem Unterpaket `enumerations`) | EPL-2.0 |
| `fennec/eorm.ecore` | `emf.persistence-jpa` (Repo `dim_xdp`) `org.eclipse.fennec.persistence.orm/model/eorm.ecore` | EPL-2.0 (Kopf in der GenModel-Annotation `copyrightText`) |

Quelle der CWM-Dateien: `~/dev2/org.eclipse.daanse.cwm`, Commit `6344838`
(„emf/standard, resource.relational, units, spatial, notation, semantictype.xmla …“), dieselbe Quelle
wie `ddsr-matter-bridge/model/cwm` (`core`, `datatypes`, `behavioral` sind dort bytegleich). Die
Dateien sind unverändert kopiert (EPL-Kopf erhalten). Kopiert ist nur, was `relational.ecore` zum
Auflösen braucht: `relational` verweist auf `core`, `datatypes`, `keysindexes`, `behavioral` und
`instance`; diese verweisen nur auf `core`.

`eorm.ecore` ist das ausführbare Format der JPA-Laufzeit von Fennec. Das Bündel braucht es nur, um
einen Export (`toEorm`) zu laden und zu prüfen (Tests); es ist unverändert kopiert.

**Nicht hier:** `clusters.ecore` und `types.ecore` (emf.matter) werden nie eingecheckt, auch nichts
daraus Abgeleitetes.
