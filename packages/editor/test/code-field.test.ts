// The expression field (CodeField.vue, CodeMirror 6): the OCL tokens (highlighting), the completion
// from the model (variables for each language and role, the features of a type along a path, the
// collection operations after ->, instance ids, tag paths), the lint (unknown features, JavaScript
// syntax, the messages of the OCL language server and the change of their positions), and when the
// field writes into the model. Without a browser.
import { beforeAll, describe, expect, it } from 'vitest';
import { EPackageRegistry, EResourceSetImpl, registerEcorePackage, type EClass, type EObject, type EPackage } from '@emfts/core';
import type { FilterTask, FlowElementsContainer } from '@ddsr-flow/model';
import { loadXmi } from '@ddsr-flow/catalog';
import { StringStream } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { FlowDocument } from '../src/document.js';
import { connect, place } from '../src/ops.js';
import { allItems } from './bundles-setup';
import { expressionInputType, text, type WireType } from '../src/types.js';
import { setNewClass } from '../../engine-operators/src/editor/new.js';
import {
  classifierMembers, codeLanguage, completeAt, inStringOrComment, oclTokens, unknownFeatures, variablesOf, type CodeContext,
} from '../src/code/completion.js';
import { oclStreamParser, type OclState } from '../src/code/ocl-language.js';
import { jsSyntaxError, problemsOf } from '../src/code/diagnostics.js';
import { OCL_HEAD, diagnosticMessage, oclMessageMapping, serverText, shiftPositions, shimOcl } from '../src/code/ocl-server-text.js';
import { commitValue, externalValue } from '../src/code/field-value.js';
import { baseExtensions, languageSupport, modelCompletion } from '../src/code/extensions.js';

const NS = 'urn:test:code-field:1.0';
const ECORE = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="rooms" nsURI="${NS}" nsPrefix="rooms">
  <eClassifiers xsi:type="ecore:EClass" name="Room">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="name" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="temperatures" upperBound="-1" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EDouble"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="occupancy" eType="#//Occupancy" containment="true"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Occupancy">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="count" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="present" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EBoolean">
      <eAnnotations source="http://www.eclipse.org/emf/2002/GenModel">
        <details key="documentation" value="Someone is in the room."/>
      </eAnnotations>
    </eStructuralFeatures>
  </eClassifiers>
