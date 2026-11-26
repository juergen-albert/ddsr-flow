// Engine bundle forms (docs/forms-bundle.md): the handlers of forms:FormEventDefinition (a form
// start), forms:FormResultEventDefinition (a form result) and forms:PageTask (a page).
//
// - Form start (StartEvent): at the start of the deployment the runtime registers the form in the
//   hub (service flow.forms.registry). Each valid submission starts a token from outside with the
//   object (EMF JSON with eClass) as payload, like the manual start (event triggered, message
//   "form"). When the flow has a form result element, the token carries msg.formReply: the handle
//   of the waiting submitter.
// - Form result (EndEvent, IntermediateThrowEvent): a token with msg.formReply sends its value back
//   to the submitter (the first result wins). Other tokens pass without effect.
// - Page (PageTask): each token puts its value into the page (keep: the last value, the last of
//   each instance, the last N), then it goes on unchanged.
// Without the hub (a test without it, another engine) a form start cannot start (deploy error) and
// a page keeps nothing.
import type { EObject } from '@emfts/core';
import type { FlowNode } from '@ddsr-flow/model/core';
import {
  SERVICE, cut, kind, type CoreHost, type DeploymentContext, type ElementHandler, type ElementRuntime, type EngineBundle, type EventDefinitionHandler,
  type EventDefinitionRuntime, type Token, type ValidationContext,
} from '@ddsr-flow/engine';
import { isEObject, toEmfJson } from '@ddsr-flow/engine-codecs';
import {
  FORM_RESULT_KEY, FORM_START_KEY, PAGE_KEY, checkForm, checkPage, classKeyName, formOf, isFormsClass, nsOfKey, pageClassOf, pageOf, resultOf,
  resultTimeoutOf, shownFeatures,
} from './model.js';
import { FORMS_HUB, REPLY_KEY, type FormsHub, type PageHandle } from './hub.js';

const idOf = (e: unknown) => (e as FlowNode | undefined)?.id ?? '';
const nameOf = (e: unknown) => (e as FlowNode | undefined)?.name ?? undefined;
const hubOf = (ctx: DeploymentContext) => ctx.service<FormsHub>(FORMS_HUB);

/** True when the model of the deployment has a form result element (the submitter waits for it). */
function hasResult(ctx: DeploymentContext): boolean {
  return [...ctx.definitions.eAllContents()].some((o: EObject) => isFormsClass(o, 'FormResultEventDefinition'));
}

/** A value as the hub keeps it: an EObject as EMF JSON, the rest as it is. */
const valueOf = (v: unknown) => (isEObject(v) ? toEmfJson(v) : v);

export const formStartHandler: EventDefinitionHandler = {
  classKey: FORM_START_KEY,
  starts: true,
  validate(def, ctx) {
    const event = def.eContainer() ?? def;
    checkForm(def, { error: (t) => ctx.error(event, t), warning: (t) => ctx.warning(event, t) });
    const prefill = formOf(def).prefill;
    if (prefill) ctx.expression(event, prefill, 'Prefill of the form', 'VALUE');
  },
  async compile(definitions, ctx) {
    const hub = hubOf(ctx);
    if (!hub) throw new Error('no forms hub (service flow.forms.registry): a form start needs the server of the forms');
    const d = ctx as CoreHost;
    const replies = hasResult(ctx);
    const closes: Array<() => void> = [];
    const registrations: Array<Parameters<FormsHub['registerStart']>[0]> = [];
    let n = 0;
    for (const def of definitions) {
      const event = def.eContainer() as unknown as FlowNode;
      const form = formOf(def);
      if (!form.classKey) throw new Error(`form start ${idOf(event)}: no class`);
      const cls = await hub.ensureClass(form.classKey);
      if (!cls) throw new Error(`form start ${idOf(event)}: the class ${form.classKey} is not known to the server (payload models: DDSR_FLOW_MODELS)`);
      const prefill = form.prefill ? await ctx.compile(form.prefill, 'VALUE') : undefined;
      const element = idOf(event);
      registrations.push({
        info: {
          deployment: ctx.name, element, ...(nameOf(event) ? { name: nameOf(event)! } : {}),
          title: form.title || nameOf(event) || classKeyName(form.classKey), ...(form.description ? { description: form.description } : {}),
          submitLabel: form.submitLabel || 'Submit', classKey: form.classKey,
          fields: shownFeatures(cls, form.fields).map((f) => f.getName() ?? ''), packages: [nsOfKey(form.classKey)],
          resultTimeoutMs: resultTimeoutOf(def) ?? 10_000, replies,
        },
        cls,
        prefill: prefill ? async () => {
          const v = valueOf(await ctx.evaluate(prefill, { id: `${element}/prefill`, msg: { payload: null }, signal: ctx.signal }, event as unknown as EObject));
          return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
        } : undefined,
        start(value, reply) {
          if (ctx.signal.aborted) throw new Error(`the flow ${ctx.name} is not deployed`);
          const token = d.outside(value, { id: `${ctx.name}/${element}#form${++n}`, at: element });
          if (reply) token.msg[REPLY_KEY] = reply;
          d.emit({ type: 'triggered', element, name: nameOf(event), value: cut(value).value, token: token.id, message: 'form' });
          d.fire(d.outgoing(event), token);
          return token.id;
        },
      });
    }
    const runtime: EventDefinitionRuntime = {
      start() {
        for (const r of registrations) closes.push(hub.registerStart(r));
      },
      stop() {
        for (const c of closes.splice(0)) c();
      },
    };
    return runtime;
  },
};

