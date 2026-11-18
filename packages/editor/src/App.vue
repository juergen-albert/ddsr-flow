<script setup lang="ts">
// The ddsr-flow editor: open/new/save/deploy through the server, canvas per process, palette,
// inspector, problems (live from the model, plus the server's catalog check after saving).
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch, type Component } from 'vue';
import type { EObject } from '@emfts/core';
import type { FlowElementsContainer, FlowNode, Process, SequenceFlow } from '@ddsr-flow/model/core';
import type { Problem } from '@ddsr-flow/m2t';
import type { CatalogModel } from '@ddsr-flow/catalog';
import { Api, type CatalogView, type NodeType, type StoredFlow } from './api';
import { FlowDocument, isA, kind } from './document';
import { connect, place, remove, type Ports } from './ops';
import { brokerOf, canDropClass, CLASS_KEY, dropClass, paletteItems } from './palette';
import { classNameOf, instanceTitle, isBox, isInstance, isSource, portKey, shortClass, wiredPorts } from './instance';
import { choosePort, chosen, type PortSide } from './boxes';
import { labelOfRef } from './catalog-refs';
import { closeAll, watchInstances } from './live';
import { labelOf } from './forms';
import { contractKey, contractNamed, signature } from './contracts';
import { refName, resolveRef } from '@ddsr-flow/catalog';
import FlowCanvas from './components/FlowCanvas.vue';
import ContractView from './components/ContractView.vue';
import PalettePanel from './components/PalettePanel.vue';
import ModelsPanel from './components/ModelsPanel.vue';
import ObjectEditor from './components/ObjectEditor.vue';
import LogPanel from './components/LogPanel.vue';
import { classChoices } from './trigger';
import { insertCodec, neededCodec } from './codec';
import { inputType } from './types';
import { EngineLog } from './engine-log';
import { oracleFromCatalog } from '@ddsr-flow/engine/validate';
import { RED_DEFS, type RedNodeDef } from './red';
import { LiveView, type LiveSelection } from './live-view';
import LivePanel from './components/LivePanel.vue';
import { mergeTypes } from './state-form';
import { loadPayloadModels, payloadMisses } from './models';
import { editorBundles, panelsFor, type PanelDef } from './editor-bundles';
import { loadEditorBundles, WORKSPACE_BUNDLES } from './bundle-loader';
import { OBJECT_EDITOR } from './sdk';

const api = new Api();
const flows = ref<StoredFlow[]>([]);
const doc = shallowRef<FlowDocument | undefined>();
/** The name the model is stored under on the server (not the id of its definitions). */
const storedName = ref('');
const processIndex = ref(0);
const selected = shallowRef<EObject | undefined>();
const catalog = shallowRef<CatalogView | undefined>();
const contracts = shallowRef<CatalogModel | undefined>();
const contractsError = ref('');
/** The class diagram laid over the canvas (a contract, maybe seen from one instance), or nothing. */
const overlay = ref<{ key: string; title: string; highlight?: string; marks: Record<string, string> } | undefined>();
/** The left side: model sources and their classes, or the building blocks of the flow. */
const leftTab = ref<'models' | 'blocks'>('blocks');
/** The class diagram of a package or class from a model source (Atlas, upload), over the canvas. */
const classOverlay = shallowRef<{ title: string; model: CatalogModel; types: string[] } | undefined>();
const brokerUrl = computed(() => { void rev.value; return doc.value?.brokers()[0]?.url; });
const nodeTypes = shallowRef<Array<NodeType & Partial<RedNodeDef>>>([]);
/** Definitions of the Node-RED node types by type: the inspector's form, the canvas's colours. */
const redDefs = computed(() => new Map(nodeTypes.value.filter((t) => t.fields).map((t) => [t.type, t as RedNodeDef])));
provide(RED_DEFS, redDefs);
// panels of the bundles that show the generic form of an object (the binding panel: its broker)
provide(OBJECT_EDITOR, ObjectEditor);
const serverProblems = ref<Problem[]>([]);
const status = ref('');
const busy = ref(false);
const rev = computed(() => doc.value?.rev.value ?? 0);

