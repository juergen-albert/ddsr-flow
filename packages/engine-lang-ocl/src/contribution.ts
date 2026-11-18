// The editor part of the bundle OCL: the language for the choice in expression fields.
import { OCL, type EditorContribution } from '@ddsr-flow/engine';
import { oclBundle } from './index.js';

export const contribution: EditorContribution = {
  bundle: '@ddsr-flow/engine-lang-ocl',
  packages: [],
  palette: [],
  inspector: [],
  languages: [{ uri: OCL, label: 'OCL' }],
  get validation() { return oclBundle; },
};
