# Formulare aus dem Modell: Bündel `@ddsr-flow/engine-forms` (Konzept, Stand 2026-11-26)

Entwurf 1, Freigabe durch Markus für Schritt 1 und eine **Ausgabe-Seite** (Formular-Ergebnis, Seite).
**Gebaut (2026-11-26): Schritt 1 (Formular-Start) und die Ausgabe, siehe §12.** Das Konzept §1–§11 bleibt
als Plan der weiteren Schritte; wo §12 davon abweicht, gilt §12.

Ziel: ein Flow fragt Werte bei einem Menschen ab. Das Formular kommt aus dem Metamodell: der Flow
nennt eine Klasse (`matter:OnOff`, eine Klasse aus einem hochgeladenen `.ecore`, eine Klasse des
Katalogs), das Bündel zeigt dafür ein Formular, ein Mensch füllt es aus, der Wert geht als Token
(EObject, als EMF-JSON auf dem Draht) in den Flow. Für Formular, Darstellung und Prüfung nehmen wir
**EMFTs UI** (`@emfts/uimodel-composer`, `@emfts/vue-registry`), kein eigenes Formular-Framework.

Drei Fälle:

| Fall | Element | Wirkung |
|---|---|---|
| **Formular-Start** | `StartEvent` + `forms:FormEventDefinition` | jedes Absenden startet ein Token von außen (wie der manuelle Start, aber mit Formular) |
| **Formular-Schritt** („User Task“) | `forms:FormTask` | ein Token kommt an und wartet; das Formular ist offen, bis jemand es absendet oder die Frist abläuft |
| **Formularseite** | (Server) | jedes Formular hat eine URL; eine Liste zeigt die offenen Formulare |

## 1. Ausgangslage in ddsr-flow

| Was | Stand |
|---|---|
| Formulare im Inspektor | gibt es schon mit EMFTs UI: `packages/editor/src/forms.ts` `deriveForm(EClass): FormView` (übernommen aus `EMFTs/emfts-flow-editor/src/deriveForm.ts`), gerendert in `components/ObjectEditor.vue` mit `<FormViewComposer :component="form" :model="obj">`; Plugin `EmftsRendererPlugin` und `EnumSelect` (Enum über den Namen des Literals) in `editor/src/main.ts` |
| Versionen | `@emfts/uimodel-composer` 0.0.2-next.2, `@emfts/vue-registry` 0.0.1-next.3 (npm). Im EMFTs-Repo: Tag `uimodel-composer@0.0.2-next.2` = `ff9e872` (2026-10-22); danach nur `a80e3a5` (2026-11-24, Diagramm). Wir sind also auf dem Stand des Kerns. Der lokale Checkout von `emfts-vue-registry` steht bei Tag `0.0.1-next.2`, hinter npm |
| Wert mit Klasse | Manueller Start: `flow:ManualEventDefinition` mit `type` oder `classifier` (`href="nsURI#//Name"`), Wert als Literal (JSON für eine Klasse), `POST /api/engine/:deployment/trigger/:element` (`metamodel.md`, „Manueller Start“) |
| Prüfung eines Objekts | `checkObject(json, EClass, classes)` in `engine-codecs/src/codecs.ts` (Cast, XMI): Klasse, Features, Typen der Attribute, Pflicht-Features (`lowerBound ≥ 1`), enthaltene Objekte. Prüft keine `upperBound` außer „Liste oder nicht“ |
| Warten von Token | Kern: `CoreHost.wait`, `EventDefinitionRuntime.wait(definition, event, token, take)` (Signale), `EventDefinitionHandler.starts/catches` (`engine/src/host.ts`) |
| Bündel als Vorbild | `engine-states` (`states.md`): eigenes EPackage, Handler, Ports über `sourcePort`, Ereignis im Spurmodell (`StateChanged`), Dienst des Servers (`flow.states.store`), Editor-Teil mit Panel, Form und Live-Chips |
| Klassen der Modellquellen | Katalog, Model Atlas, hochgeladene `.ecore` (`editor/src/models.ts` `parseEcore`, `registerPackages`); Server: `GET /api/models`, `/api/models/content?nsUri=` (nur von diesem Host) |
| Anmeldung | keine. Server nur `127.0.0.1` gedacht (`status.md`); `bundle-store.md` §6 fordert einen Admin-Schutz |

## 2. Was EMFTs UI gibt

Alle Pfade unter `~/dev2/EMFTs/` (nur gelesen).

### 2.1 Pakete

| Paket | Ort | Zweck | Reife |
|---|---|---|---|
| `@emfts/uimodel-composer` | `uimodel-composer/packages/uimodel-composer` (Monorepo `emf.ts.ui`, GitHub `eclipse-fennec/emf.ts.ui`) | UI-Modell (`model/uimodel.ecore`, nsURI `http://uimodel/1.0`) und Vue-3-Composer, die ein UI-Modell an ein EObject binden | npm 0.0.2-next.2; 11 Testdateien (expandFeatures, genericTemplate, resolveStructure, i18n, css …), ausführliches README (deutsch), CI; aktiv 2026-08 bis 2026-11 |
| `@emfts/vue-registry` | `emfts-vue-registry` | Registry der Vue-Komponenten je Datentyp, Enum, Referenz, Klasse, Feature; Plugin mit Standard-Editoren | npm 0.0.1-next.3; 8 Testdateien (76 Tests) |
| `@emfts/uimodel-diagram` | `uimodel-composer/packages/uimodel-diagram` | SVG-Diagramme mit ELK (`DiagramView`); kein Formular-Editor. Der Ordner `EMFTs/uimodel-diagram` ist eine alte Kopie | für Formulare ohne Bedeutung |
| `@emfts/codec.jsonschema` | `emfts-codec-jsonschema` | `EPackageToJsonSchemaConverter.convert(ePackage)`: JSON Schema 2020-12, `$defs` je Klasse, `required` aus `lowerBound`, Enums, Listen; Annotation `http://fennec.eclipse.org/jsonschema` (`pattern`, `minLength`, `maximum` …) | npm bis next.3, Tests |
| `@emfts/tsm-metatype` | `emfts-tsm-metatype` | OSGi-Metatype (TSM-Konfiguration) → EPackage (`toEPackage`, `toEObject`, `fromEObject`); **Beispiel `examples/config-forms`**: Formulare für zur Laufzeit erzeugte Klassen | nicht auf npm; Tests |
| UI-Modell-Editor | `uimodel-composer/apps/editor` | Baum, Live-Vorschau (auch mit `generic-default`), Eigenschaften, Undo (`@emfts/command`), XMI-Download | privat, App |
| `emfts-vue-renderer` | – | **leerer Ordner** | – |
| `model-ui` | – | Prototyp von 2024 (PrimeVue, vue-flow, eigene Ecore-Kopie) | veraltet, nicht nutzen |
| `~/dev2/uimodel` | – | Vorläufer des UI-Modells (Mai 2026): `uimodel.ecore` ohne AllFeatures/Templates, `uimodel.ocl` (Invarianten wie `featureBelongsToTargetClasses`), `anforderungen.md` | Anforderungen gelten weiter, Ecore ist überholt |

