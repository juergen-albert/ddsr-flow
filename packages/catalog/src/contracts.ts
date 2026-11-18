// ddsr-flow: the contracts of a catalog as a plain structure for display (the editor's contract
// view, a class diagram): operations with signatures and delivery, declared exceptions, which
// implementation offers which operation over which transport, and the data types the
// signatures use — with their attributes, references and supertypes as far as their package
// is known here (the services package is; others stay named only).
import type { EClass, EClassifier, EObject, EPackage, EStructuralFeature } from '@emfts/core';
import { implementationKey, type Catalog } from './catalog.js';
import { all, className, get, text } from './model.js';
import { dataTypeName } from './datatypes.js';

export type Delivery = 'VALUE' | 'PROMISE' | 'STREAM' | 'BROADCAST';
export type TransportKind = 'REST' | 'MESSAGING';

export interface TypeUse {
  /** Display name: a primitive (boolean, string, …) or the simple name of a class or enum. */
  name: string;
  /** Key into CatalogModel.types for classes and enums (nsURI#//Name); absent for primitives. */
  ref?: string;
  many: boolean;
  optional: boolean;
  /** The own name of a data type of a model that stands for a primitive (Uint16 for int): shown, not checked. */
  label?: string;
}
export interface ParameterInfo { name: string; type: TypeUse; description?: string; defaultValue?: string }
export interface OperationInfo {
  name: string;
  description?: string;
  parameters: ParameterInfo[];
  returns?: ParameterInfo;
  delivery: Delivery;
  /** Simple names of the declared exceptions. */
  exceptions: string[];
}
export interface ExceptionInfo { name: string; type?: string; description?: string; code?: number }
export interface ContractInfo {
  name: string;
  version?: string;
  description?: string;
  status?: string;
  tags: string[];
  operations: OperationInfo[];
  exceptions: ExceptionInfo[];
}
export interface ImplementationInfo {
  implementationId: string;
  name?: string;
  provider?: string;
  /** Contract names. */
  contracts: string[];
  /** Operation name -> transports it is offered over (by the flavors of the implementation). */
  offers: Record<string, TransportKind[]>;
}
export interface FeatureInfo { name: string; type: string; ref?: string; many: boolean; containment?: boolean; label?: string }
export interface TypeInfo {
  key: string;
  name: string;
  nsURI: string;
  kind: 'class' | 'enum' | 'datatype';
  /** false: only the name is known (its package is not loaded here). */
  known: boolean;
  abstract?: boolean;
  supertypes: string[];
  attributes: FeatureInfo[];
  references: FeatureInfo[];
  literals: string[];
  /** EOperations of a class (metamodels from a model source; DDSR contracts keep theirs in ContractInfo). */
  operations?: OperationInfo[];
  description?: string;
}
export interface CatalogModel {
  contracts: ContractInfo[];
  implementations: ImplementationInfo[];
  /** Every class or enum a signature uses, and what those refer to (closure within known packages). */
  types: Record<string, TypeInfo>;
}

const PRIMITIVES: Record<string, string> = {
  EString: 'string', EBoolean: 'boolean', EBooleanObject: 'boolean', EInt: 'int', EIntegerObject: 'int',
  ELong: 'long', ELongObject: 'long', EDouble: 'double', EDoubleObject: 'double', EFloat: 'float', EFloatObject: 'float',
  EShort: 'short', EShortObject: 'short', EByte: 'byte', EByteObject: 'byte', EDate: 'date', EBigDecimal: 'decimal', EBigInteger: 'integer', EJavaObject: 'object',
};

const labelOf = (t: { label?: string } | undefined) => (t?.label ? { label: t.label } : {});

function proxyKey(o: EObject): string | undefined {
  const p = o as unknown as { eIsProxy?(): boolean; eProxyURI?(): unknown };
  return p.eIsProxy?.() ? String(p.eProxyURI?.() ?? '') || undefined : undefined;
}

function nameOfKey(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1) || key;
}

