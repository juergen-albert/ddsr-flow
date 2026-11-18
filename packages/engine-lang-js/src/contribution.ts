// The editor part of the bundle JavaScript: the language for the choice in expression fields
// and the script task (a BPMN class: its palette entry stays with the core, "Skript").
import { JAVASCRIPT, type EditorContribution } from '@ddsr-flow/engine';
import { javascriptBundle } from './index.js';

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-lang-js',
  packages: [],
  palette: [],
  inspector: [],
  languages: [{ uri: JAVASCRIPT, label: 'JavaScript' }],
  get validation() { return javascriptBundle; },
};
