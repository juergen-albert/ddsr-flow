# Relationales Mapping (Prototyp, Stand 2026-12-04)

Bündel `@ddsr-flow/engine-relational` (`packages/engine-relational`). Entscheidung Markus: das
O/R-Mapping lebt in ddsr-flow (nicht in daanse, nicht in Gene), als Teil der Transformationsschicht.

## 1. Zweck

Ein Domänenmodell ist Ecore (Beispiel: Kunde, Bestellung, Bestellposition, Adresse, Lieferant,
Besteller). Ein **Mapping-Modell** verbindet es mit einer relationalen Beschreibung (CWM
`resource.relational`: Katalog, Schema, Tabelle, Spalte, Primär- und Fremdschlüssel, SQL-Typen).
Aus dem Mapping-Modell entstehen:

- eine Prüfung (Validator), ob das Mapping vollständig und widerspruchsfrei ist,
- ein Vorschlag (Ableitung) aus einem EPackage: Schema **und** Mapping,
- der Export nach Fennec **eorm** (das ausführbare Format der JPA-Laufzeit),
- DDL-Text (PostgreSQL, SQLite),
- zwei Flow-Elemente, die ein Objekt in Zeilen und Zeilen in ein Objekt umwandeln (rein, ohne Datenbank).

## 2. Einordnung in die Transformationsschicht

| Abbildung | zwischen | Ort |
|---|---|---|
| **Relationales Mapping** | Domäne ↔ Datenbank | dieses Bündel |
| Masken | Domäne ↔ Vertrag (REST-Route, später DDSR) | dieses Bündel, `model/mask.ecore` (`shop-service.md`) |
| Geräte-Mapping | Gerät (Matter) ↔ Vertrag | Matter-Bridge (`mapping.matter`) |

Alle drei folgen demselben Muster: zwei Modelle, ein Mapping-Modell mit Ankern auf beide Seiten,
ein Validator, eine Laufzeit, die nur das Mapping liest.

## 3. Metamodell

Datei `packages/engine-relational/model/relational-mapping.ecore`, nsURI
`http://eclipse.org/fennec/flow/relational/1.0`, Präfix `orm`. Aufbau nach daanse
`mapping.relational/model/orm.ecore` (JPA 3.1): **jedes Thema hat genau einen Platz, nichts ist
implizit, ein Validator prüft es**. Die Anker (`ecore*`, `cwm*`) sind die einzige Wahrheit; was aus
einem Anker folgt (Schema, Primärschlüssel, SQL-Typ, Nullbarkeit, Zielklasse), hat kein eigenes Feature.

