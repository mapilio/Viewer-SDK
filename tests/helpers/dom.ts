// An element with a size that takes events, and the pointer, wheel and key events that Node lacks.
//
//   const stage = new FakeElement({ width: 390, height: 844 });
//   const input = createInput(stage.asElement(), view, sink, options);
//   stage.fire('pointerdown', { pointerId: 1, clientX: 10, clientY: 20 });

export interface ElementBox {
  /** CSS pixels. */
  width?: number;
  height?: number;
  /** Distance from the top left corner of the window. */
  left?: number;
  top?: number;
}

export class FakeElement extends EventTarget {
  readonly nodeType = 1;
  focused = false;
  readonly style: Record<string, string> = {};
  readonly ownerDocument: { readonly defaultView: unknown };
  private _box: Required<ElementBox>;
  private _captured = new Set<number>();

  constructor(box: ElementBox = {}, window: object | null = null) {
    super();
    this._box = { width: 960, height: 540, left: 0, top: 0, ...box };
    this.ownerDocument = { defaultView: window };
  }

  asElement(): HTMLElement {
    return this as unknown as HTMLElement;
  }

  setBox(box: ElementBox): void {
    Object.assign(this._box, box);
  }

  get clientWidth(): number {
    return this._box.width;
  }

  get clientHeight(): number {
    return this._box.height;
  }

  getBoundingClientRect(): { x: number; y: number; left: number; top: number; right: number; bottom: number; width: number; height: number } {
    const { left, top, width, height } = this._box;
    return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height };
  }

  focus(): void {
    this.focused = true;
  }

  blur(): void {
    this.focused = false;
  }

  setPointerCapture(pointerId: number): void {
    this._captured.add(pointerId);
  }

  releasePointerCapture(pointerId: number): void {
    this._captured.delete(pointerId);
  }

  hasPointerCapture(pointerId: number): boolean {
    return this._captured.has(pointerId);
  }

  fire(type: string, members: Record<string, unknown> = {}): Event {
    const event = fakeEvent(type, members);
    this.dispatchEvent(event);
    return event;
  }
}

/** Bubbles and can be cancelled. */
export function fakeEvent(type: string, members: Record<string, unknown> = {}): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [name, value] of Object.entries(members)) Object.defineProperty(event, name, { value, enumerable: true });
  return event;
}
