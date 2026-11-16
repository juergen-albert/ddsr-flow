# Ticket-Entwürfe für die OCL-Pakete (`eclipse-fennec/ocl.engine`, `ocl.langium`, `ocl.model`)

Stand 2026-11-16, gefunden in Phase 2 mit `@emfts/ocl.engine 0.0.1-next.3`,
`@emfts/ocl.langium 0.0.1-next.3`, `@emfts/ocl.model 0.0.1-next.4`. Noch **nicht** angelegt.
Umgehung in ddsr-flow: `packages/ocl` (esbuild-Bündel, Vorverarbeitung).

## O1 – ESM imports without file extension: the packages do not load in plain Node
ocl.engine and ocl.model ship ESM with `from './OclEngine'`. Node: ERR_MODULE_NOT_FOUND.
Only bundlers accept it. Expected: `.js` in every relative import (as `@emfts/core` does).

## O2 – pinned dependencies install a second `@emfts/core` / `ocl.model`
ocl.engine and ocl.langium pin `@emfts/core 0.1.1-next.2` and `ocl.model 0.0.1-next.3`. With two
copies of ocl.model every expression is OclInvalid ("Unsupported expression type:
OperationCallExp"). Expected: peer dependencies (or ranges) for core and ocl.model.

## O3 – library operations cannot be added (`now()`)
`OclEvaluator.registerOperation`/`registerProvider` store operations but never pass them to the
engine; `OclStdlib.dispatch` is a fixed switch; `now()` does not parse. Expected: the extension
point the rule language needs (`OclStandardLibraryContribution`-like): time, change, history.

## O4 – no type checking against an EClass
`parseOcl` runs with `validation: false`; `OclValidator` checks only a missing context class.
Wrong feature names show up only at run time (OclInvalid or null). Expected: check an
expression against a context EClass and report unknown features/operations.

## O5 – `@pre` is not parsed in expressions
`self.x@pre` (value before the change, needed by rules) is not accepted outside postconditions.
