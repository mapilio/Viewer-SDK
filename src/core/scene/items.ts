// The base of everything a host can add to the picture, and the two kinds that come with the engine.

import type {
  CustomLayer as CustomLayerType,
  CustomLayerConstructor,
  DrawFrame,
  ImageId,
  Marker as MarkerType,
  MarkerConstructor,
  Overlay as OverlayType,
  OverlayOptions,
  OverlayPosition,
  OverlayStyle,
  PoseTier,
  ScreenPoint,
} from '../../types/index.ts';
import type { SceneHost, SceneItem, SceneSpot } from '../internal.ts';
import { bearingPitch } from '../math/mat3.ts';

export type { SceneHost, SceneItem } from '../internal.ts';

/** An item is hit this far around it, CSS px. */
export const SLACK = 24;
/** Time to turn to an item, ms. */
const TURN_TIME = 400;

const TIERS: readonly PoseTier[] = ['none', 'assumed', 'approximate', 'exact'];

/** Strokes the current path once per line, so the widest comes first. */
export function strokes(ctx: CanvasRenderingContext2D, ...lines: (readonly [width: number, color: string])[]): void {
  for (const [width, color] of lines) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

/** Text that reads on any picture. */
export function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, ink: string, halo: string): void {
  ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 4;
  ctx.strokeStyle = halo;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

/** A round mark. */
export function dot(ctx: CanvasRenderingContext2D, { x, y }: ScreenPoint, radius: number, ink: string, halo?: string): void {
  for (const [size, color] of [[radius + 1.5, halo], [radius, ink]] as const) {
    if (!color) continue;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, 7);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** The styles of a layer can depend on what it shows. */
export type AnyOptions = Omit<OverlayOptions, 'style'> & { style?: unknown };

export abstract class Overlay<Options extends AnyOptions = AnyOptions> implements OverlayType, SceneItem {
  readonly id: string;
  readonly order: number = 1;
  /** Size of what was hit last. */
  area = 0;
  protected options: Options;
  protected host: SceneHost | null = null;
  /** Whether the item belongs into the latest frame. */
  protected shown = false;
  /** Where it was drawn. */
  protected box: SceneSpot['box'] = null;
  protected hovered: { detail: unknown } | null = null;
  /** The image it was added to, or the first one after that. */
  private _imageId: ImageId | null = null;

  constructor(options?: Options) {
    this.options = { ...options } as Options;
    // Not a counter: another copy of the library on the page would count from the same number.
    this.id = this.options.id ?? `overlay-${Math.random().toString(36).slice(2, 10)}`;
  }

  setVisible(visible: boolean): this {
    return this.change({ visible } as Partial<Options>);
  }

  setStyle(style: OverlayStyle): this {
    return this.change({ style: { ...(this.options.style as OverlayStyle), ...style } } as Partial<Options>);
  }

  remove(): void {
    this.host?.remove(this);
  }

  attach(host: SceneHost | null): void {
    // A later host may know more or less than the one before.
    this.host = host && { ...this.host, ...host };
    this.hovered = null;
    this._imageId = host && (this._imageId ?? this._onScreen());
  }

  abstract draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void;

  hitTest(point: ScreenPoint, _frame: DrawFrame): unknown | null {
    const { box } = this;
    if (!box || !this.clickable) return null;
    const [x, y, width, height] = box;
    this.area = width * height;
    const away = Math.hypot(Math.max(x - point.x, 0, point.x - x - width), Math.max(y - point.y, 0, point.y - y - height));
    return away > SLACK ? null : (this.options.data ?? undefined);
  }

  mirror(): ReturnType<NonNullable<SceneItem['mirror']>> {
    return this.clickable ? { label: this.options.label ?? this.id } : null;
  }

  locate(_key?: string): SceneSpot | null {
    return { detail: this.options.data, box: this.box };
  }

  mark(hit: { detail: unknown } | null): void {
    this.hovered = hit;
  }

  protected get clickable(): boolean {
    return this.shown && this.options.interactive !== false;
  }

  protected change(options: Partial<Options>): this {
    Object.assign(this.options, options);
    this.host?.invalidate();
    return this;
  }

  /** Whether positions of this space can be shown now. Without a space only what the host asked for counts. */
  protected fits({ imageId, view }: DrawFrame, space?: OverlayPosition['space']): boolean {
    const { options } = this;
    const own = options.imageId ?? null;
    // Added before there was an image: the first one is meant.
    if (space) this._imageId ||= this._onScreen();
    this.shown =
      options.visible !== false &&
      (space === 'geo'
        ? TIERS.indexOf(view.bearingAccuracy) >= TIERS.indexOf(options.minPoseTier ?? 'exact')
        : own === null
          ? !space || this._imageId === this._onScreen()
          : String(own) === imageId);
    return this.shown;
  }

  /** The frame does not tell images without an id apart, but the host does. */
  private _onScreen(): ImageId | null {
    return this.host?.getImageId?.() ?? null;
  }

  protected face(position: OverlayPosition): void {
    const world = this.host?.towards?.(position);
    if (!world) return;
    const [bearing, pitch] = bearingPitch(world);
    this.host!.setView({ bearing, pitch }, { duration: TURN_TIME }).catch(() => {});
  }
}

type MarkerOptions = ConstructorParameters<MarkerConstructor>[0];

export class Marker extends Overlay<MarkerOptions> implements MarkerType {
  override readonly order = 3;
  readonly element?: HTMLElement;

  constructor(options: MarkerOptions) {
    super(options);
    this.element = options.element;
  }

  setPosition(position: OverlayPosition): this {
    return this.change({ position });
  }

  draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void {
    const { element, options } = this;
    const { position, anchor, label, style = {} } = options;
    const { width, height } = frame.view;
    const at = this.fits(frame, position.space) ? frame.project(position) : null;
    const [w, h] = element ? [element.offsetWidth, element.offsetHeight] : [0, 0];
    // Far out the numbers grow without end, and nothing of it is seen.
    const near = at && Math.abs(at.x - width / 2) < width + w && Math.abs(at.y - height / 2) < height + h;
    this.box = null;
    if (element) {
      element.style.visibility = near ? '' : 'hidden';
      if (!near) return;
      const up = anchor === 'bottom' ? 1 : 0.5;
      element.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, ${-100 * up}%)`;
      this.box = [at.x - w / 2, at.y - h * up, w, h];
    } else if (near) {
      const ink = style.stroke ?? (ctx.strokeStyle as string);
      const halo = style.halo ?? ctx.shadowColor;
      const radius = (style.radius ?? 6) + (this.hovered ? 2 : 0);
      dot(ctx, at, radius, style.fill ?? ink, halo);
      if (label && !frame.moving) write(ctx, label, at.x + radius + 6, at.y, ink, halo);
      this.box = [at.x - radius, at.y - radius, 2 * radius, 2 * radius];
    }
  }

  // An element of the host has its own name and its own way to be pressed.
  override mirror(): ReturnType<Overlay['mirror']> {
    return this.element && !this.options.label ? null : super.mirror();
  }

  reveal(): void {
    this.face(this.options.position);
  }
}

type CustomLayerOptions = ConstructorParameters<CustomLayerConstructor>[0];

export class CustomLayer extends Overlay<CustomLayerOptions> implements CustomLayerType {
  draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void {
    if (!this.fits(frame)) return;
    ctx.fillStyle = ctx.strokeStyle;
    this.options.draw(ctx, frame);
  }

  override hitTest(point: ScreenPoint, frame: DrawFrame): unknown | null {
    return this.clickable ? (this.options.hitTest?.(point, frame) ?? null) : null;
  }

  // Only the host knows what there is to press, so it has to give the name.
  override mirror(): ReturnType<Overlay['mirror']> {
    return this.options.label ? super.mirror() : null;
  }

  invalidate(): void {
    this.host?.invalidate();
  }
}