### 2.2 Das UI-Modell (`uimodel.ecore`)

- `UIModel`: `targetClasses`, `priority`, `filterExpression`, `styles`, `templates`, `components`.
- Behälter: `FormView` (`fields`, `validations`), `SectionView`, `TabView`, `SummaryView`,
  `TableView`, `MasterDetail`.
- `WidgetComponent` (abstrakt): **`feature` → `EStructuralFeature` (die Bindung)**, `label`,
  `placeholder` (`LocalizedEString`), `readOnly`, `required`, `visibilityCondition`, `validations`
  (`ValidationExpression`: `Expression` OCL oder JS, `defaultMessage`, `severity`), `bindings`.
- Widgets: `InputWidget`, `TextAreaWidget`, `NumberWidget`, `CheckboxWidget`, `DateWidget`,
  `ComboboxWidget`, `SelectWidget`, `ReferenceLinkWidget`.
- Platzhalter: **`AllFeatures`** (`with`, `eType`, `filter`, `template`, `cases`, `priority`),
  `TemplateCase`, `GroupWidget` (`layout`: VERTICAL, HORIZONTAL, GRID, TAB_FOLDER, SECTION),
  `Conditional`, `ForEach`, `UIModelOverlay`.
- `anforderungen.md`: UI-Modell getrennt vom Fachmodell (verweist nur darauf), beide als XMI in einem
  ResourceSet; Auswahl UI-Modell → Component → Vue-Komponente über die Registry; Widgets lesen mit
  `eGet`, schreiben mit `eSet`; Prüfung über `ValidationExpression` und OCL. Ein Formular-Designer
  ist dort ausdrücklich kein Ziel.

### 2.3 Vom EClass zum Formular: zwei Wege

**A) Deklarativ (im Kern des Composers).** `model/templates/generic-default.uimodel.xmi` liegt im
npm-Paket (Ordner `model/`, kein Export). Vier `FormView`s mit je einem `AllFeatures`-Block:
`identification` (ID-Attribute), `attributes` (EBoolean → Checkbox, Zahlen → Number, EDate → Date,
EEnum → Select, sonst Input), `references` (ReferenceLink), `derived` (readOnly). Der Composer
expandiert die Blöcke beim Rendern; exportiert sind `expandFeatures(eClass, block, ctx):
WidgetComponent[]` und `collectExpansionContext(root)` (`src/allfeatures/expandFeatures.ts`).
`required` kommt aus `lowerBound ≥ 1` (dazu eine JS-Prüfung „required“), das Label aus dem
Feature-Namen (`liefertermin` → „Liefertermin“). Ein eigenes UI-Modell (XMI) kann einzelne
Features fest binden und den Rest mit `AllFeatures` füllen; fest gebundene Widgets gewinnen.

**B) Imperativ.** `deriveForm(EClass): FormView` (EMFTs `emfts-flow-editor/src/deriveForm.ts`, ca. 50
Zeilen, nicht veröffentlicht). Unser Editor hat eine angepasste Kopie in `editor/src/forms.ts`.

Für die Formulare des Bündels nehmen wir **A**: ein Formular ohne eigenes Layout ist
`generic-default` (nur `attributes`, ggf. `identification`), ein Formular mit Layout ist ein eigenes
`.uimodel.xmi`. Der Spike (§10) zeigt, dass beide Wege für eine Klasse aus einem hochgeladenen
`.ecore` dieselben Widgets geben.

### 2.4 Rendern

- `<UIModelComposer :ui-model :model :overlays :translate>` (`src/composers/UIModelComposer.vue`),
  oder direkt `<FormViewComposer :component :model>` (so im Editor). Keine Ereignisse: die Widgets
  schreiben mit `eSet` direkt ins EObject; `useModelTick` (EContentAdapter) wertet Ausdrücke nach
  jeder Änderung neu aus.
- `WidgetComposer` wählt die Vue-Komponente über `getComponentForFeature(feature, model)` der
  Registry, **nicht über die Widget-Klasse** des UI-Modells (Select vs. Input). Die Widget-Klasse und
  das Widget selbst kommen als `custom.rawWidget`, der Stil als `custom.resolvedStyle` mit.
- Die Standard-Editoren von `vue-registry` (`EStringEditor`, `EIntEditor`, `EBooleanEditor`,
  `EDateEditor`, `EEnumEditor`, `EReferenceEditor`) ignorieren `custom`: Label, `readOnly`,
  Prüfungen des UI-Modells wirken dann nicht, das Label ist `name (EType)`. Für echte Formulare
  registriert man ein **eigenes Feld-Widget**, das `custom.rawWidget` liest. Vorbilder:
  `uimodel-composer/apps/example/src/components/StringFieldWidget.vue`,
  `emfts-tsm-metatype/examples/config-forms/src/components/ConfigField.vue` (Text, Zahl, Checkbox,
  Passwort, Enum; min/max aus Annotationen).
- Prüfung im Browser: `useValidation(validations, eObject, { label, feature })` (ein Widget ruft es
  selbst auf); OCL braucht `registerOclEvaluator(EMFOclValidator)` aus `@emfts/ocl`.

### 2.5 Was fehlt (Stand next.2) und was wir damit tun

