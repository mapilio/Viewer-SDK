import type { Box as BoxType, BoxConstructor } from '../types/index.ts';
import { boxRing, SingleShape } from './shapes.ts';
import type { Shape } from './shapes.ts';

type BoxOptions = ConstructorParameters<BoxConstructor>[0];

export class Box extends SingleShape<BoxOptions> implements BoxType {
  protected shape({ box }: BoxOptions): Pick<Shape, 'space' | 'rings' | 'kind'> {
    return { space: 'image', rings: [boxRing(box)], kind: 'area' };
  }
}
