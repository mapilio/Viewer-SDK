import type { ImageId } from './image.ts';

export type ErrorCode =
  | 'webgl2_unavailable'
  | 'renderer_selftest_failed'
  | 'context_lost'
  | 'zero_size'
  | 'image_not_found'
  | 'image_unavailable'
  | 'image_timeout'
  | 'image_decode_failed'
  | 'image_route_degraded'
  | 'provider_error'
  | 'network'
  | 'timeout'
  | 'rate_limited'
  | 'local_network_blocked'
  | 'invalid_id'
  | 'invalid_target'
  | 'invalid_options'
  | 'no_image_near'
  | 'pose_insufficient'
  | 'superseded'
  | 'aborted'
  | 'unsupported'
  | 'destroyed'
  | 'unknown_method'
  | 'invalid_params'
  | 'not_ready'
  | 'unsupported_version';

export interface ViewerError extends Error {
  readonly name: 'ViewerError';
  readonly code: ErrorCode;
  /** True = the viewer cannot show the requested image; false = degraded but working. */
  readonly fatal: boolean;
  readonly imageId?: ImageId;
  /** HTTP status when one was received. */
  readonly status?: number;
  /** Typed as the `cause` of Error in the lib of the compiler: TypeScript 4.7 has it as Error, later ones as unknown. */
  readonly cause?: Error extends { cause?: infer C } ? C : unknown;
}

export interface ViewerErrorConstructor {
  new (code: ErrorCode, message?: string): ViewerError;
  readonly prototype: ViewerError;
}
