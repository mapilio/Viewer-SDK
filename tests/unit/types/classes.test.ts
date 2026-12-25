import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isViewerError, ViewerError as ViewerErrorImpl } from '../../../src/shared/errors.ts';
import type {
  Marker as MarkerType,
  MarkerConstructor,
  Overlay as OverlayType,
  OverlayConstructor,
  OverlayOptions,
  OverlayPosition,
  OverlayStyle,
  ViewerError as ViewerErrorType,
  ViewerErrorConstructor,
} from '../../../src/types/index.ts';

const ViewerError: ViewerErrorConstructor = ViewerErrorImpl;
type ViewerError = ViewerErrorType;

abstract class OverlayImpl {
  readonly id: string;
  visible = true;

  constructor(options: OverlayOptions = {}) {
    this.id = options.id ?? 'overlay-1';
  }

  setVisible(visible: boolean): this {
    this.visible = visible;
    return this;
  }

  setStyle(_style: OverlayStyle): this {
    return this;
  }

  remove(): void {}
}

class MarkerImpl extends OverlayImpl {
  position: OverlayPosition;

  constructor(options: OverlayOptions & { position: OverlayPosition }) {
    super(options);
    this.position = options.position;
  }

  setPosition(position: OverlayPosition): this {
    this.position = position;
    return this;
  }
}

const Overlay: OverlayConstructor = OverlayImpl;
type Overlay = OverlayType;
const Marker: MarkerConstructor = MarkerImpl;
type Marker = MarkerType;

class Pin extends Marker {
  hits = 0;

  hit(): this {
    this.hits++;
    return this;
  }
}

const position: OverlayPosition = { space: 'sphere', yaw: 10, pitch: -5 };

test('a published class can be extended', () => {
  const pin = new Pin({ id: 'pin', position }).setVisible(false).hit().setPosition({ space: 'image', u: 0.5, v: 0.5 });
  assert.equal(pin.hits, 1);
  assert.equal(pin.id, 'pin');
  assert.ok(pin instanceof Marker);
});

test('the abstract base narrows with instanceof and cannot be constructed', () => {
  const value: unknown = new Marker({ position });
  assert.ok(value instanceof Overlay);
  const overlay: Overlay = value;
  assert.equal(overlay.id, 'overlay-1');
  // @ts-expect-error
  assert.ok(new Overlay());
});

test('the error class fits its published type', () => {
  const thrown: unknown = new ViewerError('invalid_id');
  assert.ok(isViewerError(thrown));
  const error: ViewerError = thrown;
  assert.equal(error.code, 'invalid_id');
  assert.ok(thrown instanceof ViewerError);
  // @ts-expect-error
  assert.equal(new ViewerError('no_such_code').fatal, false);
});
