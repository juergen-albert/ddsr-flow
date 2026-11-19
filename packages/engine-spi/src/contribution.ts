// What a bundle contributes to the editor (docs/engine-spi.md §6). Plain data and functions, no UI
// code: the palette entries of its classes, the inspector panel of each class (an id; the editor
// part of the bundle, export "./editor", brings the component), and the part of the bundle the
// editor validates with (no transport, runs in the browser). TS only (the Java engine has no editor).
import type { EngineBundle } from './spi.js';

/** An EPackage of the bundle. */
export interface PackageContribution {
  nsURI: string;
  /** The prefix in XMI (xsi:type="ops:FilterTask"). */
  prefix: string;
  /** The classes of the package that the bundle runs (simple names). */
  classes: string[];
}

/** One entry of the palette: the element it creates, as plain data. */
export interface PaletteContribution {
  /** Unique key of the entry (the editor's palette uses the same keys). */
  key: string;
  /** Group of the palette (German): Ereignisse, Ablauf, Instanzen, Anbieter. */
  group: string;
  /** Place in the palette (the core entries are 10, 20, …; groups show in the order of their first entry). */
  order?: number;
  /** Label and hint (English). */
  label: string;
  hint?: string;
  /** The class of the new element: nsURI#Name. */
  classKey: string;
  /** Prefix of the id and the name of the new element. */
  id: string;
  name?: string;
  /** Attribute values of the new element, by feature name (enum literals as names). */
  attributes?: Record<string, string | number | boolean>;
  /** An expression of the new element: feature name, language URI and body. */
  expression?: { feature: string; language?: string; body: string };
  /** Event definitions of the new element: their class (nsURI#Name) and attributes. */
  definitions?: Array<{ classKey: string; attributes?: Record<string, string | number | boolean> }>;
}

/** Which inspector panel shows the elements of a class (and its subclasses). */
export interface InspectorContribution {
  /** The class: nsURI#Name (an element, or the event definition an element has). */
  classKey: string;
  /** Id of the panel: the editor part of a bundle (or the core editor) brings its component. */
  panel: string;
}

/** An expression language in the editor. */
export interface LanguageContribution {
  uri: string;
  label: string;
  /**
   * Selectors only: the selector text that selects what `body` selects and also the instance `id`
   * (the editor adds a live instance of a box to its selector with it). Empty body: only `id`.
   * A language without it cannot take an instance.
   */
  selectInstance?(body: string, id: string): string;
}

/** The editor part of a bundle. */
export interface EditorContribution {
  /** Id of the bundle (its package name). */
  bundle: string;
  /** Its EPackages (empty: no own classes, e.g. a language or the behaviour of BPMN classes). */
  packages: PackageContribution[];
  palette: PaletteContribution[];
  inspector: InspectorContribution[];
  /** The expression languages it brings (URI, label), for the language choice of the editor. */
  languages?: LanguageContribution[];
  /** The services the editor validates with: registered into the registry of the editor. */
  validation?: EngineBundle;
}