const process = computed<Process | undefined>(() => { void rev.value; return doc.value?.processes()[processIndex.value]; });
// the flow's own building blocks; instances are not here: a class from "Modelle" becomes an instance box,
// the live list of its instance source shows the instances
// the core's entries and those of the bundles the server has (their editor contributions)
const items = computed(() => paletteItems(editorBundles.value, nodeTypes.value));
const deployed = computed(() => !!flows.value.find((f) => f.name === storedName.value)?.deployed);
/** The classes of the model sources (catalog data types, Atlas, uploads): the types a manual start may declare. */
const sourceModel = shallowRef<CatalogModel | undefined>();
const classes = computed(() => classChoices(contracts.value, sourceModel.value));
/** The engine runs the open model now: only then the button of a manual start works. */
const engineRunning = computed(() => {
  const f = flows.value.find((x) => x.name === storedName.value);
  return !!f?.deployed && (f.running ?? !!isEngineModel.value);
});
const triggerReason = computed(() => {
  const f = flows.value.find((x) => x.name === storedName.value);
  if (!f?.deployed) return 'Nicht deployt: erst „Deploy“, dann auslösen';
  if (f.running === false) return `Läuft nicht in der Engine${f.error ? `: ${f.error}` : ''}`;
  return undefined;
});
/** The manual start triggered last (flash on the canvas). */
const triggered = ref<{ id: string; at: number } | undefined>();
async function trigger(n: FlowNode) {
  if (!n.id) return;
  if (!engineRunning.value) { status.value = triggerReason.value ?? 'nicht deployt'; return; }
  try {
    const r = await api.trigger(storedName.value, n.id);
    if (r.token) {
      triggered.value = { id: n.id, at: Date.now() };
      status.value = `ausgelöst: ${n.name || n.id} (${r.token})`;
    } else {
      status.value = `Auslösen fehlgeschlagen: ${r.error ?? `HTTP ${r.status}`}`;
      if (r.status === 404) await refresh();
    }
  } catch (err) { status.value = `Auslösen fehlgeschlagen: ${(err as Error).message}`; }
}
// the root elements of the flow model and the brokers of the binding model (.flowbind)
const roots = computed(() => {
  void rev.value;
  if (!doc.value) return [];
  return [...doc.value.defs.rootElements.toArray().filter((r) => kind(r as unknown as EObject) !== 'Process'), ...doc.value.brokers()] as unknown as EObject[];
});