function documentation(o: EObject): string | undefined {
  const m = o as unknown as { getEAnnotation?(source: string): { getDetails(): { get(k: string): unknown } } | null };
  const a = m.getEAnnotation?.('http://www.eclipse.org/emf/2002/GenModel');
  const d = a?.getDetails().get('documentation');
  return typeof d === 'string' ? d : undefined;
}

class Types {
  readonly map: Record<string, TypeInfo> = {};

  /** The key of a classifier (registering it and what it refers to), or undefined for a primitive. */
  use(c: EClassifier | EObject | null | undefined): { name: string; ref?: string; label?: string } | undefined {
    if (!c) return undefined;
    const proxied = proxyKey(c as EObject);
    if (proxied) {
      if (!this.map[proxied]) {
        const meta = (c as EObject).eClass().getName();
        this.map[proxied] = {
          key: proxied, name: nameOfKey(proxied), nsURI: proxied.split('#')[0], kind: meta === 'EEnum' ? 'enum' : meta === 'EClass' ? 'class' : 'datatype',
          known: false, supertypes: [], attributes: [], references: [], literals: [],
        };
      }
      return { name: this.map[proxied].name, ref: proxied };
    }
    const cl = c as EClassifier;
    const name = cl.getName() ?? '?';
    const meta = (cl as unknown as EObject).eClass().getName();
    const nsURI = cl.getEPackage()?.getNsURI() ?? '';
    if (meta === 'EDataType' || nsURI === 'http://www.eclipse.org/emf/2002/Ecore') {
      // an own data type (Uint16, instanceClassName java.lang.Integer): the primitive of its Java type
      const primitive = PRIMITIVES[dataTypeName(cl) ?? name];
      return primitive ? { name: primitive, ...(PRIMITIVES[name] ? {} : { label: name }) } : { name };
    }
    const key = `${nsURI}#//${name}`;
    if (!this.map[key]) {
      const info: TypeInfo = {
        key, name, nsURI, kind: meta === 'EEnum' ? 'enum' : 'class', known: true, supertypes: [], attributes: [], references: [], literals: [],
        description: documentation(cl as unknown as EObject),
      };
      this.map[key] = info;
      if (meta === 'EEnum') {
        info.literals = all(cl as unknown as EObject, 'eLiterals').map((l) => (l as unknown as { getName(): string }).getName());
      } else {
        const ec = cl as EClass;
        info.abstract = ec.isAbstract();
        info.supertypes = ec.getESuperTypes().toArray().map((s) => this.use(s)?.ref).filter((k): k is string => !!k);
        const ops = all(ec as unknown as EObject, 'eOperations');
        if (ops.length) {
          info.operations = ops.map((o): OperationInfo => {
            const ret = this.use(get(o, 'eType') as EObject | undefined);
            return {
              name: get(o, 'name') ?? '?', description: documentation(o),
              parameters: all(o, 'eParameters').map((p) => {
                const t = this.use(get(p, 'eType') as EObject | undefined);
                const many = Number(get(p, 'upperBound') ?? 1) === -1;
                return { name: get(p, 'name') ?? '?', type: { name: t?.name ?? '?', ref: t?.ref, many, optional: false, ...labelOf(t) } };
              }),
              returns: ret ? { name: 'return', type: { name: ret.name, ref: ret.ref, many: Number(get(o, 'upperBound') ?? 1) === -1, optional: false, ...labelOf(ret) } } : undefined,
              delivery: 'VALUE', exceptions: all(o, 'eExceptions').map((e) => get(e, 'name') ?? '?'),
            };
          });
        }
        for (const f of ec.getEStructuralFeatures().toArray() as EStructuralFeature[]) {
          const t = this.use(f.getEType());
          const fi: FeatureInfo = { name: f.getName() ?? '?', type: t?.name ?? '?', ref: t?.ref, many: f.isMany(), ...labelOf(t) };
          if (f.eClass().getName() === 'EReference') {
            fi.containment = (f as unknown as { isContainment(): boolean }).isContainment();
            info.references.push(fi);
          } else {
            info.attributes.push(fi);
          }
        }
      }
    }
    return { name, ref: key };
  }
}

