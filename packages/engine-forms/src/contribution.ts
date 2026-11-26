// The editor contribution of the bundle forms (data; its editor part src/editor brings the code of
// the palette entries, the panels and the texts on the canvas).
import { FLOW_NS, type EditorContribution } from '@ddsr-flow/engine';
import { FORMS_NS, FORM_RESULT_KEY, FORM_START_KEY, PAGE_KEY } from './model.js';
import { formsBundle } from './handlers.js';

/** The group of the palette entries. */
export const FORMS_GROUP = 'Formulare';

export const contribution: EditorContribution = {
  bundle: formsBundle.id,
  packages: [{ nsURI: FORMS_NS, prefix: 'forms', classes: ['Form', 'FormEventDefinition', 'FormResultEventDefinition', 'PageTask'] }],
  palette: [
    {
      key: 'form-start', group: FORMS_GROUP, order: 300, label: 'Start (Formular)',
      hint: 'a person fills a form of a class; each submission starts a token with the object',
      classKey: `${FLOW_NS}#StartEvent`, id: 'form', name: 'form', definitions: [{ classKey: FORM_START_KEY }],
    },
    {
      key: 'form-result', group: FORMS_GROUP, order: 310, label: 'Formular-Ergebnis',
      hint: 'sends the value back to the person who submitted the form (the form page shows it)',
      classKey: `${FLOW_NS}#EndEvent`, id: 'result', name: 'result', definitions: [{ classKey: FORM_RESULT_KEY }],
    },
    {
      key: 'page', group: FORMS_GROUP, order: 320, label: 'Seite',
      hint: 'keeps the values that pass and shows them on a page (live); the token goes on',
      classKey: PAGE_KEY, id: 'page', name: 'page',
    },
  ],
  inspector: [
    { classKey: FORM_START_KEY, panel: 'form-start' },
    { classKey: FORM_RESULT_KEY, panel: 'form-result' },
    { classKey: PAGE_KEY, panel: 'page' },
  ],
  validation: formsBundle,
};