// Live validation, debounced; the server's findings stay until the model changes again.
const problems = ref<Problem[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;
// the types of the broker's catalog: the engine's type checks and the loop warning run live, not only after saving
const oracle = computed(() => (contracts.value ? oracleFromCatalog(contracts.value) : undefined));
watch(rev, () => { serverProblems.value = []; });
// doc too: another model may open with the same rev (0) and no catalog
watch([doc, rev, oracle], () => {
  clearTimeout(timer);
  timer = setTimeout(() => { problems.value = doc.value?.problems(oracle.value) ?? []; }, 250);
}, { immediate: true });
const allProblems = computed(() => {
  const seen = new Set(problems.value.map((p) => `${p.element}|${p.message}`));
  return [...problems.value, ...serverProblems.value.filter((p) => !seen.has(`${p.element}|${p.message}`))];
});

async function refresh() {
  flows.value = await api.flows();
  nodeTypes.value = await api.palette().catch(() => []);
}
/** The broker the catalog was loaded from last (url and call base), so an edit of the binding loads it again. */
let catalogKey: string | undefined;
const brokerKey = computed(() => { void rev.value; const b = doc.value?.brokers()[0]; return b?.url ? `${b.url}|${b.callBase ?? ''}` : ''; });
async function loadCatalog(refresh = false) {
  const b = doc.value?.brokers()[0];
  catalogKey = brokerKey.value;
  if (!b?.url) { catalog.value = undefined; contracts.value = undefined; contractsError.value = 'Das Modell hat keinen Broker.'; return; }
  contractsError.value = '';
  // "load catalog" by hand: ask the server again for the packages it did not have
  if (refresh) payloadMisses.clear();
  const forDoc = doc.value!;
  void api.catalogXmi(b.url, b.callBase || undefined, refresh).then(async (x) => {
    if (doc.value !== forDoc) return;
    forDoc.useCatalog(x);
    // the payload models of the catalog's classes (return types by nsURI) from the server; then the
    // types resolve: the views compute again (rev). No model: free names, as before.
    let flowXmi = '';
    try { flowXmi = forDoc.toXmi(); } catch { /* only the catalog */ }
    const loaded = await loadPayloadModels([x, flowXmi], (ns) => api.payloadModel(ns, b.url).catch(() => undefined));
    if (loaded.length && doc.value === forDoc) forDoc.rev.value++;
  }).catch((err) => { status.value = `Katalog nicht lesbar: ${(err as Error).message}`; });
  void api.contracts(b.url, b.callBase || undefined, refresh).then((m) => { contracts.value = m; })
    .catch((err) => { contracts.value = undefined; contractsError.value = `Katalog nicht lesbar: ${(err as Error).message}`; });
  try {
    catalog.value = await api.catalog(b.url, b.callBase || undefined);
    status.value = `Katalog: ${catalog.value.contracts.length} Verträge, ${catalog.value.implementations.length} Implementierungen`;
  } catch (err) {
    catalog.value = undefined;
    status.value = `Katalog nicht lesbar: ${(err as Error).message}`;
  }
}
// The broker URL of the binding changed (inspector "Bindung (.flowbind)", broker button): load its
// catalog again by itself, after a pause in typing; only a URL that parses.
const parsesAsUrl = (u: string) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
let catalogTimer: ReturnType<typeof setTimeout> | undefined;
watch(brokerKey, (key) => {
  clearTimeout(catalogTimer);
  if (!doc.value || key === catalogKey) return;
  catalogTimer = setTimeout(() => {
    if (brokerKey.value !== key || key === catalogKey) return;
    if (key && !parsesAsUrl(key.split('|')[0])) return;
    status.value = 'Broker geändert – Katalog wird neu geladen …';
    void loadCatalog();
  }, 800);
});
onBeforeUnmount(() => clearTimeout(catalogTimer));
function open(next: FlowDocument, name: string) {
  doc.value?.dispose();
  storedName.value = name;
  doc.value = next;
  processIndex.value = 0;
  selected.value = undefined;
  void loadCatalog();
}
async function openStored(name: string) {
  if (!name) return;
  try {
    const [xmi, flowdi, flowbind] = await Promise.all([api.load(name), api.loadDiagram(name), api.loadBinding(name)]);
    const opened = FlowDocument.parse(xmi, flowdi, name, flowbind);
    open(opened, name);
    status.value = opened.migrated ? `${name} geöffnet (aus dem alten Format übernommen: Positionen, Broker, Pakete – beim Speichern im neuen Format abgelegt)` : `${name} geöffnet`;
  } catch (err) { status.value = (err as Error).message; }
}
function createNew() {
  const name = window.prompt('Name des neuen Flows (Buchstaben, Ziffern, . _ -)', 'neuer-flow');
  if (!name) return;
  const created = FlowDocument.create(name);
  brokerOf(created); // the local broker in the binding model, so the catalog (classes) loads at once; edit it in the inspector
  open(created, name);
  status.value = `${name} angelegt (noch nicht gespeichert)`;
}
async function save(): Promise<boolean> {
  if (!doc.value) return false;
  // a save that would lose references into unknown elements: refused, the server file stays as it is
  if (doc.value.saveLock) { status.value = doc.value.saveLock; return false; }
  busy.value = true;
  try {
    // three documents: the flow model (deployed, no layout, no broker), the display model (.flowdi)
    // and the binding model (.flowbind, the brokers)
    const files = doc.value.toFiles(storedName.value);
    const { problems: found } = await api.save(storedName.value, files.xmi, files.flowdi, files.flowbind);
    serverProblems.value = found;
    await refresh();
    status.value = `gespeichert${found.length ? ` – ${found.length} Hinweis(e)` : ''}`;
    return !found.some((p) => p.severity === 'error');
  } catch (err) {
    status.value = `Speichern fehlgeschlagen: ${(err as Error).message}`;
    return false;
  } finally { busy.value = false; }
}
async function deploy() {
  if (!doc.value || !(await save())) return;
  busy.value = true;
  try {
    const r = await api.deploy(storedName.value);
    serverProblems.value = r.problems;
    status.value = r.nodes === undefined ? 'nicht deployt (Fehler)' : r.engine ? 'deployt: Engine' : `deployt: ${r.nodes} Node-RED-Knoten`;
    await refresh();
  } catch (err) { status.value = `Deploy fehlgeschlagen: ${(err as Error).message}`; } finally { busy.value = false; }
}
async function undeploy() {
  if (!doc.value) return;
  await api.undeploy(storedName.value);
  await refresh();
  status.value = 'zurückgezogen';
}

function onDrop({ key, container, x, y }: { key: string; container: FlowElementsContainer; x: number; y: number }) {
  if (!doc.value) return;
  if (key.startsWith(CLASS_KEY) && process.value) {
    if (!canDropClass()) { status.value = 'Instanz-Boxen brauchen die Bundles instances und DDSR – der Server hat sie nicht'; return; }
    // a class from the view "Modelle": an instance box (all instances) fed by the DDSR source of the broker
    const { box } = dropClass(doc.value, process.value as unknown as FlowElementsContainer, key.slice(CLASS_KEY.length), x, y);
    selected.value = box as unknown as EObject;
    return;
  }
  const item = items.value.find((i) => i.key === key);
  if (!item) return;
  const n = place(container, item.create(doc.value), x, y);
  selected.value = n as unknown as EObject;
}
/** A wire refused for want of a cast or a serializer: the editor offers to insert the node between the ends. */
const offer = shallowRef<{ what: 'cast' | 'serialize'; from: FlowNode; to: FlowNode; ports: Ports } | undefined>();
function onConnect({ from, to, ports }: { from: FlowNode; to: FlowNode; ports: Ports }) {
  if (!doc.value) return;
  const r = connect(doc.value, from, to, ports);
  const what = typeof r === 'string' ? neededCodec(r) : undefined;
  offer.value = what ? { what, from, to, ports } : undefined;
  if (typeof r === 'string') status.value = r; else selected.value = r as unknown as EObject;
}
function acceptOffer() {
  const o = offer.value;
  offer.value = undefined;
  if (!o || !doc.value) return;
  const r = insertCodec(doc.value, o.from, o.to, o.ports, o.what, inputType(o.to, o.ports.targetElement), classes.value);
  if (typeof r === 'string') { status.value = r; return; }
  selected.value = r as unknown as EObject;
  status.value = o.what === 'cast' ? 'Cast eingefügt – Zieltyp im Inspektor prüfen' : 'Serialisierer eingefügt (JSON)';
}
watch(rev, () => { if (offer.value && !doc.value?.all().includes(offer.value.to as unknown as EObject)) offer.value = undefined; });
/** Contracts the model refers to (name, version, operation), on an element or in its event definitions. */
interface ContractUse { name: string; version?: string; operation?: string }
function usesOf(o: EObject): ContractUse[] {
  const ref = (name: string) => { const f = o.eClass().getEStructuralFeature(name); return f ? refName(o.eGet(f) as EObject | undefined) : undefined; };
  const c = ref('contract'), op = ref('operation');
  const own = c ?? op ? [{ name: (c ?? op)!.contract, version: (c ?? op)!.version, operation: op?.operation }] : [];
  const defs = (o as unknown as { eventDefinitions?: { toArray(): EObject[] } }).eventDefinitions?.toArray() ?? [];
  return [...own, ...defs.flatMap(usesOf)];
}
/** The contract (and operation) of the selected element, as the catalog states it. */
const selectedContract = computed(() => {
  void rev.value;
  const m = contracts.value;
  if (!selected.value) return [];
  return usesOf(selected.value).map((u) => {
    const c = m ? contractNamed(m, u.name, u.version) : undefined;
    const op = c?.operations.find((o) => o.name === u.operation);
    return { use: u, contract: c, key: c && m ? contractKey(m, c) : undefined, op };
  });
});
/** A wire at an instance: from which output to which input, readable. */
const wireEnds = computed(() => {
  void rev.value;
  const f = selected.value as unknown as SequenceFlow | undefined;
  if (!f || kind(selected.value) !== 'SequenceFlow' || (!f.sourceElement && !f.targetElement)) return undefined;
  const end = (n: FlowNode | undefined, op: EObject | undefined, feature?: EObject) => {
    const name = (n as unknown as { name?: string; id?: string } | undefined);
    const who = isInstance(n) ? instanceTitle(n!) : name?.name || name?.id || '?';
    if (!op) return who;
    const attr = feature ? portKey(op, feature).split('/')[1] : undefined;
    return `${who} · ${labelOfRef(resolveRef(f as unknown as EObject, op))}${attr ? ` → .${attr}` : ''}`;
  };
  return { from: end(f.sourceRef, f.sourceElement, f.sourceFeature), to: end(f.targetRef, f.targetElement) };
});

/** Opens the class diagram of an instance's contract, its wired operations marked (ein: called, aus: values flow on). */
function openInstance(n: FlowNode) {
  const u = usesOf(n as unknown as EObject)[0];
  const m = contracts.value;
  const c = u && m ? contractNamed(m, u.name, u.version) : undefined;
  if (!c || !m) { status.value = 'Vertrag der Instanz nicht im Katalog – „Katalog laden“'; return; }
  const key = contractKey(m, c);
  const w = wiredPorts(n);
  const out: Record<string, string> = {};
  const add = (port: string, mark: string) => {
    const op = port.slice(3).split('/')[0];
    const k = `${key}|${op}`;
    out[k] = out[k] && out[k] !== mark ? 'ein · aus' : mark;
  };
  for (const port of w.in) add(port, 'ein');
  for (const port of w.out) add(port, 'aus');
  portsBox.value = undefined;
  overlay.value = { key, title: `${instanceTitle(n)} – Vertrag ${c.name}${c.version ? ` ${c.version}` : ''}`, marks: out };
}
function showContract(key: string | undefined, operation?: string) {
  const m = contracts.value;
  const c = key && m ? m.contracts[Number(key.split(':')[1])] : undefined;
  if (!key || !c) return;
  overlay.value = { key, title: `Vertrag ${c.name}${c.version ? ` ${c.version}` : ''}`, highlight: operation ? `${key}|${operation}` : undefined, marks: {} };
}
/** ⓘ at a contract in the palette. */
function showContractNamed(name: string) {
  const m = contracts.value;
  const c = m ? contractNamed(m, name) : undefined;
  if (c && m) showContract(contractKey(m, c)); else status.value = `Vertrag ${name} nicht im Katalog`;
}

/** The box whose ports are chosen in the class diagram over the canvas (⚙ in its head). */
const portsBox = shallowRef<FlowNode | undefined>();
const portsView = computed(() => {
  void rev.value;
  const box = portsBox.value;
  const m = contracts.value;
  if (!box || !m) return undefined;
  const r = refName(classRefOf(box));
  const c = r ? contractNamed(m, r.contract, r.version) : undefined;
  if (!c) return undefined;
  return {
    key: contractKey(m, c), title: `${shortClass(box) ?? '?'}${box.name && box.name !== shortClass(box) ? ` · ${box.name}` : ''} – Anschlüsse wählen (${c.name}${c.version ? ` ${c.version}` : ''})`,
    ports: { inputs: [...chosen(box, 'inputs')], outputs: [...chosen(box, 'outputs')] },
  };
});
const classRefOf = (box: FlowNode) => (box as unknown as { classifier?: EObject }).classifier;
function openPorts(box: FlowNode) {
  const m = contracts.value;
  if (!m) { status.value = 'Das Klassendiagramm braucht den Katalog des Brokers – „Katalog laden“'; return; }
  const name = classNameOf(box);
  if (!name || !contractNamed(m, name)) { status.value = `Klasse ${name ?? '?'} nicht im Katalog des Brokers`; return; }
  overlay.value = undefined;
  classOverlay.value = undefined;
  selected.value = box as unknown as EObject;
  portsBox.value = box;
}
/** A checkbox in the class diagram: choose or drop a port at once; a port with wires is dropped only after asking. */
function onPort({ operation, side, on }: { operation: string; side: PortSide; on: boolean }) {
  const box = portsBox.value;
  if (!box) return;
  const what = side === 'inputs' ? 'Eingang' : 'Ausgang';
  const r = choosePort(box, side, operation, on);
  if (r === true) { status.value = `${what} ${operation} ${on ? 'gewählt' : 'abgewählt'}`; return; }
  if (typeof r === 'string') { status.value = r; return; }
  const n = r.wires.length;
  if (!window.confirm(`Am ${what} „${operation}“ ${n === 1 ? 'hängt ein Draht' : `hängen ${n} Drähte`}. ${n === 1 ? 'Ihn' : 'Sie'} entfernen und den ${what} abwählen?`)) {
    status.value = `${what} ${operation} bleibt: ${n === 1 ? 'ein Draht hängt' : `${n} Drähte hängen`} daran`;
    return;
  }
  choosePort(box, side, operation, false, true);
  status.value = `${what} ${operation} abgewählt, ${n === 1 ? 'ein Draht' : `${n} Drähte`} entfernt`;
}

function addProcess() {
  if (!doc.value) return;
  const f = doc.value.defs;
  const p = (FlowDocument.create('x').processes()[0]);
  p.id = doc.value.newId('process');
  p.name = p.id;
  f.rootElements.add(p);
  processIndex.value = doc.value.processes().length - 1;
}
function selectProblem(p: Problem) {
  const o = doc.value?.byId(p.element);
  if (!o) return;
  selected.value = o;
  const procs = doc.value!.processes();
  let c: EObject | null = o;
  while (c && kind(c) !== 'Process') c = c.eContainer();
  const i = procs.indexOf(c as unknown as Process);
  if (i >= 0) processIndex.value = i;
}
function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected.value && (isA(selected.value, 'FlowElement'))) {
    e.preventDefault();
    remove(selected.value);
    selected.value = undefined;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); void save(); }
  if (e.key === 'Escape') { overlay.value = undefined; classOverlay.value = undefined; portsBox.value = undefined; }
}

