import type { Polyline as PolylineType } from '../types/index.ts';
import { PathOverlay } from './shapes.ts';

export class Polyline extends PathOverlay implements PolylineType {
  protected readonly kind = 'line';
}