</ecore:EPackage>`;

let room: EClass;
let roomType: WireType;
beforeAll(() => {
  registerEcorePackage();
  const pkg = loadXmi(new EResourceSetImpl(), `${NS}.ecore`, ECORE).getContents().get(0) as unknown as EPackage;
  EPackageRegistry.INSTANCE.set(NS, pkg);
  room = pkg.getEClassifier('Room') as EClass;
  roomType = { kind: 'value', name: 'Room', many: false, classifier: room as unknown as EObject };
});

const names = (list: Array<{ name: string }> | undefined) => (list ?? []).map((m) => m.name);
/** The completion at the | in the text. */
function complete(language: string, textWithCursor: string, ctx: CodeContext = {}) {
  const pos = textWithCursor.indexOf('|');
  const text = textWithCursor.replace('|', '');
  return completeAt(codeLanguage(language), text, pos, ctx);
}

describe('OCL tokens (highlighting with the terminals of the grammar)', () => {
  function tokens(line: string): Array<[string, string | null]> {
    const state: OclState = oclStreamParser.startState!(2);
    const stream = new StringStream(line, 2, 2);
    const out: Array<[string, string | null]> = [];
    while (!stream.eol()) {
      const style = oclStreamParser.token(stream, state);
      if (style) out.push([stream.current(), style]);
      stream.start = stream.pos;
    }
    return out;
  }

  it('keywords, self, operators, strings, numbers, comments', () => {
    expect(tokens("if self.count >= 2 and not x then 'a' else null endif -- note")).toEqual([
      ['if', 'keyword'], ['self', 'self'], ['.', 'operator'], ['count', 'propertyName'], ['>=', 'operator'], ['2', 'number'],
      ['and', 'operatorKeyword'], ['not', 'operatorKeyword'], ['x', 'variableName'], ['then', 'keyword'], ["'a'", 'string'],
      ['else', 'keyword'], ['null', 'atom'], ['endif', 'keyword'], ['-- note', 'comment'],
    ]);
  });

  it('a name after -> is a collection operation; <> and the literals of a collection', () => {
    expect(tokens('self.temperatures->select(t | t <> 2.5)->size()')).toEqual([
      ['self', 'self'], ['.', 'operator'], ['temperatures', 'propertyName'], ['->', 'operator'], ['select', 'variableName.function'],
      ['(', 'punctuation'], ['t', 'variableName'], ['|', 'punctuation'], ['t', 'variableName'], ['<>', 'operator'], ['2.5', 'number'],
      [')', 'punctuation'], ['->', 'operator'], ['size', 'variableName.function'], ['(', 'punctuation'], [')', 'punctuation'],
    ]);
    expect(tokens('Set{true, invalid}')).toEqual([['Set', 'typeName'], ['{', 'punctuation'], ['true', 'atom'], [',', 'punctuation'], ['invalid', 'atom'], ['}', 'punctuation']]);
  });

  it('a block comment over two lines', () => {
    const state: OclState = oclStreamParser.startState!(2);
    const first = new StringStream('a /* one', 2, 2);
    oclStreamParser.token(first, state); first.start = first.pos;
    oclStreamParser.token(first, state); first.start = first.pos;
    expect(oclStreamParser.token(first, state)).toBe('comment');
    expect(state.comment).toBe(true);
    const second = new StringStream('two */ b', 2, 2);
    expect(oclStreamParser.token(second, state)).toBe('comment');
    expect(second.current()).toBe('two */');
    expect(state.comment).toBe(false);
  });

  it('the tokens for the lint and the place of the cursor: strings and comments', () => {
    expect(oclTokens("self.a = 'x.y' -- c").filter((t) => t.kind !== 'space').map((t) => t.kind)).toEqual(['name', 'dot', 'name', 'other', 'string', 'comment']);
    expect(inStringOrComment('ocl', "self.name = 'abc")).toBe(true);
    expect(inStringOrComment('ocl', "self.name = 'abc' and ")).toBe(false);
    expect(inStringOrComment('ocl', 'self -- note')).toBe(true);
    expect(inStringOrComment('js', 'payload === "a.')).toBe(true);
    expect(inStringOrComment('js', 'payload // x')).toBe(true);
    expect(inStringOrComment('js', 'payload.')).toBe(false);
  });
});

describe('the language of a field', () => {
  it('from a URI (empty: OCL) or a value language', () => {
    expect(codeLanguage(undefined)).toBe('ocl');
    expect(codeLanguage('')).toBe('ocl');
    expect(codeLanguage('http://www.omg.org/spec/OCL')).toBe('ocl');
    expect(codeLanguage('http://ecma-international.org/ecma-262')).toBe('js');
    expect(codeLanguage('js')).toBe('js');
    expect(codeLanguage('http://eclipse.org/fennec/flow/glob')).toBe('glob');
    expect(codeLanguage('http://eclipse.org/fennec/flow/tag')).toBe('tag');
    expect(codeLanguage('literal')).toBe('literal');
    expect(codeLanguage('urn:other')).toBe('text');
  });
});

describe('variables for each language and role', () => {
  it('OCL: self, msg, previous, now, instance; a selector: self = the instance data (and its fields without self); a trigger: now', () => {
    expect(names(variablesOf('ocl'))).toEqual(['self', 'msg', 'previous', 'now', 'instance']);
    expect(names(variablesOf('ocl', { role: 'selector' }))).toEqual(['self', 'id', 'name', 'implementationId', 'label', 'provider', 'contracts', 'properties', 'tags']);
    expect(names(variablesOf('ocl', { role: 'trigger' }))).toEqual(['now']);
  });

  it('JavaScript: msg, payload, instance; a selector: self and instance; a trigger: none', () => {
    expect(names(variablesOf('js'))).toEqual(['msg', 'payload', 'instance']);
    expect(names(variablesOf('js', { role: 'selector' }))).toEqual(['self', 'instance']);
    expect(names(variablesOf('js', { role: 'trigger' }))).toEqual([]);
  });

  it('msg: a guard also has msg.state; now has the fields of packages/ocl nowOf', () => {
    const msg = (role?: CodeContext['role']) => names(variablesOf('js', { role }).find((v) => v.name === 'msg')!.members!());
    expect(msg()).toEqual(['payload', 'previous', 'instance', 'instanceId']);
    expect(msg('guard')).toEqual(['payload', 'previous', 'instance', 'instanceId', 'state']);
    expect(names(complete('ocl', 'now.|')?.items)).toEqual(['hour', 'minute', 'second', 'dayOfWeek', 'isWeekend', 'date', 'timeOfDay', 'epochMillis']);
  });

  it('a panel can add variables', () => {
    expect(names(variablesOf('js', { variables: [{ name: 'node', kind: 'variable' }] }))).toEqual(['msg', 'payload', 'instance', 'node']);
  });
});

describe('completion from the model', () => {
  it('the features of a class: name, type as detail, documentation', () => {
    expect(classifierMembers(room as unknown as EObject).map((m) => [m.name, m.detail])).toEqual([
      ['name', 'EString'], ['temperatures', 'EDouble[*]'], ['occupancy', 'Occupancy'],
    ]);
    const occupancy = classifierMembers(room as unknown as EObject).find((m) => m.name === 'occupancy')!;
    expect(occupancy.members!().map((m) => [m.name, m.detail, m.info])).toEqual([['count', 'EInt', undefined], ['present', 'EBoolean', 'Someone is in the room.']]);
  });

  it('OCL: after self. the features of the type that arrives; along a path; the word typed so far is replaced', () => {
    const ctx: CodeContext = { input: roomType };
    expect(names(complete('ocl', 'self.|', ctx)?.items)).toEqual(['name', 'temperatures', 'occupancy']);
    expect(names(complete('ocl', 'self.occupancy.|', ctx)?.items)).toEqual(['count', 'present']);
    const at = complete('ocl', 'self.occupancy.pre|', ctx)!;
    expect(at.from).toBe('self.occupancy.'.length);
    expect(names(complete('ocl', 'msg.payload.occupancy.|', ctx)?.items)).toEqual(['count', 'present']);
    expect(names(complete('ocl', 'previous.|', ctx)?.items)).toEqual(['name', 'temperatures', 'occupancy']);
    // implicit self: a feature name at the start of a path
    expect(names(complete('ocl', 'occupancy.|', ctx)?.items)).toEqual(['count', 'present']);
    // an unknown type, an unknown name, a call: nothing
    expect(complete('ocl', 'self.|')).toBeNull();
    expect(complete('ocl', 'self.nothing.|', ctx)).toBeNull();
    expect(complete('ocl', 'self->first().|', ctx)).toBeNull();
    expect(complete('ocl', "self.name = 'a.|", ctx)).toBeNull();
  });

  it('OCL: after -> the collection operations; else the variables', () => {
    const arrow = complete('ocl', 'self.temperatures->s|', { input: roomType })!;
    expect(arrow.kind).toBe('arrow');
    expect(arrow.from).toBe('self.temperatures->'.length);
    expect(names(arrow.items)).toEqual(expect.arrayContaining(['select', 'reject', 'collect', 'exists', 'forAll', 'any', 'size', 'isEmpty', 'notEmpty', 'includes', 'excludes', 'sum', 'first', 'last', 'asSet', 'asSequence']));
    const word = complete('ocl', 'self.name = \'x\' and pr|')!;
    expect(word.kind).toBe('word');
    expect(word.from).toBe("self.name = 'x' and ".length);
    expect(names(word.items)).toContain('previous');
  });

  it('JavaScript: after payload. the features; msg.payload, optional chaining, instance data', () => {
    const ctx: CodeContext = { input: roomType };
    expect(names(complete('js', 'payload.|', ctx)?.items)).toEqual(['name', 'temperatures', 'occupancy']);
    expect(names(complete('js', 'payload?.occupancy?.|', ctx)?.items)).toEqual(['count', 'present']);
    expect(names(complete('js', 'msg.payload.occupancy.c|', ctx)?.items)).toEqual(['count', 'present']);
    expect(names(complete('js', 'msg.|', ctx)?.items)).toEqual(['payload', 'previous', 'instance', 'instanceId']);
    expect(names(complete('js', 'instance.|', ctx)?.items)).toEqual(['id', 'name', 'implementationId', 'label', 'provider', 'contracts', 'properties', 'tags']);
    expect(names(complete('js', 'self.|', { role: 'selector' })?.items)).toContain('implementationId');
    expect(complete('js', 'self.|', ctx)).toBeNull();
  });

  it('Glob: the instance ids of the panel; Tag: the tag paths, after a comma', () => {
    const ctx: CodeContext = { ids: () => ['vplug:2', 'vplug:1', 'vplug:1'], tags: () => ['haus/eg', 'garten'] };
    const glob = complete('glob', 'vplug:1, vp|', ctx)!;
    expect(glob.from).toBe('vplug:1, '.length);
    expect(names(glob.items)).toEqual(['vplug:1', 'vplug:2']);
    const tag = complete('tag', 'haus/eg, ga|', ctx)!;
    expect(tag.from).toBe('haus/eg, '.length);
    expect(names(tag.items)).toEqual(['garten', 'haus/eg']);
    expect(complete('literal', 'tr|')).toBeNull();
  });

  it('as a CodeMirror source: a dot opens the list, an empty place only on request', () => {
    const source = modelCompletion({ language: () => 'ocl', context: () => ({ input: roomType }) });
    const at = (doc: string, explicit = false) => {
      const state = EditorState.create({ doc, extensions: [languageSupport('ocl')] });
      return source(new CompletionContext(state, doc.length, explicit)) as { from: number; options: Array<{ label: string; detail?: string; type?: string }> } | null;
    };
    const r = at('self.occupancy.')!;
    expect(r.options.map((o) => [o.label, o.detail, o.type])).toEqual([['count', 'EInt', 'property'], ['present', 'EBoolean', 'property']]);
    expect(at('self = ')).toBeNull();
    expect(at('self = ', true)!.options.map((o) => o.label)).toContain('msg');
  });

  it('the field gives the same source object each time (the completion knows its sources by identity; else the list stays pending)', () => {
    const state = EditorState.create({ doc: 'now.', extensions: [baseExtensions({ language: () => 'ocl', context: () => ({}) }, { multiline: false, commit: () => {} })] });
    const a = state.languageDataAt<unknown>('autocomplete', 4);
    const b = state.languageDataAt<unknown>('autocomplete', 4);
    expect(a).toHaveLength(1);
    expect(a[0]).toBe(b[0]);
  });
});

describe('the type that arrives at an expression', () => {
  it('a filter after a new node of class Room: its condition sees Room', () => {
    const doc = FlowDocument.create('code');
    const p = doc.processes()[0] as unknown as FlowElementsContainer;
    const item = (key: string) => allItems().find((i) => i.key === key)!;
    const make = place(p, item('new').create(doc), 40, 60);
    setNewClass(make, `class:${NS}#//Room`);
    const filter = place(p, item('filter').create(doc), 300, 60) as unknown as FilterTask;
    connect(doc, make, filter as never);
    const t = expressionInputType(filter.condition as unknown as EObject);
    expect(text(t)).toBe('Room');
    expect(names(completeAt('ocl', 'self.', 5, { input: t })?.items)).toEqual(['name', 'temperatures', 'occupancy']);
  });
});