| Lücke | Folge für uns | Vorschlag |
|---|---|---|
| Mehrwertige Attribute: kein Listen-Editor (`AllFeatures` gibt ein Input; unser `deriveForm` lässt sie weg) | Klassen mit `upperBound=-1` sind im ersten Schritt nicht ausfüllbar | eigenes Listen-Widget im Bündel; Ticket an EMFTs |
| Containment: kein Unterformular | geschachtelte Werte (`OnOff.state.on`) nicht direkt | Schritt 4: `GroupWidget`/`ForEach` je Containment; Ticket |
| `FormView.validations` (feldübergreifend) und `validationMappers` werden nicht ausgewertet | Bedingungen über mehrere Felder | unsere eigenen Bedingungen (§6), im Server maßgeblich |
| Label-Bindung in `generic-default` ruft `getDetails()?.get('label')`; in `@emfts/core` ist `get` der Index-Zugriff (richtig: `getByKey`) | Labels aus der Annotation `http://uimodel/1.0` greifen nicht | Ticket; bis dahin Label im eigenen Feld-Widget selbst lesen |
| `TabViewComposer` ohne Reiterleiste | Reiter nur gestapelt | erst mit eigenen Layouts relevant |
| Auswahl des UI-Modells über `targetClasses` nicht gebaut (nur `filterExpression`) | – | wir wählen das UI-Modell selbst (aus dem Flow-Modell) |
| JS-Ausdrücke laufen über `new Function` | ein UI-Modell ist Code | UI-Modelle nur aus dem Flow-Modell (Admin), nie vom Client (§8) |
| Enum-Standard-Editor vergleicht Zahlen, unser Modell hält Namen | bekannt, im Editor gelöst (`EnumSelect.vue`) | im Feld-Widget des Bündels genauso |

## 3. Metamodell `forms.ecore`

Neues EPackage im Bündel (Ort wie die anderen: `packages/flow-model/model/forms.ecore`, Einstieg
`@ddsr-flow/model/forms`), nsURI `http://eclipse.org/fennec/flow/forms/1.0`, Präfix `forms`. Abhängig
nur von `flow` (und für das Layout von `uimodel`, siehe unten).

| Klasse | Oberklasse | Inhalt |
|---|---|---|
| `Form` | `flow:BaseElement` | `classifier` (Querverweis auf eine `EClass`, `href="nsURI#//Name"`, wie `ManualEventDefinition.classifier`; Pflicht, nicht abstrakt); `title`; `description`; `submitLabel`; `fields` (Liste von Feature-Namen: Auswahl und Reihenfolge; leer = alle Attribute); `prefill` (`FormalExpression`, Rolle VALUE, optional: Startwert aus dem Token); `constraints` (Liste `FormConstraint`); `layout` (optional, Querverweis auf `uimodel:UIModel` in einer Datei neben dem Flow: `<flow>.forms/<id>.uimodel.xmi`); `audience` (Text, Rolle/Gruppe, die das Formular sehen darf; §8) |
| `FormConstraint` | `flow:BaseElement` | `expression` (`FormalExpression`, Rolle CONDITION, `self` = das ausgefüllte Objekt), `message`, `feature` (optional: an welchem Feld der Fehler steht), `severity` (ERROR, WARNING) |
| `FormEventDefinition` | `flow:EventDefinition` | `form` (enthalten). An einem `StartEvent`: **Formular-Start**. (Später an einem `IntermediateCatchEvent`: „auf Formular warten“, Korrelation wie Signale – erst wenn `FormTask` nicht reicht) |
| `FormTask` | `flow:Task` | `form` (enthalten); `timeout` (ISO-8601-Dauer, leer: keine Frist); `concurrency` (`EACH` – jedes Token ein eigenes offenes Formular; `LATEST` – je Instanz nur das neueste, ein älteres endet mit `replaced`) |

Ausgänge der `FormTask` über `sourcePort` (wie der Zustandsautomat): `submitted` (oder leer),
`timeout`, `cancelled` (jemand bricht im Formular ab, wenn `cancellable`). Ohne Draht an `timeout`
endet das Token mit Grund `timeout`.

`Form` ist enthalten, nicht `RootElement`: ein Formular gehört zu genau einem Element, seine URL ist
die ID des Elements. Wer dasselbe Formular an zwei Stellen braucht, nimmt dasselbe Layout
(`layout`-Datei). (Offene Frage 3.)

```xml
<flowElements xsi:type="flow:StartEvent" id="bestellen" name="Bestellen">
  <eventDefinitions xsi:type="forms:FormEventDefinition" id="bestellen-def">
    <form id="bestellen-form" title="Neue Bestellung" submitLabel="Bestellen">
      <classifier href="urn:test:bestellung#//Bestellung"/>
      <constraints id="c1" message="höchstens 500 Stück" feature="menge">
        <expression body="self.menge &lt;= 500"/>
      </constraints>
    </form>
  </eventDefinitions>
</flowElements>
<flowElements xsi:type="forms:FormTask" id="freigabe" name="Freigabe" timeout="PT10M">
  <form id="freigabe-form" title="Licht freigeben?">
    <classifier href="https://iwoms.org/emf/matter/…#//OnOff"/>
    <prefill body="self"/>
  </form>
</flowElements>
<sequenceFlow id="f1" sourceRef="freigabe" targetRef="schalten" sourcePort="submitted"/>
<sequenceFlow id="f2" sourceRef="freigabe" targetRef="log" sourcePort="timeout"/>
```

## 4. Verhalten in der Engine

Handler (Dienst `flow.engine.ElementHandler`): `forms:FormEventDefinition` (`EventDefinitionHandler`,
`starts: true`) und `forms:FormTask`.

**Formular-Start**

- Beim Deploy meldet die Runtime das Formular beim Dienst `flow.forms.registry` an (Schlüssel
  `deployment/element`), beim Zurückziehen ab.
- Absenden: Prüfung (§6) → Wert als EMF-JSON mit `"eClass": "nsURI#//Name"` → `ctx.outside(wert)`
  → `fire` an die Drähte des Starts. Ereignis `form-submitted` (`element`, `token`, `value`, `user`).
  Antwort an den Browser: `{ token }`.
- Ohne Herkunft (wie der manuelle Start): an einem Box-Eingang gilt der Wert für **alle** gewählten
  Instanzen. Optional `instance` im Formular (Auswahl der Instanz, Korrelation wie beim Signal-Start)
  – Schritt 2.

**Formular-Schritt (`FormTask`)**

- Token kommt an → **offenes Formular** `{ id, deployment, element, token, instanceId, created,
  expires, prefill }`. `id` ist zufällig (128 Bit, `crypto.randomUUID()`), nicht aus dem Token
  ableitbar. Startwert: `prefill` mit dem Token ausgewertet (VALUE), sonst Vorgaben der Klasse
  (`defaultValueLiteral`). Ereignis `form-opened`.
