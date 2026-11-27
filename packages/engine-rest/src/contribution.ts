// The editor contribution of the bundle rest (data; its editor part src/editor gives the EPackage
// and the texts on the canvas). No own panels yet: the generic form edits the definitions.
import { FLOW_NS, type EditorContribution } from '@ddsr-flow/engine';
import { REQUEST_KEY, RESPONSE_KEY, REST_NS } from './model.js';
import { restBundle } from './handlers.js';

/** The group of the palette entries. */
export const REST_GROUP = 'REST';

export const contribution: EditorContribution = {
  bundle: restBundle.id,
  packages: [{ nsURI: REST_NS, prefix: 'frest', classes: ['RestRequestEventDefinition', 'RestResponseEventDefinition', 'RestParameter'] }],
  palette: [
    {
      key: 'rest-request', group: REST_GROUP, order: 400, label: 'Anfrage (REST)',
      hint: 'a REST route of the server under /rest; each request starts a token with the body or the parameters',
      classKey: `${FLOW_NS}#StartEvent`, id: 'anfrage', name: 'Anfrage', definitions: [{ classKey: REQUEST_KEY, attributes: { method: 'GET', path: '/' } }],
    },
    {
      key: 'rest-response', group: REST_GROUP, order: 410, label: 'Antwort (REST)',
      hint: 'answers the request that started the token (status, value as JSON or an error)',
      classKey: `${FLOW_NS}#EndEvent`, id: 'antwort', name: 'Antwort', definitions: [{ classKey: RESPONSE_KEY, attributes: { status: 200 } }],
    },
  ],
  inspector: [],
  validation: restBundle,
};
