// What the form page gives its field widgets: the errors of the server per feature name.
import type { InjectionKey, Ref } from 'vue';

export const FIELD_ERRORS: InjectionKey<Ref<Record<string, string>>> = Symbol('field-errors');