/** How the editor parts of the bundles came (TSM or plain) and which did not. */
const bundleInfo = ref('');
/** The editor parts of the bundles the server has (GET /api/bundles): TSM, or plain (?bundles=plain, a plain server). */
async function loadBundles() {
  const server = await api.bundles().catch(() => undefined);
  const asked = new URLSearchParams(location.search).get('bundles');
  const mode = asked === 'plain' || server?.mode === 'plain' ? 'plain' : 'tsm';
  const r = await loadEditorBundles(server?.bundles ?? WORKSPACE_BUNDLES, mode);
  bundleInfo.value = `Bundles (${r.mode}): ${r.loaded.map((b) => b.replace('@ddsr-flow/engine-', '')).join(', ') || '–'}`;
  if (r.reason) console.warn(`editor bundles without TSM (${r.reason})`);
  // the server says which bundles it left out (a bundle they need is missing), the loader which editor parts did not load
  const failed = [...(server?.skipped ?? []).map((s) => s.reason), ...r.failed.map((f) => `${f.id} (${f.reason})`)];
  if (server?.skipped?.length) bundleInfo.value += ` · nicht geladen: ${server.skipped.map((s) => s.id.replace('@ddsr-flow/engine-', '')).join(', ')}`;
  if (failed.length) status.value = `Bundle nicht geladen: ${failed.join(', ')}`;
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  await loadBundles();
  await refresh().catch((err) => { status.value = `Server nicht erreichbar: ${(err as Error).message}`; });
  const first = new URLSearchParams(location.search).get('flow') ?? flows.value[0]?.name;
  if (first) await openStored(first);
});
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); closeAll(); });