| Klasse | Ecore-Anker (Objektseite) | CWM-Anker (Tabellenseite) | Bedeutung |
|---|---|---|---|
| `OrmElement` (abstrakt) | – | – | eigene kleine Wurzel: `name`, `description` |
| `EntityMappings` | – (folgt aus den Typen) | – (folgt aus den Tabellen) | Wurzel; Typen und Generatoren der Einheit |
| `ManagedType` (abstrakt) | `ecoreClass: EClass` | – | persistente Klasse; je eigenes Feature genau ein Mapping |
| `IdentifiableType` (abstrakt) | – | – | `id`, `embeddedId`, `version` |
| `Entity` | (geerbt) | `cwmTable: NamedColumnSet`, `cwmDiscriminatorColumn: Column` | Entität; `inheritanceStrategy` an der Wurzel, `discriminatorValue`, `primaryKeyJoin` (JOINED) |
| `MappedSuperclass` | (geerbt) | – | gibt Mappings an Unterklassen, keine eigene Tabelle |
| `Embeddable` | (geerbt) | – | eingebettete Klasse, Spalten in der Tabelle des Besitzers |
| `AttributeMapping` (abstrakt) | – | – | ein Feature eines Typs; `access` |
| `ValueMapping` (abstrakt) | `ecoreFeature: EStructuralFeature` | – | Wert: `EAttribute` (Basic, Id, Version) oder einwertige Containment-`EReference` (Embedded, EmbeddedId) |
| `Base` (abstrakt) | – | über `column` | Wert mit Spalte |
| `SimpleBase` (abstrakt) | – | – | `fetch`, `enumerated` (genau bei `EEnum`) |
| `Basic` | `EAttribute` | `Column` | einfacher Wert |
| `Id` | `EAttribute` oder **keins** (Ersatzschlüssel) | `Column` im Primärschlüssel | Schlüssel; `generatedValue` |
| `Version` | `EAttribute` | `Column` | optimistisches Sperren |
| `Embedded` | Containment-`EReference` | – | eingebetteter Wert |
| `EmbeddedId` | Containment-`EReference` | – | zusammengesetzter Schlüssel in einem Embeddable |
| `Transient` | `ecoreFeature: EStructuralFeature` | – | ausdrücklich nicht persistent |
| `RelationshipMapping` (abstrakt) | `ecoreReference: EReference` | – | Beziehung; `fetch`, `cascade`, `joinTable` |
| `OwnableRelationship` (abstrakt) | Gegenseite = `eOpposite` | – | `owningSide` |
| `ManyToOne` | einwertige Querreferenz | über `join` | immer Besitzerseite |
| `OneToOne` | einwertige `EReference` | `join` oder `primaryKeyJoin` | |
| `OneToMany` | mehrwertige `EReference` | `join` (Schlüssel in der Zieltabelle) oder `joinTable` | |
| `ManyToMany` | mehrwertige Querreferenz | `joinTable` | |
| `ColumnRef` (abstrakt) | – | `cwmColumn: Column` | Verweis auf eine Spalte |
| `Column` | – | (geerbt) | Spalte mit `insertable`, `updatable` |
| `JoinColumn` | – | `cwmColumn`, `cwmReferencedColumn` | ein Spaltenpaar ohne Fremdschlüssel |
| `Join` | – | `cwmForeignKey: ForeignKey` | **der eine Platz** der Join-Spalten: Fremdschlüssel **oder** Spaltenpaare |
| `JoinTable` | – | Tabelle folgt aus `join` | `join` (zum Besitzer), `inverseJoin` (zum Ziel) |
| `Generator` (abstrakt), `SequenceGenerator` | – | `cwmSchema: Schema` | `sequenceName` als Text (CWM 1.1 kennt keine Sequenz) |
| `GeneratedValue` | – | – | `strategy` IDENTITY, SEQUENCE, UUID; `generator` genau bei SEQUENCE |

Aufzählungen: `AccessType`, `EnumType` (ORDINAL, STRING), `FetchType`, `GenerationType` (IDENTITY,
SEQUENCE, UUID – kein AUTO, nichts implizit; TABLE nicht im Prototyp), `InheritanceType`
(SINGLE_TABLE, JOINED, TABLE_PER_CLASS), `CascadeKind`.

Die CWM-Seite sind Kopien aus `org.eclipse.daanse.cwm` (Commit `6344838`): `relational.ecore` und
nur die Pakete, die es zum Auflösen braucht (`core`, `datatypes`, `keysindexes`, `behavioral`,
`instance`); Herkunft in `packages/engine-relational/model/README.md`.

**Generierter Code oder dynamisches EMF?** Das Mapping-Modell und CWM laufen als **dynamisches EMF**
(wie in der Matter-Bridge, `src/cwm/model.ts`). Grund: das Mapping verweist auf CWM `relational`,
das auf `core` und vier weitere Pakete aufbaut (zusammen ~190 KB Ecore mit OCL-Delegaten);
generierter Code dafür wäre groß und für einen Prototyp ohne Nutzen. Das kleine Paket der
Flow-Elemente (`reltasks`) ist dagegen wie alle Bündel-Pakete mit `emfts-codegen` generiert
(`packages/flow-model`, Eintrag `@ddsr-flow/model/reltasks`).

**Eigenheiten von EMFTs**, die der Code abfängt: Gegenseiten (`eOpposite`) setzt EMFTs nicht
selbst; `getResources().add()` setzt die ResourceSet der Resource nicht (`newResource` tut es, sonst
lösen Proxies nicht auf); eine Domänen-EPackage liegt in einer Resource mit ihrer nsURI als URI und
ist unter der nsURI registriert, damit Verweise als `href="nsURI#//Kunde"` geschrieben und gelesen
werden (wie in eorm).

