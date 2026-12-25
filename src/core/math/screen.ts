import type { ScreenPoint, View, ViewState } from '../../types/index.ts';
import { applyInverse, basis } from './mat3.ts';
import type { Vec3 } from './mat3.ts';
import { project } from './projection.ts';
import { viewLens } from './view.ts';

/** Where the directions of the world are on the screen of a view. */
export function screenOf(view: View & Pick<ViewState, 'width' | 'height'>): (world: Vec3) => ScreenPoint | null {
  const shape = viewLens(view);
  const turn = basis(view.bearing, view.pitch);
  return (world) => {
    const at = project(shape, applyInverse(turn, world));
    return at && { x: ((at[0] + 1) / 2) * view.width, y: ((1 - at[1]) / 2) * view.height };
  };
}