// The engine's view of the open model (GET /api/engine/events, live): the active instances per box
// and the entries of its log nodes. One stream while an engine model is open.
const isEngineModel = computed(() => { void rev.value; return !!doc.value?.usesEngine(); });
/** The ▶ of an inject node, when the engine runs the model: Node-RED makes its message. */
const triggerRed = computed(() => (engineRunning.value ? async (n: FlowNode) => {
  const r = await api.injectRed(storedName.value, n.id ?? '');
  status.value = r.ok ? `${n.name || n.id} ausgelöst` : `Auslösen fehlgeschlagen: ${r.error ?? ''}`;
  if (!r.ok) throw new Error(r.error);
} : undefined));
const engineLog = shallowRef<EngineLog | undefined>();
const activity = computed(() => (deployed.value ? engineLog.value?.activity.value : undefined));
/** The log panel at the bottom of the canvas. */
const showLog = ref(false);
watch([isEngineModel, storedName], ([engine, name]) => {
  if (engineLog.value && engine && engineLog.value.deployment === name) return;
  engineLog.value?.close();
  engineLog.value = engine && name ? new EngineLog(name) : undefined;
}, { immediate: true });
onBeforeUnmount(() => engineLog.value?.close());
/** A click on a log entry: select its log node (in its process). */
function selectElement(id: string) {
  selectProblem({ element: id, severity: 'warning', message: '' });
}