## 4. Unterschied zu daanse `orm.ecore`

| | daanse | hier |
|---|---|---|
| Objektseite | CWM core: `core::Class`, `core::Attribute`, `relationships::AssociationEnd`, `behavioral::Operation`, Pfade als Listen von `StructuralFeature` | **Ecore**: `EClass`, `EAttribute`, `EReference`, `EStructuralFeature` |
| Wurzel | `OrmElement` erbt `core::ModelElement` (Name, Sichtbarkeit, Tagged Values) | eigenes `OrmElement` (`name`, `description`) |
| Tabellenseite | CWM `resource.relational` | gleich |
| Gegenseite einer Beziehung | anderes Ende der Assoziation | `EReference.eOpposite` |
| Mehrere Ids | `cwmIdClass` Pflicht | mehrere `Id` ohne Id-Klasse (Ecore hat keine) |
| Ersatzschlüssel | – | `Id` ohne `ecoreFeature` |
| `JoinedTable` | abstrakte Oberklasse von Secondary-, Collection-, JoinTable | nur `JoinTable` (mit `join`, `inverseJoin`) |

**Warum Ecore statt CWM core auf der Objektseite?** Von CWM core wird nichts gebraucht. Was CWM core
mehr kann als Ecore – Assoziationsklassen, nicht navigierbare Enden, geteilte Aggregation – kennt JPA
nicht. Ein Domänenmodell liegt in ddsr-flow ohnehin als Ecore vor (DDSR-Verträge, Model Atlas);
ein Umweg über eine CWM-Kopie (Ecore → CWM-Import wie in der Bridge) brächte eine zweite Wahrheit
und eine Spur zwischen beiden. Fennec eorm verankert ebenfalls in Ecore (`EClassObject`,
`EFeatureObject`), der Export ist damit direkt.

## 5. Validator

`check(mapping)` gibt Befunde `{ severity, rule, path, message }`, `validate(mapping)` die Fehler als
Text `Regel Pfad: Meldung`, z. B.
`E5 shop/entity:Bestellung/manyToOne:kunde/join:fk_bestellung_lieferant_lieferanten_id: The referenced column shop.lieferant.lieferanten_id is not in shop.kunde`.
Regeln nach `OrmModelValidator` von daanse, für die Teilmenge:

| Regel | Inhalt |
|---|---|
| E1 | Vollständigkeit: jedes eigene Feature der Klasse genau ein Mapping (sonst `Transient`); kein Mapping eines fremden Features; je Klasse höchstens ein Typ |
| E2 | Anker: Art des Features passt zur Art des Mappings (Basic → EAttribute einwertig, Embedded → einwertiges Containment auf ein Embeddable, ManyToOne → einwertige Querreferenz, …); Ziel ist eine Entität |
| E3 | Spalten: ein Wert-Mapping hat eine Spalte in einer Tabelle seiner Entität (MappedSuperclass/Embeddable: der nutzenden Entitäten); Nullbarkeit gegen Untergrenze (Warnung) |
| TYPE | SQL-Typ passt zum EDataType (Tabelle `sqltypes.ts`); `enumerated` genau bei `EEnum`, STRING → Textspalte, ORDINAL → Ganzzahl |
| E4 | Beziehungen: Besitzerseite genau eine Verbindung (join, joinTable, primaryKeyJoin), Gegenseite keine und eine gemappte `eOpposite`; von zwei Gegenseiten genau eine Besitzer |
| E5 | Joins: Fremdschlüssel **oder** Spaltenpaare; Spalten in der erwarteten Tabelle, Bezüge in der Zieltabelle; gleiche SQL-Typen |
| E6 | Vererbung: Strategie nur an der Wurzel und dort Pflicht, wenn es Unterentitäten gibt; SINGLE_TABLE braucht Diskriminator, Unterklassen keine eigene Tabelle; JOINED: eigene Tabelle und `primaryKeyJoin` über den Primärschlüssel; Diskriminatorwerte gesetzt und eindeutig; TABLE_PER_CLASS: Fehler (braucht Overrides) |
| E7 | eine Spalte höchstens einmal schreibend genutzt |
| E8 | Identität: Id oder EmbeddedId an der Wurzel; die Id-Spalten sind genau der Primärschlüssel |
| E9 | GeneratedValue: Strategie gesetzt; SEQUENCE genau mit SequenceGenerator; IDENTITY/SEQUENCE nur Ganzzahl, UUID nur Text |
| E10 | Namen: Name eines verankerten Elements = Name des Ankers; Entitäts- und Generatornamen eindeutig |
| E11 | (Warnung) Spalten gemappter Tabellen ohne Mapping |