- Das Token wartet (es bleibt am Element; Live-Ansicht wie bei der Frist einer Box). Sein
  `signal` bricht ab, wenn die Instanz geht oder beim Zurückziehen: das Formular schließt
  (`form-closed`, Grund `cancelled`), die Seite zeigt „nicht mehr offen“ (HTTP 410).
- Absenden → Prüfung → `fire(outgoing('submitted'), token, wert)`: **das Token läuft mit dem
  ausgefüllten Wert weiter** (gleiche ID, gleiche Herkunft; also ruft es an einer Box dieselbe
  Instanz). Der alte Wert steht in `msg.previous`. Ereignis `form-submitted`.
- Frist: Timer über die Uhr der Engine (`ctx.clock()`, virtuelle Zeit in Tests). Läuft sie ab:
  Token mit **unverändertem** Wert an `timeout`, Ereignis `form-expired`.
- Zweimal absenden: nur das erste gilt (das Formular ist danach geschlossen, 410).
- `concurrency`: `EACH` (Vorgabe) – jedes Token ein eigenes Formular; `LATEST` – je Instanz eines, ein
  neues Token schließt das alte (`form-closed`, Grund `replaced`, Token endet mit `dropped`).
- Neustart des Servers: Token leben nur im Speicher; offene Formulare gehen verloren (Ereignis beim
  Deploy nicht möglich, Seite 410). Persistenz wie beim Zustandsautomaten wäre ein späterer Schritt
  und bräuchte „Token aus gespeichertem Formular neu erzeugen“ (offene Frage 5).

**Typen (strenge Drähte):** `outputType` = Klassenschlüssel von `classifier` (beide Elemente);
`inputProblem` der `FormTask`: ein Wert, der nicht die Klasse (oder Unterklasse) ist, darf nur hinein,
wenn `prefill` gesetzt ist (dann bestimmt `prefill` den Startwert, der Eingang ist `any`).

**Spurmodell** (`engine.ecore`, wie `StateChanged`): `FormOpened`, `FormSubmitted`, `FormExpired`,
`FormClosed` (`name` = Titel, `value`, `reason`). Live-Ansicht: `LiveState.forms` (je Element die
offenen Formulare, je Instanz).

## 5. Server, Formularseite, Editor

### 5.1 Server

