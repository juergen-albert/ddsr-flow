// Engine bundle codecs (docs/engine-spi.md, docs/codecs.md): the handlers of codecs:SerializeTask
// and codecs:CastTask (codecs.ecore) and the codecs JSON and XMI. Strict types: a serializer gives
// a string, a cast its target type; a cast takes untyped values (Node-RED) or text only.
import type { EObject } from '@emfts/core';
import {
  ANY, FlowFailure, PRIMITIVE_TYPES, PRIMITIVE_TYPE_NAMES, SERVICE, UNTYPED, isPrimitive, type CoreHost, type ElementHandler, type EngineBundle,
} from '@ddsr-flow/engine';
import { BUILTIN_CODECS, castTargetOf, formatOf, runCodec, targetName } from './codecs.js';

export const CODECS_NS = 'http://eclipse.org/fennec/flow/codecs/1.0';

function codecHandler(name: 'SerializeTask' | 'CastTask'): ElementHandler {
  const cast = name === 'CastTask';
  return {
    classKey: `${CODECS_NS}#${name}`,
    validate(n, ctx) {
      const raw = (n as unknown as { format?: unknown }).format;
      if (raw !== undefined && raw !== null && !['JSON', 'XMI', 'AUTO'].includes(String(raw))) ctx.error(n, `Format „${raw}“ ist unbekannt (JSON, XMI, AUTO)`);
      if (!cast) return;
      const c = n as unknown as { type?: string | null; classifier?: EObject | null };
      if (c.type && c.classifier) ctx.error(n, 'Ein Cast hat einen einfachen Typ oder eine Klasse, nicht beides');
      const t = castTargetOf(n);
      if (!targetName(t)) ctx.error(n, `Ein Cast braucht einen Zieltyp (${PRIMITIVE_TYPES.join(', ')} oder eine Klasse)`);
      else if (t.type && !isPrimitive(t.type)) ctx.error(n, `„${t.type}“ ist kein einfacher Typ (${PRIMITIVE_TYPES.join(', ')}); eine Klasse ist ein Verweis classifier`);
    },
    compile: (_elements, ctx) => ({
      arrive(e, _flow, token) {
        // a failure goes to the box the token came out of last (enter -> fail)
        const d = ctx as CoreHost;
        let payload: unknown;
        try {
          payload = runCodec(e, token.msg.payload, d.classes, d.codecs);
        } catch (err) {
          if (!(err instanceof FlowFailure) || err.kind !== 'cast' || d.boxOf(token)) throw err;
          // no box: the token ends, never silent
          const id = (e as { id?: string }).id;
          ctx.emit({ type: 'cast-failed', element: id, instance: token.msg.instanceId, message: err.message, value: err.toJSON(), token: token.id });
          return ctx.end(token, 'cast-failed', err.message);
        }
        ctx.fire(ctx.outgoing(e), token, { value: payload });
      },
    }),
    outputType: (n) => (cast ? targetName(castTargetOf(n)) ?? ANY : 'string'),
    inputProblem(n, _flow, t) {
      if (t === 'instances') return `Instanz-Ereignisse gehen nicht in ${cast ? 'einen Cast' : 'einen Serialisierer'}`;
      if (cast && t !== ANY && t !== UNTYPED && t !== 'string' && t !== 'EString') {
        return `Ein Cast nimmt untypisierte Werte (Node-RED) oder Text, nicht ${t}: keine Casts zwischen typisierten Werten`;
      }
      if (!cast && formatOf(n) === 'XMI' && (PRIMITIVE_TYPE_NAMES.has(t) || t.endsWith('[]'))) return `XMI nimmt ein Objekt, nicht ${t} (JSON nehmen)`;
      return undefined;
    },
  };
}

export const serializeHandler = codecHandler('SerializeTask');
export const castHandler = codecHandler('CastTask');

export const codecsBundle: EngineBundle = {
  id: '@ddsr-flow/engine-codecs',
  version: '0.0.0',
  register(sink) {
    sink.register(SERVICE.handler, serializeHandler);
    sink.register(SERVICE.handler, castHandler);
    for (const c of BUILTIN_CODECS) sink.register(SERVICE.codec, c);
  },
};