describe('lint', () => {
  it('OCL: an unknown feature on a path from a variable of a known type is a warning; other names are not checked', () => {
    const ctx: CodeContext = { input: roomType };
    const text = 'self.occupancy.cout > 0 and self.nme <> \'\' and msg.payload.occupancy.count > 1';
    expect(unknownFeatures(text, ctx).map((p) => [text.slice(p.from, p.to), p.severity, p.message])).toEqual([
      ['cout', 'warning', '"cout" is not a feature of Occupancy'],
      ['nme', 'warning', '"nme" is not a feature of Room'],
    ]);
    // an operation call, an iterator variable, a type that is not known, msg (open): no warning
    expect(unknownFeatures('self.name.size() > 0 and self.temperatures->exists(t | t.foo)', ctx)).toEqual([]);
    expect(unknownFeatures('self.whatever and msg.topic = 1')).toEqual([]);
    expect(unknownFeatures('now.hours > 2').map((p) => p.message)).toEqual(['"hours" is not a feature of now']);
    expect(unknownFeatures("properties.x = 1 and self.lable = 'a'", { role: 'selector' }).map((p) => p.message)).toEqual(['"lable" is not a feature of instance']);
  });

  it('JavaScript: the syntax check of the engine (an expression or a function body), at the error node of the parse tree', () => {
    expect(jsSyntaxError('payload > 2')).toBeUndefined();
    expect(jsSyntaxError('if (payload) { return 1; } return 2;')).toBeUndefined();
    expect(jsSyntaxError('')).toBeUndefined();
    expect(jsSyntaxError('payload >')).toMatch(/^JavaScript: /);
    const state = EditorState.create({ doc: 'payload > (2', extensions: [languageSupport('js')] });
    const [d] = problemsOf(state, 'js', {});
    expect(d.severity).toBe('error');
    expect(d.message).toMatch(/^JavaScript: /);
    expect(d.from).toBeGreaterThan(0);
  });

  it('the parse errors of the OCL server in short words', () => {
    expect(diagnosticMessage("Expecting: one of these possible Token sequences:\n  1. [-]\n  2. [(]\nbut found: ''")).toBe('Syntax error: the expression is not complete');
    expect(diagnosticMessage('Expecting token of type \')\' but found `then`.')).toBe('Syntax error: unexpected "then"');
    expect(diagnosticMessage('unexpected character: ->@<- at offset: 29, skipped 1 characters.')).toBe('Syntax error: unexpected character "@"');
    expect(diagnosticMessage('Could not resolve reference')).toBe('Could not resolve reference');
  });
});