Das Bündel bringt Handler und Registry; die HTTP-Seite gehört dem Server (wie `flow.states.store`
umgekehrt): der Server holt den Dienst `flow.forms.registry` und hängt die Routen ein, solange das
Bündel geladen ist. Ein Bündel bekommt so keinen direkten Zugriff auf Express.

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/forms` | offene Formulare und Formular-Starts, die der Benutzer sehen darf (`deployment`, `element`, `title`, `classKey`, `instanceId`, `expires`, `url`) |
| GET | `/api/forms/start/:deployment/:element` | Beschreibung eines Formular-Starts: `classKey`, `packages` (nsURIs, die die Seite laden muss), `layout` (UI-Modell als XMI oder `null` = generisch), `fields`, `title`, `submitLabel`, `constraints` (Text, für die Anzeige) |
| POST | `/api/forms/start/:deployment/:element` | Absenden (EMF-JSON). 200 `{ token }`, 422 `{ errors: [{ feature?, message, severity }] }`, 404, 409 nicht deployt |
| GET | `/api/forms/task/:id` | Beschreibung eines offenen Formulars, mit `value` (Startwert) |
| POST | `/api/forms/task/:id` | Absenden; 410, wenn nicht mehr offen; `{ cancel: true }` bricht ab |
| GET | `/api/forms/models?nsUri=` | Ecore der Klassen eines Formulars (nur Pakete, die ein deploytes Formular nennt; nicht die allgemeine `/api/models/content`, die nur `127.0.0.1` bedient) |
| GET | `/forms/`, `/forms/start/:deployment/:element`, `/forms/task/:id` | die Formularseite (HTML/JS) |

Die Ecore-Dateien kommen aus denselben Quellen wie bei der Engine (lokale Modellpfade, Broker,
hochgeladene Modelle). Liegen Werte nur im Speicher, gilt: was die Engine prüfen kann, kann die Seite
laden.

### 5.2 Formularseite (Browser)

Eigener kleiner Einstieg im Build des Editors (`packages/editor/forms.html` → eigener Chunk, oder ein
eigenes Paket `packages/forms-app`; Vorschlag: zweiter Einstieg im Editor-Vite, damit Vue, `@emfts/*`
und das Feld-Widget geteilt sind). Ablauf:

1. Beschreibung laden (`GET /api/forms/…`), Ecore laden, `parseEcore` + `registerPackages`.
2. UI-Modell: `layout` laden, sonst `generic-default.uimodel.xmi` (Kopie im Bündel, weil das
   npm-Paket die Datei nicht exportiert); `fields` werden zum `with` des `AllFeatures`-Blocks.
3. EObject der Klasse erzeugen, Startwert (`value`) hineinlesen.
4. `<UIModelComposer :ui-model :model>` mit **unserem Feld-Widget** `FormField.vue` (Label,
   Pflicht-Stern, Fehlertext unter dem Feld, `readOnly`, Enum über Namen; nach dem Vorbild
   `ConfigField.vue`), registriert mit `registerForDataType` für die Typen und `registerForEnum`.
5. Absenden: `toEmfJson(eObject)` → POST; Fehler des Servers je Feature am Feld zeigen, die übrigen
   oben.

Die Teile 1–4 sind gleich für die Vorschau im Editor (§5.3); sie liegen im Bündel unter
`src/ui/` (Export `./ui`, ohne Engine-Code) und werden von Seite und Editor-Teil genutzt. `deriveForm`
aus `editor/src/forms.ts` bleibt für den Inspektor; das Formular des Bündels braucht es nicht.

### 5.3 Editor-Teil

- **Palette:** „Form start“ (Gruppe der Ereignisse, `StartEvent` + `FormEventDefinition`), „Form“
  (`FormTask`, Gruppe „Flow“).
- **Inspektor-Panel `form`:** Klasse wählen (dieselbe Typauswahl wie beim Trigger:
  `typed-value.ts` `typeChoiceOf`/`fromTypeChoice`, Klassen aller Modellquellen); Felder (Liste der
  Attribute mit Haken und Reihenfolge, aus `attributesOf`); Titel, Knopftext; Frist (`FormTask`);
  `prefill` und Bedingungen als `CodeField` (Rolle `value` bzw. `condition`, `input` = die Klasse:
  Vervollständigung `self.` mit den Features); Layout: „generisch“ oder „eigenes UI-Modell“
  (Datei; bearbeiten zuerst mit `uimodel-composer/apps/editor`, später eingebettet).
- **Vorschau:** das Formular im Panel, live mit dem Composer auf einem leeren Objekt (ohne Absenden);
  Prüfung der Bedingungen im Browser zeigt, was der Server später sagt. Bei einem deployten Modell
  „Formular öffnen ↗“ (URL der Seite).
- **Form auf der Fläche:** Start mit Formular-Symbol; `FormTask` mit Ausgängen `submitted`,
  `timeout` (und `cancelled`). Live: Chips der offenen Formulare je Instanz (wie beim Automaten),
  Klick öffnet das Formular.
- **Drähte:** Ausgang = Typ der Klasse; Regel: Draht nur aus einem der Ausgänge.

## 6. Prüfung

Drei Stufen, **maßgeblich ist der Server**:

1. **Beim Deploy** (`validate` des Handlers, läuft auch im Editor): Klasse auflösbar und nicht
   abstrakt; `fields` sind Features der Klasse; Bedingungen und `prefill`: Sprache registriert,
   Rolle erlaubt, Syntax (`ValidationContext.expression`); `timeout` gültige Dauer > 0; ein `layout`
   bindet nur Features der Klasse (wie `featureBelongsToTargetClasses` in `uimodel/uimodel.ocl`).
2. **Im Browser** (nur Komfort): Pflicht aus `lowerBound` (über `required` des Widgets), Typen über
   die Widgets, `ValidationExpression` des UI-Modells (`useValidation`), unsere Bedingungen in OCL
   (`registerOclEvaluator`).
3. **Im Server** (bei jedem Absenden):
   - Struktur: `checkObject` aus `engine-codecs` (Klasse, unbekannte Felder, Typen, Pflicht,
     Containment) – dieselbe Prüfung wie beim Cast. Ergänzen: `upperBound` von Listen, Fehler je
     Feature (heute ein Text; für das Formular eine Liste `{ feature, message }`).
   - Bedingungen: `FormConstraint` über die registrierte Sprache (OCL über `engine-lang-ocl`,
     `self` = das Objekt). Fehler einer Bedingung mit `severity` ERROR lehnt ab (422).
   - Invarianten im Ecore selbst (OCL-Annotationen der Klasse) nur, wenn `@ddsr-flow/ocl` sie lesen
     kann – zu prüfen (offene Frage 6).

JSON Schema (`@emfts/codec.jsonschema` + Ajv) brauchen wir dafür nicht: `checkObject` kennt die
EMF-JSON-Form schon. Für fremde Clients (Formular per API füllen, OpenAPI) kann das Schema später
aus derselben Klasse kommen.

## 7. Wert im Token

- Der Wert ist EMF-JSON (`toEmfJson`), mit `"eClass": "nsURI#//Name"`, wie jedes EObject auf einem
  Draht (`engine-spi.md` §3.7). Nur gesetzte Features (`eIsSet`); Querverweise als `{"$ref": …}`
  sind im ersten Schritt nicht erlaubt (kein Referenz-Widget im Formular).
- Wer ausgefüllt hat, geht nicht in den Wert (die Klasse gehört dem Fachmodell), sondern in das
  Ereignis `form-submitted` (`user`) und, falls gebraucht, in `msg.user` (offene Frage 7).

## 8. Sicherheit

Formulare sind Eingaben von Menschen in laufende Flows, die Geräte schalten. Darum:

- **Anmeldung ist Voraussetzung für Netzbetrieb.** Heute hat der Server keine; Formulare bleiben bis
  dahin auf `127.0.0.1` beschränkt (wie `/api/models`). Dieselbe Anmeldung wie der Admin-Schutz aus
  `bundle-store.md` §6, mit Rollen: Admin (Editor, Bündel) und Benutzer (nur `/forms`). `audience`
  des Formulars wählt die Rolle bzw. Gruppe.
- Die zufällige `id` eines offenen Formulars ist kein Ersatz für die Anmeldung (Links werden
  geteilt), nur Schutz gegen Raten.
- **CSRF:** POST nur mit `Content-Type: application/json`, keine CORS-Freigabe, Prüfung von
  `Origin`. Größe des Körpers begrenzen (z. B. 64 kB), Anzahl Absendungen je Minute begrenzen.
- **Kein Code vom Client:** UI-Modell und Bedingungen kommen nur aus dem Flow-Modell (Admin), nie
  aus der Anfrage. Ein UI-Modell enthält JS (`new Function` im Composer): es hat dieselbe
  Vertrauensstufe wie ein Flow-Modell. Texte des Modells (Titel, Labels, Meldungen) als Text
  rendern, nie als HTML.
- **Nur nötige Modelle ausliefern:** `/api/forms/models` liefert nur Pakete, die ein deploytes
  Formular nennt.
- **Bündel-Rechte** (`bundle-store.md` §5.1): neues Recht `http:forms` (darf über den Server
  Formulare anbieten, also Eingaben aus dem Netz annehmen). Ein Bündel aus einem fremden Repository
  bekommt es nur mit ausdrücklicher Zustimmung.
- Spur: jedes Absenden ist ein Ereignis mit Benutzer (Nachvollziehbarkeit).

## 9. Schritte

1. **Durchstich Formular-Start** (gebaut 2026-11-26, mit Ausgabe; §12) (zeigt den Wert von Ende zu Ende): `forms.ecore` mit `Form`,
   `FormEventDefinition`; Handler (`starts`); Dienst `flow.forms.registry`; Server-Routen
   `GET/POST /api/forms/start/…`, `/api/forms/models`; Seite `/forms/start/…` mit `UIModelComposer`,
   `generic-default` und `FormField.vue`; Prüfung mit `checkObject`; Palette und Panel (nur Klasse,
   Titel). Nur `127.0.0.1`. Prüfstein: Formular für eine Klasse aus einem hochgeladenen `.ecore` →
   Absenden → Token → Log zeigt das Objekt; Test in virtueller Zeit (Engine) und Server-Test (POST).
2. **`FormTask`**: wartendes Token, Frist, Ausgänge, `prefill`, Liste `/forms`, Live-Chips,
   Spurereignisse.
3. **Bedingungen** (OCL) im Server und im Browser, Fehler je Feld; `upperBound`.
4. **Vorschau im Editor** und **eigenes Layout** (`.uimodel.xmi` je Formular); Listen und
   Containment (eigene Widgets, Tickets an EMFTs).
5. **Anmeldung** (mit dem Admin-Schutz des Bündel-Shops), `audience`, Freigabe im LAN.
6. Später: offene Formulare über einen Neustart, Formular per API (JSON Schema), Benachrichtigung
   (Signal/Mail) bei neuem offenen Formular.

Tickets an EMFTs (Vorschlag): Label über `getByKey` in `generic-default`; Listen-Editor für
mehrwertige Attribute; Unterformular für Containment; Auswahl der Vue-Komponente auch nach
Widget-Klasse; Auswertung von `FormView.validations`; `generic-default.uimodel.xmi` als Export des
Pakets; Reiterleiste in `TabViewComposer`.

## 10. Spike

`packages/editor/test/forms-spike.test.ts` (4 Tests, grün; keine neue Abhängigkeit). Eine Klasse
`Bestellung` aus einem `.ecore`-Text (wie ein Upload; String Pflicht, Int, Boolean, Enum, Date, Liste):

- `deriveForm` (unser Weg B) gibt je einwertigem Attribut das passende Widget mit `required` aus
  `lowerBound`; die Liste fehlt.
- **`generic-default.uimodel.xmi` aus dem npm-Paket + `expandFeatures`** (Weg A, der für das
  Bündel vorgeschlagene) gibt dieselben Widgets, die Liste als einfaches Input (Lücke §2.5), Labels
  aus dem Namen („Liefertermin“).
- Ein über die Features gefülltes EObject (`eSet`, wie es der Renderer tut) ergibt EMF-JSON, das
  `checkObject` annimmt; ohne Pflichtfeld, mit falschem Typ oder unbekanntem Feld lehnt
  `checkObject` mit einer verständlichen Meldung ab.

Nicht bewiesen: das Rendern im DOM (der Test läuft ohne DOM). Dass `FormViewComposer` ein
abgeleitetes Formular an ein EObject bindet, zeigt aber der Inspektor des Editors jeden Tag
(`ObjectEditor.vue`).

## 11. Offene Fragen an Markus

1. Reicht `generic-default` + Auswahl der Felder für den Anfang, oder sollen eigene Layouts
   (`.uimodel.xmi`) gleich in Schritt 1?
2. Formularseite als zweiter Einstieg im Editor-Build, oder als eigene App (z. B. auch im Daanse
   Board nutzbar)?
3. `Form` enthalten (eine URL je Element) oder als `RootElement` mit Verweis (ein Formular an
   mehreren Stellen)?
4. `FormTask`-Ausgänge über `sourcePort` (wie Zustandsautomat) oder BPMN-Randereignisse (Timer am
   Task)?
5. Offene Formulare über einen Neustart retten (Persistenz + Token neu erzeugen) – nötig?
6. OCL-Invarianten, die im `.ecore` selbst stehen, beim Absenden prüfen?
7. Anmeldung: welches Verfahren (Token, Basic Auth, OIDC)? Sollen Formulare im LAN ohne Anmeldung
   gehen dürfen (z. B. nur Lesen/Bestätigen)?
8. Sollen wir die EMFTs-Tickets (§9) selbst als PR an `emf.ts.ui` schreiben, oder meldest du sie?

## 12. Gebaut: Schritt 1 und Ausgabe (2026-11-26)

Markus: der Eingabe-Knoten ist sehr nützlich; dazu braucht es **Ausgabe-Knoten**, damit ein Flow nach einer
Eingabe ein Ergebnis zeigt oder Übersichten/Seiten bietet. Gebaut sind darum drei Elemente:

| Palette (Gruppe „Formulare“) | Element | Wirkung |
|---|---|---|
| Start (Formular) | `StartEvent` + `forms:FormEventDefinition` (mit `forms:Form`) | jedes gültige Absenden startet ein Token von außen mit dem Objekt |
| Formular-Ergebnis | `EndEvent` (oder `IntermediateThrowEvent`) + `forms:FormResultEventDefinition` | schickt den Wert des Tokens an die Person zurück, die das Formular abgeschickt hat |
| Seite | `forms:PageTask` | hält die Werte, die durchlaufen, und zeigt sie unter `/pages/…`, live; das Token läuft unverändert weiter |

### 12.1 Modell (`packages/flow-model/model/forms.ecore`, Einstieg `@ddsr-flow/model/forms`)

| Klasse | Inhalt |
|---|---|
| `Form` (`flow:BaseElement`) | `classifier` (EClass als `href="nsURI#//Name"`, typisiert `EObject` wie beim Trigger), `title`, `description`, `submitLabel`, `fields` (Auswahl und Reihenfolge; leer = alle einwertigen Attribute), `prefill` (`FormalExpression`, VALUE, optional) |
| `FormEventDefinition` | `form` (enthalten), `resultTimeout` (ISO-8601, Vorgabe `PT10S`, höchstens `PT60S`) |
| `FormResultEventDefinition` | `title`, `fields` (Felder eines Objekt-Werts; leer = alle) |
| `PageTask` (`flow:Task`) | `title`, `classifier` (optional: gibt die Spalten), `fields`, `keep` (`LAST`, `LAST_PER_INSTANCE`, `LAST_N`), `size` (Vorgabe 20, 1–1000) |

`FormConstraint`, `FormTask`, `layout`, `audience` sind noch nicht im Modell; das Paket bleibt dafür offen.

### 12.2 Engine (`packages/engine-forms`)

- **Formular-Start** (`starts: true`): beim Start des Deploys meldet die Runtime je Formular eine Registrierung
  beim **Hub** (Dienst `flow.forms.registry`, Klasse `FormsHub`). Absenden: der Hub prüft (§12.4), dann
  `ctx.outside(wert)` mit Token-ID `<deployment>/<element>#form<n>`, Ereignis `triggered` (`message: "form"`), `fire`
  an die Drähte des Starts. Der Wert ist EMF-JSON mit `"eClass": "nsURI#//Name"`.
- **Formular-Ergebnis** (`throws: true`): hat der Flow ein Ergebnis-Element, bekommt das gestartete Token
  `msg.formReply` (zufälliger Griff, `crypto.randomUUID()`). Das Feld reist mit jeder Kopie des Tokens (auch durch Boxen).
  Kommt ein Token mit Griff am Ergebnis an, gibt der Hub dem wartenden Absender den Wert (das erste Ergebnis gewinnt).
  Tokens ohne Griff (oder mit abgelaufenem) laufen ohne Wirkung durch.
- **Seite**: jedes Token legt seinen Wert (EObject als EMF-JSON) mit Zeit (Uhr der Engine) und `msg.instanceId`
  in den Speicher der Seite und läuft weiter (ohne Ausgang endet es). Typ des Ausgangs = Typ des Eingangs.
- `usesEngine`: die drei Klassen stehen in `ENGINE_ONLY` (ein Flow nur mit Formular und Seite läuft in der Engine); der
  Editor nutzt jetzt dieselbe Liste.

### 12.3 Ausgabe: Design

**Antwort an den Absender.** Die Formularseite schickt das Formular ab (POST) und **wartet in derselben Anfrage**:

| Fall | Antwort (200) | Seite zeigt |
|---|---|---|
| Ergebnis-Element erreicht | `{ status: "result", token, value, title?, fields?, element }` | Titel des Ergebnisses; Wert: Objekt → schreibgeschütztes Formular (derselbe Renderer, alle Widgets `readOnly`), Liste → Tabelle, sonst Text |
| das gestartete Token scheitert | `{ status: "error", token, message }` | „Fehler im Ablauf“ mit der Meldung |
| nichts in der Wartezeit (`resultTimeout`) | `{ status: "received", token, waited: true }` | „Empfangen“ (der Ablauf läuft noch) |
| Flow ohne Ergebnis-Element | `{ status: "received", token, waited: false }`, sofort | „Empfangen“ |

Korrelation: Griff im Token (`msg.formReply`), nicht die Token-ID (Kopien bekommen neue IDs). Fehler: der Server gibt
dem Hub jedes Engine-Ereignis; `token-ended` mit Grund `error` für die **gestartete Token-ID** beendet das Warten.
Ein Fehler in einer Kopie mit neuer ID (nach einer Verzweigung) wird nicht erkannt: dann kommt nach der Wartezeit
„Empfangen“ (Entscheidung: einfach; die Spur zeigt den Fehler). Undeploy beendet alle Wartenden mit Fehler.

**Seite / Übersicht.** `/pages/<deployment>/<element>`; Liste `/pages/`. Anzeige: `keep = LAST` → ein Wert als
schreibgeschütztes Formular (bzw. Text/Tabelle), sonst Tabelle (neueste zuerst) mit Spalten Zeit, Instanz (wenn eine
da ist) und den Feldern: gewählte `fields`, sonst Features der Klasse (die ein Wert hat), sonst die Schlüssel der Werte.
Live über SSE (`/api/pages/…/events`, Muster wie `/api/engine/events`): bei jeder Änderung die ganze Seite (höchstens
1000 Werte); `event: gone`, wenn die Seite geht (Undeploy, neues Deploy) – die Seite fragt nach 3 s neu.

**Speicher**: Werte nur im Speicher des Servers. Ein neues Deploy oder ein Neustart leert die Seite. Persistenz kommt
mit `engine-persistence` (`persistence-and-rest.md`).

### 12.4 Prüfung

- **Deploy** (Handler `validate`, auch im Editor): Klasse gesetzt, auflösbar, nicht abstrakt; jedes Feld ein
  einwertiges, setzbares Attribut der Klasse (einmal); ein Pflicht-Feature (`lowerBound ≥ 1`, ohne Vorgabe), das
  nicht im Formular steht, braucht `prefill`; `resultTimeout` gültig; `prefill`: Sprache und Rolle. Seite: `keep`, `size`,
  Felder der Klasse. Ergebnis ohne Formular-Start im Flow: Warnung. Ist das Paket nicht geladen: Warnung, keine
  Feldprüfung. Der Server lädt vor der Prüfung die lokalen Payload-Modelle der genannten Klassen (`DDSR_FLOW_MODELS`),
  damit die Felder beim Speichern und Deploy geprüft werden.
- **Server, bei jedem Absenden** (maßgeblich): nur die Felder des Formulars kommen vom Client (andere Schlüssel:
  Fehler „is not a field of this form“), die übrigen aus `prefill` (im Server ausgewertet); dann `objectProblems` (neu in
  `engine-codecs`, Grundlage von `checkObject`): Klasse, unbekannte Features, Typen, Pflicht, Containment und neu
  **`upperBound` von Listen** – ein Fehler je Feature. 422 `{ status: "invalid", errors: [{ feature?, message }] }`;
  die Seite zeigt den Fehler am Feld, die übrigen oben.
- Bedingungen (`FormConstraint`, OCL) und OCL-Invarianten: Schritt 3.

### 12.5 Server und Sicherheit

Routen (`packages/server/src/forms.ts`; das Bündel hat kein Express, der Server hängt die Routen über den Hub ein):

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/forms` | Formular-Starts der laufenden Flows (mit `url`) |
| GET | `/api/forms/start/:deployment/:element` | das Formular: `title`, `description`, `submitLabel`, `classKey`, `fields`, `packages`, `resultTimeoutMs`, `replies`, `value` (Startwert aus `prefill`) |
| POST | `/api/forms/start/:deployment/:element` | Absenden (§12.3, §12.4); 404: kein laufendes Formular |
| GET | `/api/forms/models?nsUri=` | Ecore eines Pakets, **nur** wenn ein laufendes Formular oder eine Seite es nennt, und nur aus den lokalen Payload-Modellen |
| GET | `/api/pages`, `/api/pages/:deployment/:element`, `…/events` | Liste, Seite, Live (SSE) |
| GET | `/forms/`, `/forms/start/…`, `/pages/`, `/pages/…` | die Formularseite (`forms.html` aus dem Editor-Build) |

- **Nur von diesem Rechner** (Loopback `127.0.0.1`, `::1`) – auch wenn der Server auf `0.0.0.0` lauscht –, außer
  mit **`DDSR_FLOW_FORMS_LAN=1`**. Auf dem Pi bleibt das aus, bis es eine Anmeldung gibt (§8, Schritt 5).
- **CSRF**: POST nur mit `Content-Type: application/json` (sonst 415); sendet der Browser `Origin`, muss es
  `http(s)://<Host>` dieses Servers sein (sonst 403); `Sec-Fetch-Site: cross-site` ohne `Origin`: 403. Keine CORS-Freigabe.
- Körper höchstens **64 kB** (eigener JSON-Parser vor dem allgemeinen; sonst 413). `cache-control: no-store`, `nosniff`.
- Klasse, Felder und Startwert kommen nur aus dem Flow-Modell; Texte des Modells werden als Text gerendert (Vue), nie als HTML.

### 12.6 Formularseite (Browser)

Zweiter Einstieg im Editor-Build (`packages/editor/forms.html`, Code `packages/editor/src/forms-page/`): Vue,
`@emfts/uimodel-composer` und `@emfts/vue-registry` sind geteilt. Ablauf: Formular laden → Ecore über
`/api/forms/models` laden (`parseEcore`, `registerPackages`) → `FormView` der gewählten Felder (`formFor`; Widgets mit
Label, `required`, `readOnly`) → `<FormViewComposer>` auf einem EObject der Klasse → Absenden der gesetzten Felder als
JSON. **Eigenes Feld-Widget** `FormField.vue`, registriert für alle Attribute (`Priority.OVERRIDE`): liest
`custom.rawWidget` (Label, Pflicht-Stern, `readOnly`), Enum über den Namen des Literals, Zahlen als Zahlen (ein Text, der
keine Zahl ist, geht als Text: der Server sagt, was falsch ist), Datum als `YYYY-MM-DD`, Fehler des Servers am Feld.
Hell und dunkel (`prefers-color-scheme`), schmal nutzbar.

### 12.7 Editor-Teil

Palette „Formulare“ (Symbole `dynamic_form`, `assignment_turned_in`, `web`). Panels: **Start (Formular)** – Klasse
(Auswahl wie Trigger/New), Titel, Text, Knopftext, Felder (Haken, ↑ für die Reihenfolge, Typ, Pflicht-Stern), Wartezeit;
**Formular-Ergebnis** – Titel, Felder (Text, durch Komma getrennt); **Seite** – Titel, keep, N, Klasse (optional),
Felder. Läuft der Flow, zeigt das Panel den Link „Formular öffnen ↗“ bzw. „Seite öffnen ↗“ (neue Panel-Eigenschaft
`deployment`: der Name des Deploys). Auf der Fläche: `▤ form Bestellung`, `▤ form result`, Untertitel `Page · last 20`.
Der Editor lädt beim Öffnen eines Flows die Payload-Modelle, die der Flow selbst nennt, vom Server (auch ohne Broker);
dann sind die Felder auswählbar und geprüft.

### 12.8 Entscheidungen dieses Schritts (einfachste Wahl)

1. **Hub vom Server**: der Server erzeugt den `FormsHub` (Klasse aus dem Bündel) und gibt ihn als Dienst
   `flow.forms.registry`, wie `flow.states.store`. Grund: die Engine-Registry nimmt nur die SPI-Dienste an; so bleibt
   das Bündel ohne Express. Ohne Hub startet ein Flow mit Formular-Start nicht (Deploy-Fehler).
2. **Formular ohne `generic-default.uimodel.xmi`**: die Seite baut die `FormView` selbst (wie `deriveForm`, Weg B), denn
   Auswahl und Reihenfolge der Felder sind so direkt; die Vorlage ist im npm-Paket nicht exportiert. Eigene Layouts
   (`.uimodel.xmi`) erst in Schritt 4.
3. **Formularseite im Editor-Paket** (`src/forms-page/`), nicht `engine-forms/src/ui`: sie nutzt `models.ts` des Editors.
   Reine Anzeige-Helfer liegen im Bündel (`@ddsr-flow/engine-forms/view`).
4. **Warten in der POST-Anfrage** statt eigener Ergebnis-URL (kein zweiter Weg, kein Zustand im Browser).
5. **Fehler nur für die gestartete Token-ID** (§12.3).
6. **Kein eigenes Spur-Ereignis**: das Absenden ist ein `triggered` (wie der manuelle Start, `message: "form"`);
   `form-submitted` usw. kommen mit `FormTask` (Schritt 2).
7. Der Ausgang des Formular-Starts hat (noch) den Typ `any` (strenge Drähte: wie beim Signal-Start).
8. **Nur einwertige Attribute** im Formular (Listen, Containment: Schritt 4); ein Listen-Feld in `fields` ist ein Fehler.
9. Ecore für die Seite nur aus den **lokalen Payload-Modellen** des Servers; Klassen nur aus dem Katalog/Broker oder
   einem Upload im Editor gehen (noch) nicht – der Server muss die Klasse kennen.
10. Ist eine Klasse beim Deploy unbekannt, liest der Server die lokalen Payload-Modelle neu (eine neue oder geänderte
    Datei braucht keinen Neustart).

### 12.9 Offen

- EMFTs: eine Referenz `href="urn:…#//Name"` (nsURI mit Schema `urn:`) auf ein nicht registriertes Paket wird beim
  Laden im Editor (`FlowDocument.parse`) **falsch aufgelöst** (gespeichert als `classifier="p"`, das lokale
  Wurzelelement). Mit `http://…`-nsURIs passiert das nicht; das Beispiel nutzt darum `http://example.org/…`. Ticket an
  EMFTs (URI-Auflösung) offen.
- Persistenz der Seiten (mit `engine-persistence`), Anmeldung und `audience` (Schritt 5), `FormTask` (Schritt 2),
  Bedingungen (Schritt 3), strenger Typ am Ausgang des Formular-Starts.

### 12.10 Beispiel und Prüfung

Beispiel: `docs/examples/formular-bestellung.xmi` (+ `.flowdi`), Klasse in `docs/examples/models/bestellung.ecore`
(Verzeichnis in `DDSR_FLOW_MODELS`). Formular-Start „Bestellen“ → Seite „Letzte Bestellungen“ (`LAST_N`, 20) → Skript
„Bestätigen“ (eilig → Prio HOCH) → Formular-Ergebnis „Danke“. Formular: `/forms/start/formular-bestellung/bestellen`,
Seite: `/pages/formular-bestellung/liste`.

Tests: `packages/engine-forms/test/forms.test.ts` (Hub, Prüfung je Feld, Prefill, Ergebnis, Fehler, Wartezeit, keep,
Validierung), `packages/server/test/forms.test.ts` (Routen, 422, 415/403/413, Modelle, SSE, Feldprüfung beim Deploy),
`packages/editor/test/forms-bundle.test.ts` (Palette, Panels, Validierung, Speichern/Laden, Modellseite der
Formularseite). Im Browser (headless Chrome) geprüft: Liste, Formular, Fehler am Feld, Ergebnis, Seite live, Panels.
