import type { ErrorCode, ImageId, ViewerError as ViewerErrorType } from '../types/index.ts';

/** Codes that mean the requested image cannot be shown, unless whoever raises the error knows better. */
const FATAL: readonly ErrorCode[] = [
  'image_not_found',
  'image_unavailable',
  'image_timeout',
  'image_decode_failed',
  'local_network_blocked',
];

export class ViewerError extends Error implements ViewerErrorType {
  override readonly name = 'ViewerError';
  readonly code: ErrorCode;
  readonly fatal: boolean;
  // `declare` keeps absent details absent: a plain field would be there with the value undefined.
  declare readonly imageId?: ImageId;
  declare readonly status?: number;
  declare readonly cause?: Error extends { cause?: infer C } ? C : unknown;

  constructor(code: ErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
    this.fatal = FATAL.includes(code);
  }
}

export interface ViewerErrorDetails {
  /** Overrides the default of the code. */
  fatal?: boolean;
  imageId?: ImageId;
  /** HTTP status when one was received. */
  status?: number;
  cause?: unknown;
}

/** Creates an error with the details the public constructor does not take. */
export function viewerError(code: ErrorCode, message?: string, details: ViewerErrorDetails = {}): ViewerError {
  const error: ViewerError & ViewerErrorDetails = new ViewerError(code, message);
  if (details.fatal !== undefined) error.fatal = details.fatal;
  if (details.imageId !== undefined) error.imageId = details.imageId;
  if (details.status !== undefined) error.status = details.status;
  if (details.cause !== undefined) error.cause = details.cause;
  return error;
}

/**
 * Goes by `name` and `code`: `instanceof` fails across an ES module and a CommonJS copy of the package and
 * across frames.
 */
export function isViewerError(value: unknown): value is ViewerErrorType {
  if (typeof value !== 'object' || value === null) return false;
  const { name, code } = value as { name?: unknown; code?: unknown };
  return name === 'ViewerError' && typeof code === 'string';
}
