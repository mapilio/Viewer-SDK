import { ViewerError as ViewerErrorClass } from '../shared/errors.ts';
import type { ViewerError as ViewerErrorType, ViewerErrorConstructor } from '../types/index.ts';

export interface ViewerError extends ViewerErrorType {}
export const ViewerError: {
  new (...args: ConstructorParameters<ViewerErrorConstructor>): ViewerError;
  readonly prototype: ViewerError;
} = ViewerErrorClass;
export { isViewerError } from '../shared/errors.ts';