/** The selector badge of a box: select the box, then focus its selector field. */
const selectorFocus = ref(0);
async function focusSelector(box: FlowNode) {
  selected.value = box as unknown as EObject;
  await nextTick();
  selectorFocus.value++;
}

// The live view of the open model while the engine runs it (docs/live-view.md): tokens and
// instance chips on the canvas, the instance or token panel on the right.
const liveView = shallowRef<LiveView | undefined>();
const liveSel = ref<LiveSelection | undefined>();
watch([engineRunning, isEngineModel, storedName], ([running, engine, name]) => {
  const on = running && engine && !!name;
  if (on && liveView.value?.deployment === name) return;
  liveView.value?.close();
  liveView.value = on ? new LiveView(name) : undefined;
  liveSel.value = undefined;
}, { immediate: true });
onBeforeUnmount(() => liveView.value?.close());
/** The instance the live view highlights: the chosen one, or the origin of the chosen token. */
const liveFocus = computed(() => {
  const s = liveSel.value;
  if (!s) return undefined;
  return s.kind === 'instance' ? s.id : liveView.value?.state.value.tokens[s.id]?.instance;
});
// The panels of the inspector: those of the core and of the bundles whose class fits the selection
// (editor-bundles.ts panelsFor). Each panel gets all of these props and takes what it declares.
const panelComponents = new Map<PanelDef, Component>();
const componentOf = (def: PanelDef): Component => {
  let c = panelComponents.get(def);
  if (!c) { c = defineAsyncComponent(def.load as never); panelComponents.set(def, c); }
  return c;
};
const selectedUnknown = computed(() => { void rev.value; return doc.value?.unknownOf(selected.value); });
const selectedPanels = computed(() => {
  void rev.value;
  void editorBundles.value;
  return selectedUnknown.value ? [] : panelsFor(selected.value).map((p) => ({ id: p.id, component: componentOf(p.def) }));
});
const panelProps = computed(() => {
  const o = selected.value as unknown as FlowNode;
  return {
    node: o, obj: o, owner: o, doc: doc.value, rev: rev.value, api, activity: activity.value, active: activity.value?.[o?.id ?? ''],
    focus: selectorFocus.value, classes: classes.value, running: engineRunning.value, reason: triggerReason.value,
  };
});

const elementById = (id: string | undefined) => (id && doc.value ? doc.value.all().find((o) => (o as unknown as { id?: string }).id === id) : undefined);
function liveName(id: string | undefined): string {
  const o = elementById(id) as unknown as { name?: string; id?: string } | undefined;
  return o?.name || id || '?';
}
/** The name of a model element by id, if it has one (the log panel: events that carry only the id). */
const modelName = (id: string) => (elementById(id) as unknown as { name?: string } | undefined)?.name || undefined;
const liveClass = (box: string) => { const o = elementById(box); return o && isBox(o) ? shortClass(o as unknown as FlowNode) : undefined; };
/** The contract of a box and the types known here (catalog of the broker, model sources): the state of an instance as a form. */
const knownTypes = computed(() => mergeTypes(contracts.value?.types, sourceModel.value?.types));
function liveTypes(box: string) {
  const o = elementById(box);
  const name = o && isBox(o) ? classNameOf(o as unknown as FlowNode) : undefined;
  const m = contracts.value;
  return { contract: name && m ? contractNamed(m, name) : undefined, types: knownTypes.value };
}
function liveElement(id: string) {
  liveSel.value = undefined;
  selectElement(id);
}

