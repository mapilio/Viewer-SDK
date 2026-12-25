import type { SceneItem } from '../core/scene/items.ts';
import type { Detection, DetectionsLayer as DetectionsLayerType, DetectionsLayerConstructor, DrawFrame, ImageId } from '../types/index.ts';
import { boxRing, numbers, readEach, ShapeOverlay } from './shapes.ts';
import type { Shape } from './shapes.ts';

type LayerOptions = NonNullable<ConstructorParameters<DetectionsLayerConstructor>[0]>;

/** Images whose detections a host has handed over and that are remembered. */
const KEPT = 50;

const usable = (list: readonly Detection[]): Detection[] => readEach(list, (one) => numbers(one.box, 4) && [one]);

export class DetectionsLayer extends ShapeOverlay<LayerOptions> implements DetectionsLayerType {
  override readonly order = 2;
  private _given = new Map<string, readonly Detection[]>();
  /** The image the answer of the provider belongs to. */
  private _current: ImageId | null = null;
  private _found: readonly Detection[] = [];
  private _request: AbortController | null = null;
  /** The view still has to turn to the detection that stands out. */
  private _due = false;

  setData(imageId: ImageId, detections: Detection[]): this {
    const given = this._given;
    given.delete(String(imageId));
    given.set(String(imageId), usable(detections));
    if (given.size > KEPT) given.delete(given.keys().next().value!);
    return this.change({});
  }

  highlight(key: string | null): this {
    this.lit = key;
    this._due = key !== null && !this.reveal(key);
    return this.change({});
  }

  override attach(host: Parameters<NonNullable<SceneItem['attach']>>[0]): void {
    super.attach(host);
    if (!host) this._forget(null);
  }

  override draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void {
    super.draw(ctx, frame);
    if (this._due && this.reveal(this.lit!)) this._due = false;
  }

  protected shapes(frame: DrawFrame): readonly Shape[] {
    const { imageId } = frame;
    if (imageId !== this._current) this._forget(imageId);
    if (!this.fits(frame) || imageId === null) return [];
    const { source, minScore = 0, filter, labels, icon, style } = this.options;
    const given = this._given.get(imageId);
    if (!given && source !== 'manual') this._ask(imageId);
    return (given ?? this._found)
      .filter((detection) => (detection.score ?? 1) >= minScore && (!filter || this.ask(filter, detection)))
      .map((detection) => {
        const { key, box, score } = detection;
        const name = detection.class;
        return {
          space: 'image',
          rings: [boxRing(box)],
          kind: 'area',
          key,
          label: (typeof labels === 'function' ? this.ask(labels, name) : labels?.[name]) ?? name,
          detail: detection,
          style: (typeof style === 'function' ? this.ask(style, detection) : style) ?? undefined,
          icon: icon && this.ask(icon, name),
          score,
        };
      });
  }

  private _ask(imageId: ImageId): void {
    const { host } = this;
    if (this._request || !host?.getDetections) return;
    const request = (this._request = new AbortController());
    host.getDetections(imageId, { signal: request.signal }).then(
      (found) => {
        // Another image has come in between.
        if (this._request !== request) return;
        this._found = usable(found);
        this.host?.invalidate();
      },
      // The picture is worth showing without them. The next visit asks again.
      () => {},
    );
  }

  private _forget(imageId: ImageId | null): void {
    this._current = imageId;
    this._found = [];
    this._request?.abort();
    this._request = null;
  }
}
