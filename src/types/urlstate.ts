import type { LngLat } from './geo.ts';
import type { MoveTarget } from './nav.ts';
import type { ViewerOptions } from './options.ts';
import type { ViewTarget } from './view.ts';

export interface UrlState {
  target?: MoveTarget;
  view?: ViewTarget;
  lookAt?: LngLat;
  options?: Partial<Omit<ViewerOptions, 'container' | 'host' | 'provider'>>;
  accent?: string;
  api?: boolean;
  origin?: string;
  cid?: string;
  bridge?: { kind: 'rn' | 'webkit' | 'android' | 'object'; object?: string };
}
