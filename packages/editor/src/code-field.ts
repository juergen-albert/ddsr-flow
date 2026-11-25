// The expression field as the editor provides it: an async component, so that CodeMirror is a chunk
// of its own, loaded when the inspector shows the first expression (the editor is served from a
// small device). The OCL language server is a further chunk (a worker), loaded at the first focus
// of an OCL field.
import { defineAsyncComponent, type InjectionKey } from 'vue';
import type { TagNode } from './tags.js';

export const CodeField = defineAsyncComponent(() => import('./components/CodeField.vue'));

/** The tag paths the editor knows (the tree of the TagStore): Tag selectors complete them. */
export const TAG_PATHS: InjectionKey<() => string[]> = Symbol('tag-paths');

/** The paths of a tag tree (depth first). */
export const tagPaths = (nodes: readonly TagNode[]): string[] => nodes.flatMap((n) => [n.path, ...tagPaths(n.children ?? [])]);
