// What the tests of the providers that take a window have in common.

import type { ErrorCode, ImageStub, ViewerError } from '../../../../src/types/index.ts';
import { isViewerError } from '../../../../src/shared/errors.ts';
import type { Clock } from '../../../helpers/clock.ts';

/** A millisecond at a time, `limit` at most. */
export async function pass<T>(clock: Clock, promise: Promise<T>, limit = 300): Promise<T> {
  let over = false;
  const end = (): void => void (over = true);
  promise.then(end, end);
  for (let i = 0; !over && i < limit; i++) await clock.run(1);
  return promise;
}

/** A check for assert.rejects: the code of the error and whatever else is said about it. */
export const fails =
  (code: ErrorCode, details: Partial<ViewerError> = {}) =>
  (error: unknown): boolean => {
    if (!isViewerError(error) || error.code !== code) throw new Error(`Expected ${code}, not ${String(error)}`);
    for (const [name, value] of Object.entries(details)) {
      if (error[name as keyof ViewerError] !== value) throw new Error(`Expected ${name} to be ${value}, not ${error[name as keyof ViewerError]}`);
    }
    return true;
  };

export const ids = (stubs: readonly ImageStub[]): string[] => stubs.map(({ id }) => id);