## 6. Ableitung („Vorschlag“)

`derive(ePackage, { schema, naming: 'snake_case' | 'as_is', inheritance: 'SINGLE_TABLE' | 'JOINED', stringLength })`
baut **beide** Seiten: CWM-Katalog mit Schema, Tabellen, Spalten, Primär-, Fremd- und
Unique-Schlüsseln, SQL-Typen (`SQLSimpleType` im Katalog) – und das Mapping. Regeln wie der
eorm-Assistent von Gene (README „Ableitungsregeln“, nach dem `MappingProcessor` von Fennec):

- **Id:** Annotation `http://eclipse.org/fennec/persistence/1.0` `idFeatures` (Klasse oder Oberklasse),
  sonst `eIDAttribute`, sonst Ersatzschlüssel `id BIGINT` mit IDENTITY. **Erzeugung nur auf Ansage**
  (geändert 27.11., `shop-service.md` §5): Detail `generated` (IDENTITY, SEQUENCE mit
  `SequenceGenerator` `<tabelle>_seq`, UUID) derselben Annotation am Id-Feature; ohne es setzt die
  Anwendung die Id (kein Generator). Passt die Art nicht zum Typ: kein Generator, Hinweis.
- **Tabelle** je Entität (SINGLE_TABLE: nur die Wurzel der Hierarchie), Name in snake_case.
- **Attribut** → Basic (Spalte nullbar, wenn Untergrenze 0; in SINGLE_TABLE immer für Unterklassen);
  `EEnum` → `enumerated` STRING, `VARCHAR(64)`; Attribut `version` mit Ganzzahl-/Datumstyp → Version;
  `transient`/`derived`/`volatile` → Transient; mehrwertiges Attribut → Transient (Element-Collection fehlt).
- **Containment** → Fremdschlüssel in der Tabelle des Kindes (`<besitzer>_<pk>`, ON DELETE CASCADE),
  `cascade ALL`, `orphanRemoval`. Mit `eOpposite` (Container-Referenz) besitzt der ManyToOne der
  Gegenseite den Join, die Sammlungsseite hat `owningSide=false` (JPA `mappedBy`).
- **Klasse ohne Id**, ohne Ober-/Unterklassen, von keiner Querreferenz getroffen, genau von einer
  einwertigen Containment-Referenz gehalten, nur einwertige Attribute → **Embeddable**; Spalten
  `<referenz>_<attribut>` in der Tabelle des Besitzers.
- **Querreferenz einwertig** → ManyToOne mit Fremdschlüssel `<referenz>_<pk>`; mit einwertiger
  `eOpposite` → OneToOne (Besitzer nach Namensordnung, Unique-Schlüssel).
- **Querreferenz mehrwertig** → mit einwertiger `eOpposite` OneToMany `owningSide=false`; sonst
  ManyToMany mit **Join-Tabelle** `<tabelle>_<referenz>` (Primärschlüssel aus beiden Seiten, zwei
  Fremdschlüssel).
- **Vererbung:** Hierarchie über die erste Oberklasse im Paket; Wurzel mit Strategie, Diskriminator
  `dtype VARCHAR(31)`, Wert = Klassenname (auch bei JOINED gesetzt; RowsToObject braucht ihn nicht);
  JOINED: Tabelle je Klasse, Primärschlüssel = Id-Spalten der Wurzel, Fremdschlüssel zur Tabelle der
  Oberklasse, `primaryKeyJoin`.
