<script setup lang="ts">
// An expression field with CodeMirror 6: highlighting (OCL, JavaScript), completion from the model
// (the type that arrives, the variables of the place, instance ids, tag paths), lint marks (OCL:
// the language server in a worker, loaded at the first focus; JavaScript: the syntax check of the
// engine). It writes as the inputs before: "change" on blur and on Enter (single-line; Shift-Enter
// gives a new line, the field grows), Mod-Enter in a multi-line field. Panels of bundles get it
// with inject(CODE_FIELD) (sdk.ts).
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeLanguage, type CodeContext } from '../code/completion';
import { baseExtensions, languageSupport, placeholder as placeholderExt } from '../code/extensions';
import { commitValue, externalValue } from '../code/field-value';
import { TAG_PATHS } from '../code-field';

const props = defineProps<{
  /** The text in the model. */
  value: string;
  /** The language: a URI (empty: OCL) or ocl, js, glob, tag, literal. */
  language?: string | null;
  context?: CodeContext;
  /** Enter gives a new line (a script, a long condition); else Enter commits. */
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** The label for screen readers. */
  label?: string;
}>();
const emit = defineEmits<{ change: [value: string] }>();

const host = ref<HTMLDivElement | null>(null);
let view: EditorView | undefined;
/** The value the field showed last (from the model or committed). */
let shown = props.value ?? '';
const lang = () => codeLanguage(props.language);
const languageConf = new Compartment();
const placeholderConf = new Compartment();
const editableConf = new Compartment();
const serverConf = new Compartment();
let server: 'none' | 'loading' | 'on' | 'failed' = 'none';
/** The tag paths of the editor (TagStore) and those of the panel. */
const editorTags = inject(TAG_PATHS, () => []);
const context = (): CodeContext => {
  const c = props.context ?? {};
  return { ...c, tags: () => [...(c.tags?.() ?? []), ...editorTags()] };
};

function commit() {
  if (!view) return;
  const v = commitValue(view.state.doc.toString(), shown);
  if (v === undefined) return;
  shown = v;
  emit('change', v);
}

/** OCL: connect to the language server (the first OCL field loads the worker). */
async function connectServer() {
  if (lang() !== 'ocl' || server !== 'none' || !view) return;
  server = 'loading';
  try {
    const { oclServer } = await import('../code/ocl-lsp');
    const ext = await oclServer();
    if (!view || lang() !== 'ocl') { server = 'none'; return; }
    view.dispatch({ effects: serverConf.reconfigure(ext) });
    server = 'on';
  } catch {
    // no server: highlighting, completion of the model and the feature warnings stay
    server = 'failed';
  }
}

onMounted(() => {
  view = new EditorView({
    parent: host.value!,
    doc: shown,
    extensions: [
      baseExtensions({ language: lang, context }, { multiline: !!props.multiline, commit }),
      languageConf.of(languageSupport(lang())),
      placeholderConf.of(placeholderExt(props.placeholder)),
      editableConf.of([EditorView.editable.of(!props.disabled)]),
      serverConf.of([]),
      EditorView.domEventHandlers({
        focus: () => { void connectServer(); return false; },
        blur: () => { commit(); return false; },
      }),
      EditorView.contentAttributes.of({ spellcheck: 'false', ...(props.label ? { 'aria-label': props.label } : {}) }),
    ],
  });
});

onBeforeUnmount(() => { view?.destroy(); view = undefined; });

watch(() => props.value, (value) => {
  if (!view) return;
  const doc = view.state.doc.toString();
  if ((value ?? '') === doc) { shown = doc; return; }
  const next = externalValue(doc, shown, value ?? '', view.hasFocus);
  if (next === undefined) return;
  shown = next;
  // not a step of the field's own undo: the flow editor has the undo of the model
  view.dispatch({ changes: { from: 0, to: doc.length, insert: next }, annotations: Transaction.addToHistory.of(false) });
});
watch(() => codeLanguage(props.language), (l) => {
  if (!view) return;
  view.dispatch({ effects: [languageConf.reconfigure(languageSupport(l)), ...(server !== 'none' && l !== 'ocl' ? [serverConf.reconfigure([])] : [])] });
  if (l !== 'ocl' && server !== 'failed') server = 'none';
  else if (view.hasFocus) void connectServer();
});
watch(() => props.placeholder, (p) => view?.dispatch({ effects: placeholderConf.reconfigure(placeholderExt(p)) }));
watch(() => props.disabled, (d) => view?.dispatch({ effects: editableConf.reconfigure([EditorView.editable.of(!d)]) }));

defineExpose({
  focus: () => view?.focus(),
  /** Selects the whole text (the badge of a box on the canvas: the selector field). */
  select: () => view?.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }),
});
</script>

<template>
  <div ref="host" class="code-field" :class="{ disabled }" />
</template>

<style scoped>
.code-field { flex: 1; min-width: 0; }
.code-field.disabled { opacity: 0.6; }
</style>