function typeOf(types: Types, p: EObject): TypeUse {
  const upper = Number(get(p, 'upperBound') ?? 1);
  const many = upper === -1 || upper > 1;
  const optional = !!get(p, 'optional') || Number(get(p, 'lowerBound') ?? 1) === 0 && get(p, 'lowerBound') !== undefined;
  const used = types.use(get(p, 'eType'));
  return { name: used?.name ?? (get(p, 'type') as string | undefined) ?? 'void', ref: used?.ref, many, optional, ...labelOf(used) };
}

function parameter(types: Types, p: EObject): ParameterInfo {
  return {
    name: get(p, 'name') ?? '?', type: typeOf(types, p),
    description: get(p, 'description') || undefined, defaultValue: get(p, 'defaultValue') || undefined,
  };
}

function exceptionInfo(e: EObject): ExceptionInfo {
  const code = all(e, 'properties').find((p) => get(p, 'name') === 'code');
  return {
    name: get(e, 'name') ?? '?', type: get(e, 'type') || undefined, description: get(e, 'description') || undefined,
    code: code ? Number(get(code, 'value')) : undefined,
  };
}

function transportOf(flavor: EObject): TransportKind | undefined {
  const c = className(flavor);
  if (c.startsWith('Rest')) return 'REST';
  if (c.startsWith('Messaging')) return 'MESSAGING';
  return undefined;
}

/**
 * The classes of metamodels (EPackages from a model source: Model Atlas, upload), for display:
 * every classifier of the packages and their subpackages, plus what they refer to. No contracts.
 */
export function packagesModel(packages: EPackage[]): CatalogModel {
  const types = new Types();
  const visit = (p: EPackage) => {
    for (const c of p.getEClassifiers().toArray()) types.use(c as EClassifier);
    for (const sub of all(p as unknown as EObject, 'eSubpackages')) visit(sub as unknown as EPackage);
  };
  packages.forEach(visit);
  return { contracts: [], implementations: [], types: types.map };
}

/** The catalog's contracts, implementations and used data types, for display. */
export function catalogModel(catalog: Catalog): CatalogModel {
  const types = new Types();
  const contracts = catalog.contracts.map((c): ContractInfo => ({
    name: get(c, 'name') ?? '?',
    version: get(c, 'version') || undefined,
    description: get(c, 'description') || undefined,
    status: text(get(c, 'status')) || undefined,
    tags: all<string>(c, 'tags'),
    exceptions: all(c, 'exceptions').map(exceptionInfo),
    operations: all(c, 'operations').map((o): OperationInfo => {
      const ret = get(o, 'returnValue') as EObject | undefined;
      return {
        name: get(o, 'name') ?? '?',
        description: get(o, 'description') || undefined,
        parameters: all(o, 'parameters').map((p) => parameter(types, p)),
        returns: ret ? parameter(types, ret) : undefined,
        delivery: (text(get(ret, 'delivery')) || 'VALUE') as Delivery,
        exceptions: all(o, 'exceptions').map((e) => get(e, 'name') as string),
      };
    }),
  }));
  const implementations = catalog.implementations.map((i): ImplementationInfo => {
    const offers: Record<string, TransportKind[]> = {};
    for (const flavor of all(i, 'flavors')) {
      const kind = transportOf(flavor);
      if (!kind) continue;
      for (const of of all(flavor, 'operationFlavors')) {
        const op = get(get(of, 'operation'), 'name') ?? get(of, 'name');
        if (!op) continue;
        const list = (offers[op] ??= []);
        if (!list.includes(kind)) list.push(kind);
      }
    }
    const provider = i.eContainer();
    return {
      implementationId: implementationKey(i),
      name: get(i, 'name') || undefined,
      provider: provider && className(provider) === 'ServiceProvider' ? get(provider, 'name') : undefined,
      contracts: all(i, 'serviceInterfaces').map((c) => get(c, 'name') as string),
      offers,
    };
  });
  return { contracts, implementations, types: types.map };
}