- Referenz auf eine Klasse außerhalb des Pakets → Transient mit Beschreibung.

Der Vorschlag des Beispiels ist ohne Fehler und ohne Warnung (Test).

## 7. Export nach Fennec eorm

`toEorm(mapping)` schreibt XMI für `eorm.ecore` (`https://eclipse.org/fennec/persistence/eorm/1.0.0`,
Kopie in `model/fennec/`) als Text wie der Gene-Assistent: `EntityMappings` mit `package`, `schema`,
`sequenceGenerator`; je Entität `accessibleObject` (`EClassObject`), `table`, `inheritance`,
`discriminatorColumn`, `primaryKeyJoinColumn`, `attributes` (`id` mit `generatedValue`, `basic` mit
`enumerated`, `version`, `manyToOne`/`oneToMany`/`oneToOne`/`manyToMany` mit `joinColumn`,
`joinTable`, `mappedBy`, `cascade`, `embedded`, `transient`), `class`. Verweise auf Ecore per nsURI
mit `xsi:type`. Was eorm doppelt hält (Tabellen- und Spaltennamen, `mappedBy`, `targetEntity`), liest
der Export aus den Ankern. Der Test lädt den Export mit der kopierten `eorm.ecore` und prüft die
Hauptteile. Bekannt: EMFTs liest `enumerated` (Datentyp `Enumerator`) nicht als Wert; der Text ist richtig.

## 8. DDL

`toDdl(katalogOderSchema, { dialect: 'postgresql' | 'sqlite', mapping })`: `CREATE TABLE` mit Typen,
`NOT NULL`, Primär- und Unique-Schlüsseln; PostgreSQL: `CREATE SCHEMA`, Sequenzen und
`GENERATED BY DEFAULT AS IDENTITY` aus dem Mapping (CWM 1.1 hat dafür keinen Platz), Fremdschlüssel
als `ALTER TABLE` am Ende; SQLite: Fremdschlüssel in der Tabelle, Identity als `INTEGER PRIMARY KEY
AUTOINCREMENT`, kein Schema. Tabellen nach Abhängigkeit geordnet (Zyklen werden an einem nullbaren
Fremdschlüssel geschnitten). Eigener kleiner Generator; die Java-Renderer von daanse werden nicht genutzt.

## 9. Flow-Elemente

EPackage `reltasks` (`http://eclipse.org/fennec/flow/relational/tasks/1.0`), abstrakt `MappingTask`
(`mapping`: Ort des Mapping-Satzes, `entity`: Entität), Handler im Bündel:

- **`ObjectToRowsTask`** (Objekt → Zeilen): Wert des Tokens = Objekt (EMF-JSON mit `eClass` oder
  EObject) oder Liste; Ausgabe `[{ table, schema, values: { spalte: wert } }]` für das Objekt und alle
  enthaltenen Objekte. Querreferenzen geben nur Fremdschlüsselwerte. Ersatzschlüssel bekommen Nummern
  dieses Aufrufs (1, 2, …). Reihenfolge: referenzierte Tabellen zuerst. Datum als ISO-Text.
- **`RowsToObjectTask`** (Zeilen → Objekt): Liste von Zeilen → Liste der Wurzelobjekte (EMF-JSON);
  Klasse über den Diskriminator (sonst JOINED: tiefste Tabelle mit Zeile desselben Schlüssels);
  Containments über die Fremdschlüssel, Querreferenzen über die Schlüssel. Ein Fremdschlüssel auf ein
  Objekt, das nicht in den Zeilen ist, gibt einen **Stub** mit nur der Id (nicht bei Ersatzschlüssel).

