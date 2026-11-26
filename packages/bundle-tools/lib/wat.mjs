// A small WAT assembler for the subset the example WASM bundles use (dev/bundle-repo/wasm: threshold,
// sneaky). Copied from the prototype ~/dev2/ddsr-bundles/tools/wat.ts (types removed): this machine
// has no wabt, and the bundle tools need no new dependency for two hand-written modules.
//
// Supported: (module (import "m" "n" (func $f (param..) (result..))) (memory (export "x") min max?)
// (global $g (mut i32) (i32.const n)) (func $f (export "x")? (param $p t)* (result t)? (local $l t)* instr*)
// (export "x" (func $f)) (data (i32.const off) "bytes"...)). Instructions are flat (no folded form);
// block/loop/if take an optional label and (result t); br/br_if take a depth or a label.

const VALTYPE = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };

const OPS = {
  unreachable: 0x00, nop: 0x01, block: 0x02, loop: 0x03, if: 0x04, else: 0x05, end: 0x0b, br: 0x0c, br_if: 0x0d,
  return: 0x0f, call: 0x10, drop: 0x1a, select: 0x1b,
  'local.get': 0x20, 'local.set': 0x21, 'local.tee': 0x22, 'global.get': 0x23, 'global.set': 0x24,
  'i32.load': 0x28, 'f64.load': 0x2b, 'i32.load8_u': 0x2d, 'i32.store': 0x36, 'f64.store': 0x39, 'i32.store8': 0x3a,
  'memory.size': 0x3f, 'memory.grow': 0x40,
  'i32.const': 0x41, 'i64.const': 0x42, 'f64.const': 0x44,
  'i32.eqz': 0x45, 'i32.eq': 0x46, 'i32.ne': 0x47, 'i32.lt_s': 0x48, 'i32.lt_u': 0x49, 'i32.gt_s': 0x4a,
  'i32.gt_u': 0x4b, 'i32.le_s': 0x4c, 'i32.ge_s': 0x4e,
  'f64.eq': 0x61, 'f64.ne': 0x62, 'f64.lt': 0x63, 'f64.gt': 0x64, 'f64.le': 0x65, 'f64.ge': 0x66,
  'i32.add': 0x6a, 'i32.sub': 0x6b, 'i32.mul': 0x6c, 'i32.and': 0x71, 'i32.or': 0x72,
  'f64.add': 0xa0, 'f64.sub': 0xa1, 'f64.mul': 0xa2, 'f64.div': 0xa3,
  'i32.trunc_f64_s': 0xaa, 'f64.convert_i32_s': 0xb7,
};
const MEM_ALIGN = {
  'i32.load': 2, 'f64.load': 3, 'i32.load8_u': 0, 'i32.store': 2, 'f64.store': 3, 'i32.store8': 0,
};

