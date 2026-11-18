# Ticket-Entwürfe für `eclipse-fennec/emf.ts.codegen`

Stand 2026-11-16, gefunden in Phase 1 mit `@emfts/codegen 0.0.2-next.14`. **Angelegt am
2026-11-16:** C1 = #65, C2 = #66, C3 = #67, C4 = #68 in `eclipse-fennec/emf.ts.codegen`; C5 = #69 am 2026-11-18. Schutztest in ddsr-flow: `packages/flow-model/test/generated-code.test.ts`.

## C1 (#65) – many-valued features of a second supertype are never initialised

A class with two supertypes (`Process extends RootElement, FlowElementsContainer`) gets the
features of the second supertype as "mixin features". For a many-valued mixin feature the
getter returns the private field and never creates the EList
(`templates/partials/emf/class-file.ejs`, mixin getter). `process.flowElements` is
`undefined`; the XMI loader cannot add contents either.

Expected: the same lazy-init as for own many-valued features (containment / reference /
attribute list). ddsr-flow carries a `pnpm patch` with exactly this
(`patches/@emfts__codegen@0.0.2-next.14.patch`).

## C2 (#66) – features of a diamond are numbered twice

`Process extends RootElement, FlowElementsContainer`, both extend `BaseElement`. The generator
counts `BaseElement`'s features once per path: `ProcessImpl.NAME = 6`, but
`eClass().getFeatureID(name) = 4` at runtime (EMF de-duplicates `eAllStructuralFeatures`).
`eGet`/`eSet` then dispatch to the wrong feature: XMI saved the list of flow elements as the
value of `name`.

Expected: feature ids from the de-duplicated `eAllStructuralFeatures` order. Workaround in
ddsr-flow: `FlowElementsContainer` has no supertype (no diamond).

## C3 (#67) – `derived` / `volatile` / `transient` references generated as stored lists

`FlowNode.incoming`/`outgoing` (derived, volatile, transient, not changeable) became plain
stored lists. Expected: no field; a getter that the user implements (as Java EMF generates a
stub), or at least not serialised. Workaround: features removed from the model.

## C4 (small) (#68) – `Forward ref UNRESOLVED` warning on `ecorePackage`

Every run prints `[XMLHandler] Forward ref UNRESOLVED: '<nsURI>#/' on feature 'ecorePackage'`
for the genconfig, also in `@ddsr/model`. Generation works; the warning hides real ones.

## C5 (#69) – many-valued EOperation parameters and results generated as single values

`engine.ecore` (`packages/engine-spi`): `ElementHandler.compile(elements: EObject [0..*], …)` and
`DeploymentContext.outgoing(node): EObject [0..*]` are generated as `elements: EObject` and
`outgoing(node): EObject`. Expected: `EList<EObject>` (or `EObject[]`) when `upperBound` is -1, as for
features. Workaround: the hand-written TS binding (`spi.ts`) uses arrays; the Ecore stays correct.