Beide sind rein: kein SQL, keine Datenbank. Objekte auf den Drähten sind Graph-JSON (`shop-service.md` §4):
Querverweise auf Stubs und neue Objekte bleiben erhalten. ObjectToRows schreibt ein neues Objekt mit
erzeugtem Schlüssel, das nur eine Querreferenz hält (kein Container), mit. Der Mapping-Satz kommt vom Dienst
`flow.relational.mappings` (`MappingSource`) des Hosts, sonst lädt das Bündel Dateien
(`FileMappingSource`, relativ zu `FLOW_RELATIONAL_DIR` oder dem Arbeitsordner; `.orm.xmi`, die
Dateien seiner relativen `href`s und die `.ecore`-Dateien des Ordners, deren nsURI es nutzt; eine
schon registrierte EPackage wird nicht neu geladen). Server und Editor laden das Bündel; Palette
„Flow“: **Object → rows**, **Rows → object** (kein eigenes Panel und keine eigene Form; Untertitel
`Entität · Mapping`). Bibliothek: `RowMapper.objectToRows`, `rowsToObject`, `difference` (Vergleich
zweier Objektgraphen wie `EcoreUtil.EqualityHelper`).

### 9.1 ORM-Mapping-Knoten und DB-Box (03.12., Mapping-Draht und eine Box je Klasse 04.12.)

Zwei weitere Klassen in `reltasks` (generiert aus `packages/flow-model/model/reltasks.ecore`), Palette
„Database“:

- **`OrmMappingNode`** („ORM mapping“, `FlowNode`): `location` = die `.orm.xmi` (relativ zum Modellordner
  des Servers) und `database` = der logische Name der Datenbank (Pflicht; seit 04.12. hier, nicht mehr an
  der Box: Mapping + Ort der Daten, wie die DDSR-Quelle den Broker nennt). Kein Eingang, ein Ausgang: der
  **Mapping-Draht** (Typ „Mapping <Datei>“, eigene Farbe, Legende „mapping“) in den Eingang „Mapping“ von
  DB-Boxen; ein Knoten speist mehrere Boxen. Auf der Fläche: Name, Datei · DB, Domäne ↔ Schema, Zahl der
  Fehler des Validators. Der Inspektor setzt Datei und Datenbank. **Doppelklick** oder „⇄ Mapping view“ im Inspektor öffnet die **Mapping-Ansicht** in der
  Mitte: je Klasse die Features mit Typ, Art des Mappings und Spalten (Klasse.Feature ↔
  Tabelle.Spalte), die Meldungen des Validators (§5) und der Knopf **„Proposal from domain“**: die
  Ableitung (§6) aus dem Domänen-Paket, nur lesend; Zeilen, die vom Mapping abweichen, sind mit ≠ markiert.
- **`DbBox`** („DB box“, `Activity`): **eine Box je Klasse** (04.12., wie eine Instanz-Box je Klasse):
  `entity` = eine Wurzelklasse des Mappings (Pflicht), `ports` (Containment `DbPort`: `operation`
  CREATE/READ/UPDATE/DELETE, für READ `condition`, `fetch`, `orderBy`, `descending`, `limit`, `result`;
  die Klasse eines Ports ist die Klasse seiner Box, `DbPort.entity` ist entfallen). Mehrere Boxen
  derselben Klasse sind erlaubt (z. B. zwei verschiedene Reads), jede mit eigener Auswahl.
  Mapping und Datenbank kommen über den Draht vom Mapping-Knoten in den Eingang **„Mapping“** (oben links,
  eigene Zeile; `SequenceFlow` ohne `targetElement`) – wie Instanzquelle → „Instanzen“ (die Referenz
  `mapping`, die Auswahl im Inspektor und die gestrichelte Linie sind entfallen). Ohne Mapping-Draht hat
  die Box keine Ports. Kopf: **Klasse · DB Datenbank** (z. B. „Kunde · DB shop“; ein abweichender Name
  steht dazwischen). Die Klasse wählt der Inspektor (Auswahl der Wurzelklassen des verdrahteten
  Mappings); ein Wechsel der Klasse behält die Ports und benennt ihre Fehlerausgänge um. Eine neue Box
  hat nur „Mapping“ und den Exception-Ausgang; **⚙** zeigt die vier Operationen der Klasse (Zeilen
  create/read/update/delete mit Eingang, Ausgang und Fehlerausgang; ein Port mit Drähten geht erst nach
  Rückfrage, sein Fehlerausgang mit). Jeder Port hat rechts unter dem Ausgang einen **Fehlerausgang**
  (Fehler-Randereignis mit `errorCode` = `Klasse.OPERATION`). Wurzelklassen: die Entitäten, die kein
  Containment der Domäne hält. Semantik der Ports und Weg eines Fehlers: `shop-service.md` §5.
  Doppelklick öffnet ebenfalls die Mapping-Ansicht.