function tokenize(src) {
  let i = 0;
  const stack = [[]];
  const enc = new TextEncoder();
  while (i < src.length) {
    const c = src[i];
    if (c === ';' && src[i + 1] === ';') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '(' && src[i + 1] === ';') { const e = src.indexOf(';)', i); i = e < 0 ? src.length : e + 2; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(') { stack.push([]); i++; continue; }
    if (c === ')') {
      const list = stack.pop();
      if (!stack.length) throw new Error(`unbalanced) at ${i}`);
      stack[stack.length - 1].push({ k: 'list', v: list });
      i++;
      continue;
    }
    if (c === '"') {
      const bytes = [];
      i++;
      while (src[i] !== '"') {
        if (i >= src.length) throw new Error('unterminated string');
        if (src[i] === '\\') {
          const n = src[i + 1];
          const simple = { n: 10, t: 9, r: 13, '"': 34, "'": 39, '\\': 92 };
          if (n in simple) { bytes.push(simple[n]); i += 2; continue; }
          bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
          i += 3;
          continue;
        }
        const cp = src.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        bytes.push(...enc.encode(ch));
        i += ch.length;
      }
      i++;
      stack[stack.length - 1].push({ k: 'str', v: Uint8Array.from(bytes) });
      continue;
    }
    let j = i;
    while (j < src.length && !/[\s()"]/.test(src[j])) j++;
    stack[stack.length - 1].push({ k: 'atom', v: src.slice(i, j) });
    i = j;
  }
  if (stack.length !== 1) throw new Error('unbalanced (');
  const top = stack[0].filter((n) => n.k === 'list');
  if (top.length !== 1) throw new Error('expected one (module...)');
  return top[0];
}

function u32(n) {
  const out = [];
  do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n);
  return out;
}
function s32(n) {
  const out = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}
function s64(v) {
  const out = [];
  for (;;) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if ((v === 0n && !(b & 0x40)) || (v === -1n && b & 0x40)) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}
function f64(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n, true);
  return [...b];
}
function name(s) {
  const b = typeof s === 'string' ? new TextEncoder().encode(s) : s;
  return [...u32(b.length), ...b];
}
function vec(items) {
  return [...u32(items.length), ...items.flat()];
}
function section(id, body) {
  return body.length ? [id, ...u32(body.length), ...body] : [];
}

const atom = (n) => (n && n.k === 'atom' ? n.v : undefined);
const head = (n) => (n.k === 'list' ? atom(n.v[0]) : undefined);

/** Parses (param..)/(result..) lists; returns the signature and the names of named params. */
function signature(nodes) {
  const sig = { params: [], results: [] };
  const paramNames = [];
  for (const n of nodes) {
    if (n.k !== 'list') continue;
    const h = head(n);
    const rest = n.v.slice(1).map(atom);
    if (h === 'param') {
      if (rest[0]?.startsWith('$')) { paramNames.push(rest[0]); sig.params.push(rest[1]); }
      else for (const t of rest) { paramNames.push(undefined); sig.params.push(t); }
    } else if (h === 'result') sig.results.push(...rest);
  }
  return { sig, paramNames };
}

function num(text) {
  return text.startsWith('0x') || text.startsWith('-0x') ? parseInt(text, 16) : Number(text.replace(/_/g, ''));
}

export function assemble(src) {
  const mod = tokenize(src);
  if (mod.k !== 'list' || head(mod) !== 'module') throw new Error('expected (module...)');
  const fields = mod.v.slice(1).filter((n) => n.k === 'list');

  const types = [];
  const typeIndex = (s) => {
    const key = JSON.stringify(s);
    let i = types.findIndex((t) => JSON.stringify(t) === key);
    if (i < 0) { types.push(s); i = types.length - 1; }
    return i;
  };
  const funcNames = new Map();
  const globalNames = new Map();
  const imports = [];
  const exports = [];
  const funcs = [];
  const globals = [];
  const datas = [];
  let memory;
  let funcCount = 0;

  // Pass 1: imports (they take the first function indices), then the defined functions.
  for (const f of fields) {
    if (head(f) !== 'import') continue;
    const [, m, n, desc] = f.v;
    if (m.k !== 'str' || n.k !== 'str' || desc?.k !== 'list' || head(desc) !== 'func') throw new Error('only function imports');
    const id = atom(desc.v[1]);
    const { sig } = signature(desc.v);
    if (id?.startsWith('$')) funcNames.set(id, funcCount);
    funcCount++;
    imports.push([...name(m.v), ...name(n.v), 0x00, ...u32(typeIndex(sig))]);
  }
  for (const f of fields) {
    if (head(f) !== 'func') continue;
    const id = atom(f.v[1]);
    if (id?.startsWith('$')) funcNames.set(id, funcCount);
    const { sig, paramNames } = signature(f.v);
    for (const n of f.v) {
      if (n.k === 'list' && head(n) === 'export') {
        const e = n.v[1];
        if (e.k === 'str') exports.push([...name(e.v), 0x00, ...u32(funcCount)]);
      }
    }
    funcs.push({ node: f.v, sig, paramNames });
    funcCount++;
  }
  for (const f of fields) {
    const h = head(f);
    if (h === 'memory') {
      const nums = [];
      for (const n of f.v.slice(1)) {
        if (n.k === 'list' && head(n) === 'export' && n.v[1].k === 'str') exports.push([...name(n.v[1].v), 0x02, 0x00]);
        else if (n.k === 'atom') nums.push(num(n.v));
      }
      memory = nums.length > 1 ? [0x01, ...u32(nums[0]), ...u32(nums[1])] : [0x00, ...u32(nums[0])];
    } else if (h === 'global') {
      let k = 1;
      const id = atom(f.v[1]);
      if (id?.startsWith('$')) { globalNames.set(id, globals.length); k = 2; }
      const t = f.v[k];
      const mutable = t.k === 'list' && head(t) === 'mut';
      const vt = mutable ? atom((t).v[1]) : atom(t);
      const init = f.v[k + 1];
      const op = atom(init.v[0]);
      const val = atom(init.v[1]);
      const expr = op === 'f64.const' ? [0x44, ...f64(num(val))] : [OPS[op], ...s32(num(val))];
      globals.push([VALTYPE[vt], mutable ? 1 : 0, ...expr, 0x0b]);
    } else if (h === 'export') {
      const e = f.v[1];
      const d = f.v[2];
      if (e.k === 'str' && head(d) === 'func') exports.push([...name(e.v), 0x00, ...u32(funcNames.get(atom(d.v[1])) )]);
    } else if (h === 'data') {
      const off = f.v[1];
      const bytes = f.v.slice(2).flatMap((n) => (n.k === 'str' ? [...n.v] : []));
      datas.push([0x00, 0x41, ...s32(num(atom(off.v[1]))), 0x0b, ...u32(bytes.length), ...bytes]);
    }
  }

  // Code.
  const bodies = funcs.map(({ node, sig, paramNames }) => {
    const localNames = new Map();
    paramNames.forEach((n, i) => { if (n) localNames.set(n, i); });
    const locals = [];
    const instrs = [];
    for (const n of node.slice(1)) {
      if (n.k === 'list') {
        const h = head(n);
        if (h === 'local') {
          const rest = n.v.slice(1).map(atom);
          if (rest[0]?.startsWith('$')) { localNames.set(rest[0], sig.params.length + locals.length); locals.push(rest[1]); }
          else for (const t of rest) locals.push(t);
          continue;
        }
        if (h === 'param' || h === 'result' || h === 'export') continue;
        instrs.push(n); // a (result t) after block/if
      } else if (n.k === 'atom' && n === node[1] && n.v.startsWith('$')) continue;
      else instrs.push(n);
    }
    const code = [];
    const labels = [];
    const ref = (t, map, what) => {
      if (t.startsWith('$')) {
        const i = map.get(t);
        if (i === undefined) throw new Error(`unknown ${what} ${t}`);
        return i;
      }
      return num(t);
    };
    for (let i = 0; i < instrs.length; i++) {
      const n = instrs[i];
      if (n.k !== 'atom') throw new Error(`unexpected ${JSON.stringify(n).slice(0, 60)}`);
      const op = n.v;
      if (!(op in OPS)) throw new Error(`unknown instruction ${op}`);
      code.push(OPS[op]);
      if (op === 'block' || op === 'loop' || op === 'if') {
        let label;
        if (instrs[i + 1]?.k === 'atom' && (instrs[i + 1]).v.startsWith('$')) label = (instrs[++i]).v;
        const nx = instrs[i + 1];
        if (nx?.k === 'list' && head(nx) === 'result') { code.push(VALTYPE[atom(nx.v[1]) ]); i++; }
        else code.push(0x40);
        labels.push(label);
      } else if (op === 'end') {
        labels.pop();
      } else if (op === 'br' || op === 'br_if') {
        const t = atom(instrs[++i]);
        if (t.startsWith('$')) {
          const at = labels.lastIndexOf(t);
          if (at < 0) throw new Error(`unknown label ${t}`);
          code.push(...u32(labels.length - 1 - at));
        } else code.push(...u32(num(t)));
      } else if (op === 'call') code.push(...u32(ref(atom(instrs[++i]), funcNames, 'function')));
      else if (op.startsWith('local.')) code.push(...u32(ref(atom(instrs[++i]), localNames, 'local')));
      else if (op.startsWith('global.')) code.push(...u32(ref(atom(instrs[++i]), globalNames, 'global')));
      else if (op === 'i32.const') code.push(...s32(num(atom(instrs[++i])) | 0));
      else if (op === 'i64.const') code.push(...s64(BigInt(atom(instrs[++i]))));
      else if (op === 'f64.const') code.push(...f64(num(atom(instrs[++i]))));
      else if (op === 'memory.size' || op === 'memory.grow') code.push(0x00);
      else if (op in MEM_ALIGN) {
        let offset = 0;
        const nx = atom(instrs[i + 1]);
        if (nx?.startsWith('offset=')) { offset = num(nx.slice(7)); i++; }
        code.push(...u32(MEM_ALIGN[op]), ...u32(offset));
      }
    }
    code.push(0x0b);
    // Locals, run-length encoded by type.
    const groups = [];
    for (const t of locals) {
      const last = groups[groups.length - 1];
      if (last && last[1] === VALTYPE[t]) last[0]++;
      else groups.push([1, VALTYPE[t]]);
    }
    const body = [...vec(groups.map(([c, t]) => [...u32(c), t])), ...code];
    return [...u32(body.length), ...body];
  });

  const funcTypes = funcs.map((f) => typeIndex(f.sig));
  const typeSec = vec(types.map((t) => [0x60, ...vec(t.params.map((p) => [VALTYPE[p]])), ...vec(t.results.map((r) => [VALTYPE[r]]))]));
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, types.length ? typeSec : []),
    ...section(2, imports.length ? vec(imports) : []),
    ...section(3, funcs.length ? vec(funcTypes.map((t) => u32(t))) : []),
    ...section(5, memory ? vec([memory]) : []),
    ...section(6, globals.length ? vec(globals) : []),
    ...section(7, exports.length ? vec(exports) : []),
    ...section(10, bodies.length ? vec(bodies) : []),
    ...section(11, datas.length ? vec(datas) : []),
  ]);
}
