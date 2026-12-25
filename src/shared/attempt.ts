// What goes wrong in code that is not ours.

import type { ErrorCode, ViewerError } from '../types/index.ts';
import { isViewerError, viewerError } from './errors.ts';
import type { ViewerErrorDetails } from './errors.ts';

/** Calls code of the host. What it throws is reported and does no more harm than that: the answer is `other` then. */
export function attempt<T>(run: () => T): T | undefined;
export function attempt<T>(run: () => T, other: T): T;
export function attempt<T>(run: () => T, other?: T): T | undefined {
  try {
    return run();
  } catch (error) {
    console.error(error);
    return other;
  }
}

/** The error itself where it is one of the library, or one with `code` around it. */
export const asViewerError = (error: unknown, code: ErrorCode, details?: ViewerErrorDetails): ViewerError =>
  isViewerError(error) ? error : viewerError(code, String(error), { cause: error, ...details });