describe('the messages between the field and the OCL language server', () => {
  it('the text gets the head line; the shims of packages/ocl keep the length', () => {
    expect(shimOcl('now().hour > 2 and self.a@pre <> self.a')).toBe('now  .hour > 2 and self.a     <> self.a');
    expect(shimOcl('now ( ).hour').length).toBe('now ( ).hour'.length);
    expect(serverText('self > 1')).toBe(`${OCL_HEAD}self > 1`);
    expect(OCL_HEAD.split('\n')).toHaveLength(2);
  });

  it('positions: one line down to the server, one line up from it; on the head line: the start', () => {
    expect(shiftPositions({ range: { start: { line: 0, character: 4 }, end: { line: 1, character: 2 } } }, 1))
      .toEqual({ range: { start: { line: 1, character: 4 }, end: { line: 2, character: 2 } } });
    expect(shiftPositions([{ line: 0, character: 9 }, { line: 2, character: 1 }], -1)).toEqual([{ line: 0, character: 0 }, { line: 1, character: 1 }]);
  });

  it('initialize: the client syncs the full text; open and change carry the head line; diagnostics come back to the lines of the field', () => {
    const m = oclMessageMapping();
    m.toServer({ id: 0, method: 'initialize', params: { capabilities: {} } });
    const init = m.fromServer({ id: 0, result: { capabilities: { textDocumentSync: { openClose: true, change: 2 } } } });
    expect(init.result.capabilities.textDocumentSync).toEqual({ openClose: true, change: 1 });
    expect(m.fromServer({ id: 0, result: { capabilities: { textDocumentSync: 2 } } }).result.capabilities.textDocumentSync).toBe(1);
    const open = m.toServer({ method: 'textDocument/didOpen', params: { textDocument: { uri: 'file:///a.ocl', languageId: 'ocl', version: 0, text: 'now() > 1' } } });
    expect(open.params.textDocument.text).toBe(`${OCL_HEAD}now   > 1`);
    const change = m.toServer({ method: 'textDocument/didChange', params: { textDocument: { uri: 'file:///a.ocl', version: 1 }, contentChanges: [{ text: 'self >' }] } });
    expect(change.params.contentChanges).toEqual([{ text: `${OCL_HEAD}self >` }]);
    const completion = m.toServer({ id: 3, method: 'textDocument/completion', params: { textDocument: { uri: 'file:///a.ocl' }, position: { line: 0, character: 6 } } });
    expect(completion.params.position).toEqual({ line: 1, character: 6 });
    const diags = m.fromServer({ method: 'textDocument/publishDiagnostics', params: { uri: 'file:///a.ocl', diagnostics: [{ range: { start: { line: 1, character: 6 }, end: { line: 1, character: 6 } }, message: 'x' }] } });
    expect(diags.params.diagnostics[0].range.start).toEqual({ line: 0, character: 6 });
  });
});

describe('when the field writes into the model', () => {
  it('at a commit (blur, Enter) only a changed text; Enter and the blur after it write once', () => {
    expect(commitValue('self > 1', 'self > 1')).toBeUndefined();
    expect(commitValue('self > 2', 'self > 1')).toBe('self > 2');
    let shown = 'a';
    const writes: string[] = [];
    for (const text of ['ab', 'ab']) {
      const v = commitValue(text, shown);
      if (v !== undefined) { shown = v; writes.push(v); }
    }
    expect(writes).toEqual(['ab']);
  });

  it('a change of the model (undo, another panel) shows in the field, but not over an edit that is not committed', () => {
    expect(externalValue('a', 'a', 'a', false)).toBeUndefined();
    expect(externalValue('a', 'a', 'b', false)).toBe('b');
    expect(externalValue('a', 'a', 'b', true)).toBe('b');
    expect(externalValue('a-edited', 'a', 'b', true)).toBeUndefined();
    expect(externalValue('a-edited', 'a', 'b', false)).toBe('b');
  });
});