// The live state of every instance of the open model (one stream each; follows adds, removes and edits).
watch(() => {
  void rev.value;
  return doc.value ? doc.value.all().filter((o) => isInstance(o)) as unknown as FlowNode[] : [];
}, (nodes) => watchInstances(nodes), { immediate: true });
</script>

<template>
  <div class="app">
    <header class="toolbar">
      <strong class="brand">ddsr-flow</strong>
      <select :value="storedName" @change="openStored(($event.target as HTMLSelectElement).value)">
        <option value="" disabled>Flow öffnen …</option>
        <option v-for="f in flows" :key="f.name" :value="f.name">{{ f.name }}{{ f.deployed ? ' ●' : '' }}</option>
      </select>
      <button @click="createNew">Neu</button>
      <button :disabled="!doc || busy" :class="{ locked: !!doc?.saveLock }" :title="doc?.saveLock ?? ''" @click="save">{{ doc?.saveLock ? 'Speichern gesperrt' : 'Speichern' }}</button>
      <button :disabled="!doc || busy" class="primary" @click="deploy">Deploy</button>
      <button :disabled="!doc || busy || !deployed" @click="undeploy">Zurückziehen</button>
      <button :disabled="!doc" @click="loadCatalog(true)">Katalog laden</button>
      <button :class="{ active: showLog }" title="Log-Einträge der Engine (Log-Knoten) unten einblenden" @click="showLog = !showLog">Log<span v-if="engineLog?.entries.value.length" class="log-count">{{ engineLog.entries.value.length }}</span></button>
      <span class="state" :class="{ on: deployed }">{{ doc ? (deployed ? (isEngineModel ? 'läuft (Engine)' : 'läuft') : 'nicht deployt') : '' }}</span>
      <span class="status">{{ status }}</span>
      <span class="bundles" :title="bundleInfo">{{ editorBundles.length }} Bundles</span>
      <button v-if="offer" class="primary offer" :title="'Den Knoten zwischen die beiden Enden setzen und verdrahten'" @click="acceptOffer">{{ offer.what === 'cast' ? 'Cast einfügen' : 'Serialisierer einfügen' }}</button>
    </header>

    <div class="left">
      <nav class="left-tabs">
        <button :class="{ active: leftTab === 'models' }" @click="leftTab = 'models'">Modelle</button>
        <button :class="{ active: leftTab === 'blocks' }" @click="leftTab = 'blocks'">Bausteine</button>
      </nav>
      <ModelsPanel v-show="leftTab === 'models'" :contracts="contracts" :contracts-error="contractsError" :broker-url="brokerUrl"
                   @contract="classOverlay = undefined; showContractNamed($event)" @classes="overlay = undefined; classOverlay = $event" @loaded="sourceModel = $event" />
      <PalettePanel v-show="leftTab === 'blocks'" :items="items" @info="showContractNamed" />
    </div>

    <main class="center">
      <nav v-if="doc" class="tabs">
        <button v-for="(p, i) in doc.processes()" :key="p.id" :class="{ active: i === processIndex }" @click="processIndex = i">{{ p.name || p.id }}</button>
        <button title="Prozess hinzufügen" @click="addProcess">+</button>
      </nav>
      <FlowCanvas v-if="doc && process" :doc="doc" :process="process" :rev="rev" :selected="selected" :problems="allProblems"
                  :activity="activity" :triggerable="engineRunning" :trigger-reason="triggerReason" :triggered="triggered" :inject-red="triggerRed"
                  :live-view="liveView" :live-selection="liveSel" :live-focus="liveFocus" @live="liveSel = $event"
                  @selector="focusSelector" @ports="openPorts" @trigger="trigger"
                  @select="selected = $event" @drop="onDrop" @connect="onConnect" @open="openInstance" />
      <p v-else class="empty">Kein Flow geöffnet. „Neu“ legt einen an.</p>
      <LogPanel v-if="showLog" :log="engineLog" :deployed="deployed" :name-of="modelName" @select="selectElement" @close="showLog = false" />
      <!-- the class diagram as detail, over the canvas (Esc closes it) -->
      <div v-if="overlay" class="overlay">
        <div class="overlay-head">
          <b>{{ overlay.title }}</b>
          <button @click="overlay = undefined">Schließen (Esc)</button>
        </div>
        <ContractView compact :model="contracts" :error="contractsError" :initial="[overlay.key]" :highlight="overlay.highlight" :marks="overlay.marks"
                      @refresh="loadCatalog(true)" />
      </div>
      <!-- the ports of a box: the class diagram of its class, a checkbox per operation (⚙ in the head of the box) -->
      <div v-if="portsBox && portsView" class="overlay">
        <div class="overlay-head">
          <b>{{ portsView.title }}</b>
          <span class="overlay-hint">Eingänge links an der Box (Aufrufe), Ausgänge rechts (Ergebnisse, gepushte Werte); wirkt sofort</span>
          <button @click="portsBox = undefined">Schließen (Esc)</button>
        </div>
        <ContractView compact :model="contracts" :error="contractsError" :initial="[portsView.key]" :ports="portsView.ports"
                      @refresh="loadCatalog(true)" @port="onPort" />
      </div>
      <div v-if="classOverlay" class="overlay">
        <div class="overlay-head">
          <b>{{ classOverlay.title }}</b>
          <button @click="classOverlay = undefined">Schließen (Esc)</button>
        </div>
        <ContractView compact :model="classOverlay.model" :initial="[]" :initial-types="classOverlay.types" />
      </div>
    </main>

    <aside class="inspector">
      <LivePanel v-if="liveView && liveSel" :live="liveView" :selection="liveSel" :name-of="liveName" :class-of="liveClass" :types-of="liveTypes"
                 @select="liveSel = $event" @element="liveElement" @close="liveSel = undefined" />
      <template v-else-if="doc">
        <div class="roots">
          <button :class="{ active: selected === (doc.defs as any) }" @click="selected = doc.defs as any">Modell</button>
          <button v-for="r in roots" :key="(r as any).id" :class="{ active: selected === r }" @click="selected = r">{{ kind(r) }}: {{ labelOf(r) }}</button>
        </div>
        <template v-if="selected">
          <h3>{{ selectedUnknown?.type ?? kind(selected) }} <small>{{ (selected as any).id }}</small></h3>
          <div v-for="(sc, i) in selectedContract" :key="i" class="contract-card">
            <div class="contract-card-head">
              <span>Vertrag <b>{{ sc.use.name }}</b> <small v-if="sc.contract?.version">v{{ sc.contract.version }}</small></span>
              <button v-if="sc.key" @click="showContract(sc.key, sc.use.operation)">im Diagramm</button>
            </div>
            <template v-if="sc.contract">
              <code v-if="sc.op" class="sig">{{ signature(sc.op) }}<small v-if="sc.op.delivery !== 'VALUE'"> {{ sc.op.delivery }}</small></code>
              <p v-if="sc.op?.description" class="desc">{{ sc.op.description }}</p>
              <p v-if="sc.op?.exceptions.length" class="desc">wirft: {{ sc.op.exceptions.join(', ') }}</p>
              <p v-if="sc.use.operation && !sc.op" class="bad">Operation „{{ sc.use.operation }}“ gibt es in diesem Vertrag nicht.</p>
            </template>
            <p v-else-if="contracts" class="bad">Vertrag nicht im Katalog des Brokers.</p>
          </div>
          <div v-if="wireEnds" class="contract-card">
            <div><small>von</small> <b>{{ wireEnds.from }}</b></div>
            <div><small>nach</small> <b>{{ wireEnds.to }}</b></div>
          </div>
          <!-- an element of a class whose bundle is not there: kept as it is (unknown.ts) -->
          <div v-if="selectedUnknown" class="contract-card unknown-card">
            <b>unbekannt (fehlt ein Bundle?)</b>
            <p class="desc">Klasse <code>{{ selectedUnknown.type }}</code> aus <code>{{ selectedUnknown.nsURI || '?' }}</code>: kein geladenes Bundle kennt sie.
              Das Element bleibt beim Speichern unverändert; bearbeiten lässt es sich erst mit dem Bundle.</p>
          </div>
          <template v-else>
            <component :is="p.component" v-for="p in selectedPanels" :key="p.id + ':' + ((selected as any).id ?? '')" v-bind="panelProps"
                       @ports="openPorts(selected as unknown as FlowNode)" @select="(n: FlowNode) => (selected = n as unknown as EObject)"
                       @trigger="trigger(selected as unknown as FlowNode)" />
            <ObjectEditor :key="(selected as any).id ?? kind(selected)" :obj="selected" :doc="doc" :rev="rev" />
          </template>
          <button v-if="isA(selected, 'FlowElement')" class="danger" @click="remove(selected!); selected = undefined">Löschen</button>
        </template>
        <p v-else class="empty">Element wählen – oder aus der Palette auf die Fläche ziehen.</p>
      </template>
    </aside>

    <footer class="problems">
      <span v-if="!allProblems.length" class="ok">✓ keine Probleme</span>
      <button v-for="(p, i) in allProblems" :key="i" class="problem" :class="p.severity" @click="selectProblem(p)">
        {{ p.severity === 'error' ? '✕' : '!' }} {{ p.element }}: {{ p.message }}
      </button>
    </footer>
  </div>
</template>
