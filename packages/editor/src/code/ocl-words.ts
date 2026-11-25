// The words of OCL (the grammar of @emfts/ocl.langium): for the highlighting (ocl-language.ts) and
// the completion (completion.ts). No CodeMirror here: completion.ts is also part of the sdk.

/** Keywords of the grammar that are part of an expression (not context, inv, … of a document). */
export const OCL_KEYWORDS = ['self', 'and', 'or', 'xor', 'not', 'implies', 'if', 'then', 'else', 'endif', 'let', 'in', 'div', 'mod'] as const;
/** Literal values. */
export const OCL_ATOMS = ['true', 'false', 'null', 'invalid'] as const;
/** Collection types of a literal (Set{1, 2}). */
export const OCL_TYPES = ['Set', 'OrderedSet', 'Bag', 'Sequence', 'Collection', 'Tuple'] as const;
/** The operations after -> (the same list as the completion of @emfts/ocl.langium). */
export const COLLECTION_OPERATIONS = [
  'select', 'reject', 'collect', 'forAll', 'exists', 'any', 'one', 'isUnique', 'collectNested', 'closure', 'sortedBy', 'iterate',
  'includes', 'excludes', 'includesAll', 'excludesAll', 'isEmpty', 'notEmpty', 'size', 'count', 'sum', 'min', 'max',
  'union', 'intersection', 'flatten', 'append', 'prepend', 'reverse', 'first', 'last', 'at', 'indexOf',
  'asBag', 'asSet', 'asOrderedSet', 'asSequence',
] as const;