- **Typen der Ports** (strenge Typprüfung des Editors): CREATE/UPDATE/DELETE nehmen die Klasse der Box;
  CREATE/UPDATE geben die Klasse, DELETE den Schlüssel (Typ des Id-Features, mehrere: `{a, b}`); READ
  nimmt die Parameter (`any`) und gibt `Klasse[*]` (LIST) bzw. `Klasse` (FIRST). READ gibt **immer**
  Objekte der Klasse (seit 05.12.): FIRST ohne Zeile geht als `NotFound` an den Fehlerausgang des Ports;
  EXISTS (Eingang durchreichen) gibt es am Port nicht mehr (`DbPort.result` hat den Typ `ReadResult`
  mit LIST/FIRST; `ResultKind` mit EXISTS bleibt nur für die alte `DbQueryTask`, deren Modelle und Tests
  es nutzen). Ein altes Modell mit `result="EXISTS"` am Port: Prüfung meldet einen Fehler, zur Laufzeit
  `InvalidQuery`. Braucht ein späterer Schritt den Eingang, führt der Flow ihn sichtbar auf einem
  eigenen Zweig (Fork → Join, `shop-service.md` §7). READ mit einem **einzelnen Wert** als Eingang
  (Text, Zahl, Wahrheitswert; seit 05.12.): der Wert ist jeder Parameter der Bedingung
  (`kundennummer = :kundennummer`). CREATE/UPDATE nehmen auch ein Objekt ohne `eClass` (Ausgabe von
  „Neu“) als Objekt der Klasse der Box.
- **Ansicht „Modelle“**: Abschnitt „ORM mappings“ (`GET /api/relational/mappings`): jedes Mapping mit
  seinen Wurzelklassen als Kinder (der Editor lädt dafür die Beschreibung jedes Mappings). Eine **Klasse**
  auf die Fläche ziehen → DB-Box für die Klasse + Mapping-Knoten der Datei (einer je Prozess; gibt es ihn
  schon, nutzt die Box ihn mit; ein neuer bekommt Datenbank = Dateiname ohne `.orm.xmi`) + Mapping-Draht –
  wie eine DDSR-Klasse eine Instanz-Box + Quelle + Draht ergibt. Das **Mapping** selbst ziehen → nur der
  Mapping-Knoten (der vorhandene des Prozesses wird ausgewählt, sonst ein neuer). Doppelklick auf
  Mapping oder Klasse → Mapping-Ansicht.

Handler (`db-box.ts`): `mappingNodeHandler` (prüft `location` und `database`; kein Eingang; Ausgänge
nur in den Eingang „Mapping“ einer DB-Box; Typ des Drahts `mapping`) und `dbBoxHandler` (`ports: true`
im `ActivityHandler`: die Box hat eigene Ports, die Port-Regel der Instanz-Boxen gilt nicht; genau ein
Mapping-Draht; `entity` gesetzt; ein Port je Operation; ein Fehlerausgang mit Port-Namen braucht den
Port). `locationOf(box)` und `databaseOfBox(box)` lesen Datei und Datenbank über den Mapping-Draht,
`entityOfBox`/`portName` die Klasse aus der Box. `compile` lädt das Mapping und lehnt eine Klasse ab,
die keine Wurzelklasse ist; `arrive` führt den Port aus (`runPort(conn, mapper, Klasse, Port, Wert)`, eine
Transaktion). Die Prüfung im Editor kennt ein Mapping, sobald es geladen ist (`rememberMapping`), und
meldet dann eine Klasse, die keine Wurzelklasse ist, als Fehler (die Box hat dann keine Ports).

Server: `GET /api/relational/mappings` (die `.orm.xmi` des Modellordners), `GET
/api/relational/mapping?location=` (Beschreibung: Domäne, Schema, Klassen, Features, Meldungen),
`GET /api/relational/proposal?location=` (Ableitung). `location` muss relativ sein, auf `.orm.xmi` enden
und im Ordner bleiben (sonst 400); fehlt die Datei → 404.