export const formResultHandler: EventDefinitionHandler = {
  classKey: FORM_RESULT_KEY,
  throws: true,
  validate(def, ctx) {
    const event = def.eContainer() ?? def;
    if (![...topOf(def).eAllContents()].some((o: EObject) => isFormsClass(o, 'FormEventDefinition'))) {
      ctx.warning(event, 'Form result: the flow has no form start; the result goes to nobody');
    }
  },
  compile(_definitions, ctx) {
    const hub = hubOf(ctx);
    const runtime: EventDefinitionRuntime = {
      throwEvent(def, event, token: Token) {
        const handle = token.msg[REPLY_KEY];
        if (typeof handle !== 'string' || !hub) return;
        const r = resultOf(def);
        hub.reply(handle, {
          value: valueOf(token.msg.payload), title: r.title || event.name || undefined, ...(r.fields.length ? { fields: r.fields } : {}),
          element: event.id ?? undefined,
        });
      },
    };
    return runtime;
  },
};

/** The root of the model of an object. */
function topOf(o: EObject): EObject {
  let x = o;
  while (x.eContainer()) x = x.eContainer()!;
  return x;
}

class PageRuntime implements ElementRuntime {
  private readonly handles = new Map<EObject, PageHandle>();
  constructor(private readonly ctx: DeploymentContext, private readonly elements: EObject[], private readonly hub?: FormsHub) {}

  async start(): Promise<void> {
    if (!this.hub) return;
    for (const e of this.elements) {
      const p = pageOf(e);
      if (p.classKey) await this.hub.ensureClass(p.classKey);
      const cls = p.classKey ? pageClassOf(e, (k) => this.hub!.classes(k)) : undefined;
      this.handles.set(e, this.hub.registerPage({
        deployment: this.ctx.name, element: idOf(e), ...(nameOf(e) ? { name: nameOf(e)! } : {}),
        title: p.title || nameOf(e) || idOf(e), ...(p.classKey ? { classKey: p.classKey } : {}),
        fields: cls ? p.fields.filter((f) => !!cls.getEStructuralFeature(f)) : p.fields, keep: p.keep, size: p.size, packages: p.classKey ? [nsOfKey(p.classKey)] : [],
      }));
    }
  }

  arrive(e: EObject, _flow: unknown, token: Token): void {
    this.handles.get(e)?.push({ at: this.ctx.clock.now(), instanceId: token.msg.instanceId, value: valueOf(token.msg.payload) });
    this.ctx.fire(this.ctx.outgoing(e), token);
  }

  stop(): void {
    for (const h of this.handles.values()) h.close();
    this.handles.clear();
  }
}

export const pageHandler: ElementHandler = {
  classKey: PAGE_KEY,
  validate(n, ctx: ValidationContext) {
    checkPage(n, { error: (t) => ctx.error(n, t), warning: (t) => ctx.warning(n, t) });
  },
  compile: (elements, ctx) => new PageRuntime(ctx, elements, hubOf(ctx)),
  // the token goes on unchanged: the type of its input
  outputType: (_n, _f, input) => input(),
};

export const formsBundle: EngineBundle = {
  id: '@ddsr-flow/engine-forms',
  version: '0.0.0',
  register(sink) {
    for (const h of [formStartHandler, formResultHandler, pageHandler]) sink.register(SERVICE.handler, h);
  },
};

/** The kind of an element (re-export for the editor part). */
export { kind };
