import type { ViewerError } from './errors.ts';
import type { GroundMarker } from './core.ts';
import type { LngLat, ScreenPoint } from './geo.ts';
import type { ImageId, ImageNode, ImageStub } from './image.ts';
import type { Alternates, NavLink, PlaybackState } from './nav.ts';
import type { DeviceClass, KeyAction } from './options.ts';
import type { OverlayClickEvent } from './overlay.ts';
import type { Unprojected, ViewState } from './view.ts';
import type { Capabilities, QualityState } from './viewer.ts';

export type Unsubscribe = () => void;

export interface Emitter<M> {
  /** Subscribe. */
  on<K extends keyof M>(type: K, listener: (event: M[K]) => void): Unsubscribe;
  /** Subscribe for one event. */
  once<K extends keyof M>(type: K, listener: (event: M[K]) => void): Unsubscribe;
  /** Unsubscribe. */
  off<K extends keyof M>(type: K, listener: (event: M[K]) => void): void;
}

export interface LoadEvent {
  imageId: ImageId | null;
  /** 'sharp': nothing more is on its way for the view. */
  stage: 'preview' | 'base' | 'sharp';
  /** False when a tile of the view failed for good and the base shows there. */
  complete: boolean;
  /**
   * True when the photo has more to give than is shown: HD is off, a slow host was asked for less, or the device's tile
   * memory was smaller than the view, so its edges stay at a coarser level.
   */
  limited: boolean;
}

export interface ViewEvent extends ViewState {
  reason: 'user' | 'api' | 'animation' | 'motion' | 'image' | 'resize';
  /** False on the last event of a gesture or animation; with device motion, 250 ms after the last reading. */
  moving: boolean;
}

export interface SceneClickEvent extends Unprojected {
  point: ScreenPoint;
  pointerType: string;
}

export interface RendererEvent {
  /**
   * 'released': the context was given up while hidden or under the page's context limit and a frozen frame
   * shows; 'lost': the browser took it, and the last picture shows until it is back; 'static': no WebGL 2 or a
   * failed self-test.
   */
  state: 'ready' | 'lost' | 'restored' | 'released' | 'static';
  /** Can be one class lower after a loss. */
  deviceClass: DeviceClass;
  selfTest: { seam: boolean; pageTable: boolean; direction: boolean; mipBlit: boolean } | null;
}

export interface CoreEventMap {
  /** Pixels of the shown image reached a stage. */
  load: LoadEvent;
  /** The view changed; at most one per frame. */
  view: ViewEvent;
  /** A click or tap that hit no overlay and no ground marker. */
  sceneclick: SceneClickEvent;
  overlayclick: OverlayClickEvent;
  groundmarkerclick: { marker: GroundMarker; source: 'pointer' | 'keyboard' };
  /**
   * Actions the core does not perform itself (step, next, prev, togglePlay, help, escape). A listener that uses the
   * key calls preventDefault() on `originalEvent`; otherwise the page gets the key.
   */
  keyaction: { action: KeyAction; originalEvent: KeyboardEvent };
  /** The gesture guard held back a wheel turn or a one-finger drag. */
  gesturehint: { kind: 'wheel' | 'touch' };
  resize: { width: number; height: number; pixelRatio: number };
  /** Context life cycle and self-test result. */
  renderer: RendererEvent;
  /**
   * Failures of work the engine does itself: image loading and rendering. A rejection that only answers the caller
   * of a method, such as 'invalid_options' or 'unsupported', is not emitted, nor are 'superseded' and 'aborted'.
   */
  error: ViewerError;
  destroy: Record<string, never>;
}

export interface NavigateEvent {
  phase: 'start' | 'end' | 'cancel';
  cause: 'api' | 'click' | 'marker' | 'keyboard' | 'control' | 'playback' | 'timetravel' | 'init';
  /** Image id. */
  from: ImageId | null;
  /** Image id; null until a coordinate or sequence target is resolved. */
  to: ImageId | null;
  /** Set when a cancel was caused by a failure; a cancel by a newer move carries code 'superseded'. */
  error?: ViewerError;
}

export interface ViewerEventMap {
  /**
   * Once, one task after construction; `renderer` is the page's capability probe, the `renderer` event reports
   * the real context later.
   */
  ready: { renderer: 'webgl2' | 'static'; capabilities: Capabilities };
  /** 'preview', 'base', then 'sharp' for the current image. */
  load: LoadEvent;
  /** The current image changed. */
  image: { image: ImageNode; previous: ImageNode | null };
  /** The list of the current sequence became known or changed. */
  sequence: { sequenceId: string; frames: ImageStub[]; position: number };
  /** Enough to draw a map cone. */
  view: ViewEvent & { imageId: ImageId | null; lngLat: LngLat | null };
  /** Again when a late map tile changes them. */
  links: { imageId: ImageId; links: NavLink[] };
  alternates: { imageId: ImageId; alternates: Alternates };
  navigate: NavigateEvent;
  playback: PlaybackState;
  /** One of the two has changed. `hd` does so by itself with the quality 'auto'. */
  quality: QualityState;
  /** The image click-to-go chose, if any. */
  sceneclick: SceneClickEvent & { targetImageId: ImageId | null };
  overlayclick: OverlayClickEvent;
  gesturehint: { kind: 'wheel' | 'touch' };
  fullscreen: { active: boolean; mode: 'native' | 'pseudo' };
  /** Device-orientation control. */
  motion: { active: boolean };
  resize: { width: number; height: number; pixelRatio: number };
  renderer: RendererEvent;
  /**
   * Failures of work the viewer does itself: moves, image loading, data requests, rendering. A rejection that only
   * answers the caller of a method, such as 'invalid_target' or 'unsupported', is not emitted, nor are
   * 'superseded' and 'aborted'.
   */
  error: ViewerError;
  destroy: Record<string, never>;
}