Editor-SDK (neu): `EditorBundle.links` (Linien zu anderen Knoten; seit 04.12. ohne Nutzer),
`EditorBundle.view` (eine Ansicht in der Mitte für `open` und `ports`), `revalidate()`; seit 04.12.
`EditorBundle.models` (Abschnitte der Ansicht „Modelle“: `list`, `drop`, `open`; ein Eintrag kann
`children` haben, z. B. die Wurzelklassen eines Mappings), der Typ `mapping`
(`mappingOf`, Farbe `--t-mapping`) und `connect`, `place`, `boxOf` im SDK.

## 10. Beispiel

`packages/engine-relational/example/`: `shop.ecore` (Kunde mit Adressen als Containment und
bevorzugten Lieferanten n:m, Bestellung mit Positionen als Containment mit Gegenseite, Kunde,
Lieferant, Besteller und Lieferadresse als Querreferenzen, Status als `EEnum`, `version`, transiente
`summe`; Lieferant mit `idFeatures`-Annotation und eingebettetem Kontakt), der abgeleitete Katalog
`shop.schema.xmi`, das Mapping `shop.orm.xmi`, der Export `shop.eorm`, DDL `shop.postgresql.sql` und
`shop.sqlite.sql`. Der Test `derive.test.ts` prüft, dass die Dateien aktuell sind;
`RELATIONAL_WRITE_EXAMPLE=1` schreibt sie neu.

## 11. Offene Punkte

- Nicht im Prototyp: benannte Abfragen, Result-Set-Mappings, Entity-Graphen, Listener/Callbacks,
  Konverter, Map-Keys, Attribute-/Association-Overrides, Element-Collections, Secondary Tables,
  TableGenerator, `OrderColumn`/`OrderBy` (RowsToObject hält die Reihenfolge der Zeilen),
  Tagged Values (als EAnnotations, falls nötig).
- TABLE_PER_CLASS: im Metamodell, aber Validator-Fehler (braucht Overrides); ein MappedSuperclass mit
  mehreren Entitäten braucht ebenso Overrides. Die Ableitung erzeugt keine MappedSuperclass.
- Mehrfachvererbung: nur die erste Oberklasse im Paket bildet die Hierarchie (Hinweis der Ableitung).
- EmbeddedId: im Metamodell und im Validator, nicht in der Ableitung und nicht in RowsToObject getestet.
- Editor: kein eigenes Panel für `mapping`/`entity` der alten Aufgaben (generisches Formular), keine
  Typen der Drähte der alten Aufgaben (`any`). Die Typen der Ports der DB-Box prüft nur der Editor, nicht
  die Engine.
- DB-Box: `UPDATE` ohne Orphan-Removal; der Fehlerausgang eines Ports nimmt jeden Fehler des Ports (kein
  Filter nach Code); Mapping-Ansicht nur lesend (kein Editor für das Mapping; der Vorschlag wird nicht
  geschrieben). Zwei Mapping-Knoten derselben Datei mit verschiedenen Datenbanken in einem Prozess: das
  Ziehen einer Klasse nimmt den ersten Knoten der Datei.
- Prozessdaten: Felder der Nachricht ohne Typ (`any`); die Fläche zeigt die Datenassoziationen einer Box
  nicht an (nur der Inspektor; die Shop-Flows nutzen sie seit 05.12. nicht mehr). Gelesene Objekte als
  Referenzen in einem neuen Objekt: jedes READ vergibt eigene `$id`s im Graph-JSON; setzt „Neu“ oder ein
  Script mehrere Graphen mit `$id`/`$ref` zusammen, können sich die `$id`s überschneiden (im
  Shop-Beispiel kommen keine vor).

- Ersatzschlüssel: ObjectToRows vergibt Nummern je Aufruf und nennt ihre Spalten in `Row.generated`;
  `DbWriteTask` ersetzt sie durch die Werte der Datenbank.
- Datenbankzugriff (SQLite, `DbWriteTask`, `DbQueryTask`), Masken und REST-Routen: `shop-service.md`.
