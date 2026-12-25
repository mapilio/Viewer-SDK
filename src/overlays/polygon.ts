import type { Polygon as PolygonType } from '../types/index.ts';
import { PathOverlay } from './shapes.ts';

export class Polygon extends PathOverlay implements PolygonType {
  protected readonly kind = 'area';
}
