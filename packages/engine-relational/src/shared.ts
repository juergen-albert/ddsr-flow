// What the handlers of the bundle relational share (handlers.ts, db-box.ts): the service id of the
// mapping sets, the sources of the bundle, and how a failure goes to the exception output of an
// element. No Node imports.
import type { EObject } from '@emfts/core';
import { FlowFailure, definitionsOf, kind, type CoreHost, type DeploymentContext, type FailurePlace } from '@ddsr-flow/engine';
import type { Databases, PersistenceError } from './database.js';
import type { MaskSource } from './masks.js';

/** The namespace of the flow elements of the bundle (reltasks). */
export const RELTASKS_NS = 'http://eclipse.org/fennec/flow/relational/tasks/1.0';

/** Service id of the source of the mapping sets. */
export const MAPPING_SOURCE = 'flow.relational.mappings';

/** Gives the mapping set (the root EntityMappings) of a location (the attribute mapping of a task). */
export interface MappingSource {
  load(location: string): Promise<EObject> | EObject;
}

/** The sources of the bundle, used when the host has no service of that id. */
export interface RelationalSources {
  mappings?: MappingSource;
  masks?: MaskSource;
  databases?: Databases;
}

/** The error boundary events attached to an element (its exception outputs). */
export function boundaryOf(ctx: DeploymentContext, e: EObject): EObject[] {
  return [...ctx.definitions.eAllContents()].filter((o: EObject) => kind(o) === 'BoundaryEvent'
    && (o as unknown as { attachedToRef?: unknown }).attachedToRef === e
    && definitionsOf(o).some((d) => kind(d) === 'ErrorEventDefinition'));
}

/** A failure of an element: to its error boundary events, else to the exception output of the box the token came out of last. */
export function raiseAt(ctx: DeploymentContext, e: EObject, token: Parameters<CoreHost['raise']>[1], failure: FlowFailure): void {
  const host = ctx as CoreHost;
  const outputs = boundaryOf(ctx, e);
  const place: FailurePlace | undefined = outputs.length ? { node: e as { id?: string }, exceptionOutputs: () => outputs } : undefined;
  host.raise(failure, token, place);
}

/** A PersistenceError as a FlowFailure of kind persistence (the code in details.exception; operation: the port of a DB box). */
export const persistence = (e: EObject, err: PersistenceError, operation?: string): FlowFailure =>
  new FlowFailure('persistence', err.message, { element: (e as unknown as { id?: string }).id, exception: err.code, ...(operation ? { operation } : {}) });
