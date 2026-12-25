import type { en } from '../locales/en.ts';

/** Every key of the English catalogue, 'Namespace.Key'. */
export type StringKey = keyof typeof en;

/** Values may hold {name} placeholders. */
export type Strings = Record<StringKey, string>;
