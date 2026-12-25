// ---- data/api/provider.d.ts ----

import type { ImageryProvider, MapilioApiOptions } from '../../types/index.js';
/** The coming Mapilio API; links come from the server. */
export declare function mapilioApi(options: MapilioApiOptions): ImageryProvider;

// ---- data/mapilio/provider.d.ts ----

import type { ImageryProvider, MapilioOptions } from '../../types/index.js';
/** The public images of Mapilio. */
export declare function mapilio(options?: MapilioOptions): ImageryProvider;

// ---- data/provider.d.ts ----

import type { ImageryProvider } from '../types/index.js';
/**
 * Adds getLinks(), worked out in the browser, to a provider that only knows which images are near a
 * place, and fills pose.travelBearing from the track.
 */
export declare function withClientGraph(provider: ImageryProvider): ImageryProvider;

// ---- data/stac/provider.d.ts ----

import type { ImageryProvider, StacOptions } from '../../types/index.js';
/** Servers compatible with Panoramax: a STAC API with street-level collections. */
export declare function stac(options: StacOptions): ImageryProvider;

// ---- data/static/provider.d.ts ----

import type { ImageryProvider, StaticOptions } from '../../types/index.js';
/** Bring your own images, as a list or a GeoJSON file. */
export declare function staticProvider(options: StaticOptions): ImageryProvider;

// ---- embed/client.d.ts ----

import type { EmbedClient, EmbedConnectOptions, EmbedCreateOptions } from '../types/index.js';
/**
 * Connects to an embed page that is already in an iframe of this page. Rejects 'invalid_options' at once when
 * the src lacks api=1.
 */
export declare function connectEmbed(iframe: HTMLIFrameElement, options?: EmbedConnectOptions): Promise<EmbedClient>;
/**
 * Builds the iframe with the recommended attributes and connects to it. The iframe belongs to the client: it is
 * removed by destroy(), and when no connection comes about.
 */
export declare function createEmbed(container: HTMLElement | string, options?: EmbedCreateOptions): Promise<EmbedClient>;

// ---- entries/core.d.ts ----

import type { CoreViewer as CoreViewerType, CoreViewerConstructor, CustomLayer as CustomLayerType, CustomLayerConstructor, Marker as MarkerType, MarkerConstructor } from '../types/index.js';
export interface CoreViewer extends CoreViewerType {
}
export declare const CoreViewer: {
    new (...args: ConstructorParameters<CoreViewerConstructor>): CoreViewer;
    readonly prototype: CoreViewer;
};
export interface Marker extends MarkerType {
}
export declare const Marker: {
    new (...args: ConstructorParameters<MarkerConstructor>): Marker;
    readonly prototype: Marker;
};
export interface CustomLayer extends CustomLayerType {
}
export declare const CustomLayer: {
    new (...args: ConstructorParameters<CustomLayerConstructor>): CustomLayer;
    readonly prototype: CustomLayer;
};
export { mapilioFileUrl, mapilioSource } from '../shared/mapilio-source.js';
export { isViewerError, ViewerError } from './errors.js';
export type { AnimationOptions, CameraModel, CoreEventMap, CoreOptions, DeviceClass, DrawFrame, Emitter, ErrorCode, GroundCursor, GroundMarker, ImageDescriptor, ImageId, ImageLevel, ImageNode, ImageSource, ImageStub, KeyAction, KeyMap, LinkKind, LngLat, LoadEvent, NavLink, Overlay, OverlayClickEvent, OverlayOptions, OverlayPosition, OverlayStyle, Pose, PoseGrade, PoseTier, Projection, ProviderNode, RendererEvent, RequestKind, RequestParameters, SceneClickEvent, ScreenPoint, ShowOptions, SnapshotOptions, TransformRequest, Unprojected, Unsubscribe, View, ViewEvent, ViewState, ViewTarget, } from '../types/index.js';

// ---- entries/element.d.ts ----

import type { MapilioViewerElement as MapilioViewerElementType, MapilioViewerElementConstructor } from '../types/index.js';
export interface MapilioViewerElement extends MapilioViewerElementType {
}
export declare const MapilioViewerElement: {
    new (...args: ConstructorParameters<MapilioViewerElementConstructor>): MapilioViewerElement;
    readonly prototype: MapilioViewerElement;
};
declare global {
    interface HTMLElementTagNameMap {
        'mapilio-viewer': MapilioViewerElement;
    }
}
export { isViewerError, ViewerError } from './errors.js';
export * from './viewer-types.js';
export type { MapilioViewerEventMap } from '../types/index.js';

// ---- entries/embed.d.ts ----

export { connectEmbed, createEmbed } from '../embed/client.js';
export { isViewerError, ViewerError } from './errors.js';
export type { Alternate, AlternateDay, Alternates, BlurArea, BlurRequest, CameraModel, Capabilities, ControlName, CoreOptions, CoverageSource, Detection, DeviceClass, EmbedArgs, EmbedClient, EmbedClientEventMap, EmbedConnectOptions, EmbedCreateOptions, EmbedEnvelope, EmbedEvent, EmbedEventMap, EmbedMessage, EmbedMethod, EmbedMethodMap, EmbedOptions, EmbedReady, ErrorCode, ImageDescriptor, ImageId, ImageLevel, ImageNode, ImageryProvider, ImageSource, ImageStub, ImageSummary, KeyAction, KeyMap, LinkKind, LinkRequest, LngLat, LoadEvent, MoveOptions, MoveTarget, NavigateEvent, NavLink, Overlay, OverlayClickEvent, OverlayStyle, PlaybackSpeed, PlaybackState, PlayOptions, Pose, PoseCorrection, PoseGrade, PoseTier, Projection, ProviderCapabilities, ProviderNode, QualityState, RendererEvent, ReportContext, RequestKind, RequestOptions, RequestParameters, SceneClickEvent, ScreenPoint, SequenceFrames, SharePayload, StepDirection, StringKey, Strings, TransformRequest, Unprojected, Unsubscribe, UrlState, View, ViewerEventMap, ViewerOptions, ViewerState, ViewEvent, ViewState, ViewTarget, } from '../types/index.js';

// ---- entries/errors.d.ts ----

import type { ViewerError as ViewerErrorType, ViewerErrorConstructor } from '../types/index.js';
export interface ViewerError extends ViewerErrorType {
}
export declare const ViewerError: {
    new (...args: ConstructorParameters<ViewerErrorConstructor>): ViewerError;
    readonly prototype: ViewerError;
};
export { isViewerError } from '../shared/errors.js';

// ---- entries/global-core.d.ts ----

export * from './core.js';

// ---- entries/global-embed.d.ts ----

export * from './embed.js';

// ---- entries/global-map.d.ts ----

export * from './map.js';

// ---- entries/global-namespace.d.ts ----

/**
 * Adds the exports of a script to `window.mapilio`. A name that is there already keeps its value, except
 * when the script with the viewer comes after a smaller one: all classes of the viewer have to come from
 * one script, or a Marker would be no Overlay.
 */
export declare function mergeGlobal(exports: object): void;
/** Adds the string table of a language to `window.mapilio.locales`, also for the viewers that are on the page already. */
export declare function registerLocale(tag: string, table: object): void;

// ---- entries/global-providers.d.ts ----

export { mapilioApi } from '../data/api/provider.js';
export { stac } from '../data/stac/provider.js';
export { isViewerError, ViewerError } from './errors.js';

// ---- entries/global.d.ts ----

export * from './index.js';
export { mapilio } from '../data/mapilio/provider.js';
export { withClientGraph } from '../data/provider.js';
export { staticProvider } from '../data/static/provider.js';
export { MapilioViewerElement } from './element.js';

// ---- entries/index.d.ts ----

import type { Box as BoxType, BoxConstructor, DetectionsLayer as DetectionsLayerType, DetectionsLayerConstructor, GeoJsonLayer as GeoJsonLayerType, GeoJsonLayerConstructor, Overlay as OverlayType, Polygon as PolygonType, PolygonConstructor, Polyline as PolylineType, PolylineConstructor, Viewer as ViewerType, ViewerConstructor } from '../types/index.js';
export interface Viewer extends ViewerType {
}
export declare const Viewer: {
    new (...args: ConstructorParameters<ViewerConstructor>): Viewer;
    readonly prototype: Viewer;
};
export interface Overlay extends OverlayType {
}
export declare const Overlay: abstract new () => Overlay;
export interface Box extends BoxType {
}
export declare const Box: {
    new (...args: ConstructorParameters<BoxConstructor>): Box;
    readonly prototype: Box;
};
export interface Polygon extends PolygonType {
}
export declare const Polygon: {
    new (...args: ConstructorParameters<PolygonConstructor>): Polygon;
    readonly prototype: Polygon;
};
export interface Polyline extends PolylineType {
}
export declare const Polyline: {
    new (...args: ConstructorParameters<PolylineConstructor>): Polyline;
    readonly prototype: Polyline;
};
export interface GeoJsonLayer extends GeoJsonLayerType {
}
export declare const GeoJsonLayer: {
    new (...args: ConstructorParameters<GeoJsonLayerConstructor>): GeoJsonLayer;
    readonly prototype: GeoJsonLayer;
};
export interface DetectionsLayer extends DetectionsLayerType {
}
export declare const DetectionsLayer: {
    new (...args: ConstructorParameters<DetectionsLayerConstructor>): DetectionsLayer;
    readonly prototype: DetectionsLayer;
};
export { applyUrlState, formatUrlState, parseUrlState } from '../shared/urlstate.js';
export { version } from '../shared/version.js';
export { CustomLayer, Marker } from './core.js';
export { isViewerError, ViewerError } from './errors.js';
export * from './viewer-types.js';
export type { DetectionsOptions, DrawFrame, GeoJsonFeature, GeoJsonObject, ImageSummary, OverlayOptions, OverlayPath, UrlState, } from '../types/index.js';

// ---- entries/map.d.ts ----

export { attachMap } from '../map/adapter.js';
export * from './viewer-types.js';
export type { MapAdapter, MapAdapterOptions, MapLike } from '../types/index.js';

// ---- entries/providers.d.ts ----

export { mapilioApi } from '../data/api/provider.js';
export { mapilio } from '../data/mapilio/provider.js';
export { withClientGraph } from '../data/provider.js';
export { stac } from '../data/stac/provider.js';
export { staticProvider } from '../data/static/provider.js';
export { isViewerError, ViewerError } from './errors.js';
export type { Alternate, BlurArea, BlurRequest, CameraModel, CoverageSource, Detection, ErrorCode, GeoJsonFeature, GeoJsonObject, ImageDescriptor, ImageId, ImageLevel, ImageNode, ImageryProvider, ImageSource, ImageStub, LinkKind, LngLat, MapilioApiOptions, MapilioOptions, MapilioRecord, NavLink, Pose, PoseGrade, PoseTier, Projection, ProviderCapabilities, ProviderNode, ProviderRequestOptions, RequestKind, RequestOptions, RequestParameters, SequenceFrames, StacOptions, StaticItem, StaticOptions, TransformRequest, View, ViewState, } from '../types/index.js';

// ---- entries/react.d.ts ----

export { MapilioViewer } from '../react/index.js';
export { isViewerError, ViewerError } from './errors.js';
export * from './viewer-types.js';
export type { MapilioViewerProps } from '../types/react.js';

// ---- entries/viewer-types.d.ts ----

export type { Alternate, AlternateDay, Alternates, AnimationOptions, BlurArea, BlurRequest, CameraModel, Capabilities, ControlName, CoreEventMap, CoreHandle, CoreOptions, CoreViewer, CoverageSource, Detection, DeviceClass, Emitter, ErrorCode, GroundCursor, GroundMarker, ImageDescriptor, ImageId, ImageLevel, ImageNode, ImageryProvider, ImageSource, ImageStub, KeyAction, KeyMap, LinkKind, LinkRequest, LngLat, LoadEvent, MoveOptions, MoveTarget, NavigateEvent, NavLink, Overlay, OverlayClickEvent, OverlayPosition, OverlayStyle, PlaybackSpeed, PlaybackState, PlayOptions, Pose, PoseCorrection, PoseGrade, PoseTier, Projection, ProviderCapabilities, ProviderNode, QualityState, RendererEvent, ReportContext, RequestKind, RequestOptions, RequestParameters, SceneClickEvent, ScreenPoint, SequenceFrames, ShareOptions, SharePayload, ShowOptions, SnapshotOptions, StepDirection, StringKey, Strings, TransformRequest, Unprojected, Unsubscribe, View, Viewer, ViewerError, ViewerEventMap, ViewerOptions, ViewerState, ViewerUpdatableOptions, ViewEvent, ViewState, ViewTarget, } from '../types/index.js';

// ---- locales/en.d.ts ----

export declare const en: {
    'Viewer.Label': string;
    'Viewer.Controls': string;
    'Viewer.Start': string;
    'Action.RotateLeft': string;
    'Action.RotateRight': string;
    'Action.TiltUp': string;
    'Action.TiltDown': string;
    'Action.ZoomIn': string;
    'Action.ZoomOut': string;
    'Action.Reset': string;
    'Action.StepForward': string;
    'Action.StepBack': string;
    'Action.Next': string;
    'Action.Prev': string;
    'Action.TogglePlay': string;
    'Action.Help': string;
    'Action.Escape': string;
    'Control.North': string;
    'Control.Play': string;
    'Control.Pause': string;
    'Control.Sequence': string;
    'Control.Scrubber': string;
    'Control.Dates': string;
    'Control.Rail': string;
    'Control.More': string;
    'Control.Look': string;
    'Control.Zoom': string;
    'Control.Detections': string;
    'Control.Speed': string;
    'Control.Hd': string;
    'Control.Quality': string;
    'Quality.Auto': string;
    'Control.Motion': string;
    'Control.Fullscreen': string;
    'Control.ExitFullscreen': string;
    'Control.Share': string;
    'Control.CopyLink': string;
    'Control.Report': string;
    'Control.Blur': string;
    'Control.Close': string;
    'Control.Retry': string;
    'Blur.Draw': string;
    'Blur.Tap': string;
    'Blur.Keys': string;
    'Blur.Full': string;
    'Blur.Face': string;
    'Blur.Plate': string;
    'Blur.Add': string;
    'Blur.Remove': string;
    'Blur.Removed': string;
    'Blur.Send': string;
    'Blur.Sending': string;
    'Blur.Sent': string;
    'Blur.Failed': string;
    'Go.Forward': string;
    'Go.Back': string;
    'Go.Left': string;
    'Go.Right': string;
    'Go.None': string;
    'Direction.N': string;
    'Direction.NE': string;
    'Direction.E': string;
    'Direction.SE': string;
    'Direction.S': string;
    'Direction.SW': string;
    'Direction.W': string;
    'Direction.NW': string;
    'Photo.Taken': string;
    'Photo.Facing': string;
    'Photo.Place': string;
    'Photo.Position': string;
    'Status.Loading': string;
    'Status.Moved': string;
    'Status.Playing': string;
    'Status.Paused': string;
    'Status.End': string;
    'Status.Copied': string;
    'Status.Static': string;
    'Status.Empty': string;
    'Error.NotFound': string;
    'Error.Image': string;
    'Error.Network': string;
    'Error.Busy': string;
    'Error.Blocked': string;
    'Error.NoneNear': string;
    'Error.Unsupported': string;
    'Hint.Wheel': string;
    'Hint.Touch': string;
    'Hint.NewTab': string;
    'Hint.HdOff': string;
    'Hint.HdOn': string;
    'Key.ArrowLeft': string;
    'Key.ArrowRight': string;
    'Key.ArrowUp': string;
    'Key.ArrowDown': string;
    'Key.PageUp': string;
    'Key.PageDown': string;
    'Key.Home': string;
    'Key.Space': string;
    'Key.Escape': string;
    'Key.Shift': string;
    'Key.Control': string;
};
export default en;

// ---- locales/tr.d.ts ----

import type { Strings } from '../types/index.js';
export declare const tr: Strings;
export default tr;

// ---- map/adapter.d.ts ----

import type { MapAdapter, MapAdapterOptions, MapLike, Viewer } from '../types/index.js';
/** Shows the camera of a viewer on a MapLibre or Mapbox map and moves it on map clicks. */
export declare function attachMap(viewer: Viewer, map: MapLike, options?: MapAdapterOptions): MapAdapter;

// ---- react/index.d.ts ----

import type { ForwardRefExoticComponent, RefAttributes } from 'react';
import type { Viewer as ViewerType } from '../types/index.js';
import type { MapilioViewerProps } from '../types/react.js';
export declare const MapilioViewer: ForwardRefExoticComponent<MapilioViewerProps & RefAttributes<ViewerType>>;

// ---- shared/errors.d.ts ----

import type { ErrorCode, ImageId, ViewerError as ViewerErrorType } from '../types/index.js';
export declare class ViewerError extends Error implements ViewerErrorType {
    readonly name = "ViewerError";
    readonly code: ErrorCode;
    readonly fatal: boolean;
    readonly imageId?: ImageId;
    readonly status?: number;
    readonly cause?: Error extends {
        cause?: infer C;
    } ? C : unknown;
    constructor(code: ErrorCode, message?: string);
}
export interface ViewerErrorDetails {
    /** Overrides the default of the code. */
    fatal?: boolean;
    imageId?: ImageId;
    /** HTTP status when one was received. */
    status?: number;
    cause?: unknown;
}
/** Creates an error with the details the public constructor does not take. */
export declare function viewerError(code: ErrorCode, message?: string, details?: ViewerErrorDetails): ViewerError;
/**
 * Goes by `name` and `code`: `instanceof` fails across an ES module and a CommonJS copy of the package and
 * across frames.
 */
export declare function isViewerError(value: unknown): value is ViewerErrorType;

// ---- shared/mapilio-source.d.ts ----

import type { ImageSource } from '../types/index.js';
/**
 * URL of the stored file, for images without a usable size: pass it as `ImageDescriptor.url`. Throws a
 * ViewerError 'invalid_options' when `hash` or `filename` is empty.
 */
export declare function mapilioFileUrl(options: {
    hash: string;
    filename: string;
    imageHost?: string;
}): string;
/**
 * The image source for a picture on the Mapilio image host. Every rendition is a crop the host cuts on
 * request, except the fallback, which is the stored file; never the /im route. Throws a ViewerError
 * 'invalid_options' when `hash` or `filename` is empty, or when `width` or `height` is not a positive integer.
 */
export declare function mapilioSource(options: {
    hash: string;
    filename: string;
    width: number;
    height: number;
    imageHost?: string;
}): ImageSource;

// ---- shared/urlstate.d.ts ----

import type { UrlState, Viewer, ViewerState } from '../types/index.js';
/** Reads the parameters of a link. Never throws: whatever is unknown or invalid is left out. */
export declare function parseUrlState(search: string | URLSearchParams): UrlState;
/**
 * Writes a state as the query of a link, without the question mark: 'image=…&bearing=…&pitch=…&fov=…'.
 * Angles are rounded to 0.1° and then wrapped. The parameters of the message protocol are never part of it,
 * nor is a key or an origin.
 */
export declare function formatUrlState(state: UrlState | ViewerState): string;
/** Sets the options, moves to the target and applies the view. Options that only count at the start are left out. */
export declare function applyUrlState(viewer: Viewer, state: UrlState): Promise<void>;

// ---- shared/version.d.ts ----

/** Version of the package; the build puts it in. */
export declare const version: string;

// ---- types/core.d.ts ----

import type { CoreEventMap, Emitter } from './events.js';
import type { ScreenPoint } from './geo.js';
import type { ImageDescriptor } from './image.js';
import type { LinkKind } from './nav.js';
import type { CoreOptions, KeyAction } from './options.js';
import type { Overlay, OverlayPosition } from './overlay.js';
import type { AnimationOptions, Unprojected, ViewState, ViewTarget } from './view.js';
export interface ShowOptions {
    /**
     * Keep what is looked at: bearing and pitch, or the place in the picture from one flat photo to the next and where
     * either image has tier 'none'. A field of view stays where somebody has chosen it, else every picture has its own:
     * a panorama 100, a flat photo what shows all of it. Default false in core.
     */
    keepView?: boolean;
    /** View to end on. */
    view?: ViewTarget;
    /**
     * Walk: direction and metres from the old image to the new one. Taken for steps of 1.5 to 25 m between images of one
     * projection whose directions are known, while the view stays as it is; else a fade, and a cut on a device that
     * could not keep up. Default 'fade'.
     */
    transition?: 'fade' | 'cut' | {
        walk: {
            bearing: number;
            distance: number;
        };
    };
    /** Aborting cancels the load. */
    signal?: AbortSignal;
}
/** An arrow that can be pressed: on the road, or on the pad at the bottom centre of the view. */
export interface GroundMarker {
    /** Returned in `groundmarkerclick`. */
    id: string;
    /** True-north bearing from the camera to the arrow. */
    bearing: number;
    /**
     * Metres along the ground to the middle of the arrow. Given: it lies on the road there, 1.35 m wide and 56 to 98 CSS
     * px on the screen. Where that place leaves the picture or gets under a control the arrow stays behind at the edge, as
     * long as its bearing is within 74° of the view. While no arrow has a place on the road, all stand on the pad. Omitted:
     * it always stands on the pad, a ring at the bottom centre of the view, in its direction.
     */
    distance?: number;
    /** Bearing the arrow points to; default `bearing`. */
    heading?: number;
    /** Selects the style; default 'next'. */
    kind?: LinkKind;
    /** Name of its mirror button. */
    label: string;
    /** Short text beside it while a fine pointer rests on it, for example the distance to what it leads to. */
    hint?: string;
}
/** The mark that follows the pointer on the ground. */
export interface GroundCursor {
    /** True-north bearing from the camera. */
    bearing: number;
    /** Metres along the ground. */
    distance: number;
    /** 'go': a click here moves; 'none': no image here. */
    state: 'go' | 'none';
    /** Short text drawn beside it, for example a formatted distance. */
    label?: string;
}
export interface SnapshotOptions {
    /** Output width in px; default: the current drawing buffer at full scale. */
    width?: number;
    /**
     * A request above 4096 px on a side, above the context's limit, or above 8 megapixels on device class 'low' is
     * scaled down in proportion.
     */
    height?: number;
    /** Default 'image/jpeg'. */
    type?: 'image/jpeg' | 'image/png';
    /** JPEG quality 0 to 1; default 0.9. */
    quality?: number;
    /**
     * Include the scene layer; default true. Markers that are host DOM elements are never part of the picture.
     */
    overlays?: boolean;
    /** Text drawn into the picture. */
    attribution?: string;
}
export interface CoreViewer {
    readonly container: HTMLElement;
    /**
     * Resolves one task after construction, when the DOM is mounted; never rejects; later callers get a resolved
     * promise.
     */
    readonly ready: Promise<void>;
    /**
     * Resolves when the base image is on screen, or ready to be shown where the viewer is out of sight; latest call
     * wins. Loading waits until the viewer is within one viewport of being visible and the page is not hidden.
     */
    show(image: ImageDescriptor, options?: ShowOptions): Promise<void>;
    /**
     * Fetches and uploads the base only. Aborting ends this call, and the load goes on while another caller waits for
     * the image.
     */
    preload(image: ImageDescriptor, options?: {
        signal?: AbortSignal;
    }): Promise<void>;
    getImage(): ImageDescriptor | null;
    getView(): ViewState;
    /** Resolves when the view is reached; before the first image it sets the initial view. */
    setView(view: ViewTarget, options?: AnimationOptions): Promise<void>;
    /** One step: fov × 0.7. */
    zoomIn(): void;
    /** One step: fov ÷ 0.7. */
    zoomOut(): void;
    /** Null when behind the view or not placeable at this pose tier. */
    project(position: OverlayPosition): ScreenPoint | null;
    /** Null outside the viewer. */
    unproject(point: ScreenPoint): Unprojected | null;
    /** Core accepts Marker and CustomLayer; Viewer accepts all classes. */
    addOverlay<T extends Overlay>(overlay: T): T;
    removeOverlay(overlay: Overlay | string): void;
    /** Replaces the set; each marker gets a mirror button; [] removes them. */
    setGroundMarkers(markers: readonly GroundMarker[]): void;
    setGroundCursor(cursor: GroundCursor | null): void;
    /** Speaks through the polite live region. */
    announce(message: string): void;
    /** The key map in force. */
    getKeyMap(): Record<KeyAction, string[] | false>;
    /**
     * Draws from the textures on the GPU at the call. Rejects 'not_ready' without an image, 'invalid_options' for a size
     * below 1 or not a number, and 'unsupported' in static mode.
     */
    snapshot(options?: SnapshotOptions): Promise<Blob>;
    /** A number that is not finite is ignored, and the old value stays. */
    setOptions(options: Partial<Omit<CoreOptions, 'container' | 'deviceClass' | 'powerPreference'>>): void;
    /** Only needed when the container changes size without a layout change. */
    resize(): void;
    focus(): void;
    /** Releases the WebGL context, listeners, DOM and caches; idempotent. */
    destroy(): void;
    on: Emitter<CoreEventMap>['on'];
    once: Emitter<CoreEventMap>['once'];
    off: Emitter<CoreEventMap>['off'];
}
export interface CoreViewerConstructor {
    new (options: CoreOptions): CoreViewer;
    readonly prototype: CoreViewer;
}
/** The engine as a host may use it; the navigator owns the rest. */
export type CoreHandle = Omit<CoreViewer, 'show' | 'preload' | 'setGroundMarkers' | 'setGroundCursor' | 'setOptions' | 'destroy'>;

// ---- types/element.d.ts ----

import type { ViewerEventMap } from './events.js';
import type { LngLat } from './geo.js';
import type { ViewerOptions } from './options.js';
import type { ImageryProvider } from './provider.js';
import type { ViewTarget } from './view.js';
import type { Viewer } from './viewer.js';
/** Dispatched on the element; payload in event.detail. */
export type MapilioViewerEventMap = {
    [K in keyof ViewerEventMap]: CustomEvent<ViewerEventMap[K]>;
};
export interface MapilioViewerElement extends HTMLElement {
    /** The `Viewer`, null while disconnected. */
    readonly viewer: Viewer | null;
    /** Image id. */
    image: string | null;
    sequence: string | null;
    /** 0-based position among the public frames of `sequence`. */
    position: number | null;
    lngLat: LngLat | null;
    provider: ImageryProvider | null;
    /** Read as the initial view, updated only by the page. */
    bearing: ViewTarget['bearing'];
    /** Read as the initial view, updated only by the page. */
    pitch: ViewTarget['pitch'];
    /** Read as the initial view, updated only by the page. */
    fov: ViewTarget['fov'];
    start: ViewerOptions['start'];
    ui: ViewerOptions['ui'];
    controls: ViewerOptions['controls'];
    theme: ViewerOptions['theme'];
    /** BCP 47 tag; inherited from ancestors as usual. */
    lang: string;
    units: ViewerOptions['units'];
    gesture: ViewerOptions['gesture'];
    quality: ViewerOptions['quality'];
    transition: ViewerOptions['transition'];
    linkMarkers: ViewerOptions['linkMarkers'];
    restPitch: ViewerOptions['restPitch'];
    photoFit: ViewerOptions['photoFit'];
    autoplay: ViewerOptions['autoplay'];
    speed: ViewerOptions['speed'];
    clickToGo: ViewerOptions['clickToGo'];
    timeTravel: ViewerOptions['timeTravel'];
    keyboard: ViewerOptions['keyboard'];
    prefetch: ViewerOptions['prefetch'];
    wheel: ViewerOptions['wheel'];
    inertia: ViewerOptions['inertia'];
    doubleClickZoom: ViewerOptions['doubleClickZoom'];
    reducedMotion: ViewerOptions['reducedMotion'];
    minFov: ViewerOptions['minFov'];
    maxFov: ViewerOptions['maxFov'];
    maxScale: ViewerOptions['maxScale'];
    maxPixelRatio: ViewerOptions['maxPixelRatio'];
    memoryBudget: ViewerOptions['memoryBudget'];
    deviceClass: ViewerOptions['deviceClass'];
    /** Accessible name; default: localised "Street-level photo". */
    label: ViewerOptions['label'];
    strings: ViewerOptions['strings'];
    poseCorrections: ViewerOptions['poseCorrections'];
    contributorName: ViewerOptions['contributorName'];
    describe: ViewerOptions['describe'];
    transformRequest: ViewerOptions['transformRequest'];
    onReport: ViewerOptions['onReport'];
    onBlurRequest: ViewerOptions['onBlurRequest'];
    onShare: ViewerOptions['onShare'];
    onLink: ViewerOptions['onLink'];
    shareUrl: ViewerOptions['shareUrl'];
    /** Resolves after the element is connected and its viewer is ready. */
    whenReady(): Promise<Viewer>;
    addEventListener<K extends keyof MapilioViewerEventMap>(type: K, listener: (this: MapilioViewerElement, event: MapilioViewerEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
    addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
    removeEventListener<K extends keyof MapilioViewerEventMap>(type: K, listener: (this: MapilioViewerElement, event: MapilioViewerEventMap[K]) => void, options?: boolean | EventListenerOptions): void;
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
}
export interface MapilioViewerElementConstructor {
    new (): MapilioViewerElement;
    readonly prototype: MapilioViewerElement;
}

// ---- types/embed.d.ts ----

import type { LoadEvent, NavigateEvent, Unsubscribe, ViewerEventMap } from './events.js';
import type { LngLat } from './geo.js';
import type { ImageId, PoseTier, Projection } from './image.js';
import type { Alternates, MoveOptions, MoveTarget, NavLink, PlaybackState, PlayOptions, StepDirection } from './nav.js';
import type { ViewerOptions } from './options.js';
import type { UrlState } from './urlstate.js';
import type { ViewState, ViewTarget } from './view.js';
import type { Capabilities, LinkRequest, QualityState, SharePayload, ViewerState } from './viewer.js';
export interface EmbedEnvelope {
    mapilio: 'viewer';
    /** Protocol major, 1 here. */
    v: number;
    /** Channel id chosen by the host, echoed by the frame. */
    cid: string;
}
export type EmbedMessage =
/** Host → frame; carries nothing else; repeated every 250 ms until 'ready'. */
(EmbedEnvelope & {
    type: 'hello';
})
/** Frame → host: as soon as the endpoint listens, and in answer to every hello. */
 | (EmbedEnvelope & {
    type: 'ready';
    data: EmbedReady;
})
/** Host → frame. */
 | (EmbedEnvelope & {
    type: 'call';
    seq: number;
    name: EmbedMethod;
    data?: unknown;
})
/** Frame → host. */
 | (EmbedEnvelope & {
    type: 'result';
    seq: number;
    ok: true;
    data?: unknown;
}) | (EmbedEnvelope & {
    type: 'result';
    seq: number;
    ok: false;
    error: {
        code: string;
        message: string;
    };
})
/** Frame → host. */
 | (EmbedEnvelope & {
    type: 'event';
    name: EmbedEvent;
    data: unknown;
});
export interface EmbedReady {
    /** SDK version. */
    sdk: string;
    /** Protocol majors this frame speaks. */
    versions: number[];
    /** Changes whenever the frame document is loaded again. */
    session: string;
    methods: EmbedMethod[];
    events: EmbedEvent[];
    /** What the frame can do where it runs: a sandbox or a missing `allow` shows here. */
    caps: Capabilities;
    /** State at the moment of the answer. */
    state: ViewerState;
}
/** An ImageNode without source, links and raw. */
export interface ImageSummary {
    id: ImageId;
    lngLat: LngLat;
    capturedAt: string | null;
    projection: Projection;
    bearing: number | null;
    poseTier: PoseTier;
    sequence: {
        id: string;
        frame?: number;
        position?: number;
        count?: number;
    } | null;
    contributor?: string;
    attribution?: string;
}
export type EmbedOptions = Pick<ViewerOptions, 'ui' | 'controls' | 'theme' | 'locale' | 'units' | 'linkMarkers' | 'photoFit' | 'clickToGo' | 'transition' | 'quality' | 'timeTravel' | 'speed' | 'gesture'>;
export interface EmbedMethodMap {
    moveTo: {
        params: {
            target: MoveTarget;
            options?: Omit<MoveOptions, 'signal'>;
        };
        result: ImageSummary;
    };
    step: {
        params: {
            direction: StepDirection;
        };
        result: ImageSummary | null;
    };
    start: {
        params: undefined;
        result: void;
    };
    getImage: {
        params: undefined;
        result: ImageSummary | null;
    };
    getLinks: {
        params: undefined;
        result: NavLink[] | null;
    };
    getAlternates: {
        params: undefined;
        result: Alternates | null;
    };
    getView: {
        params: undefined;
        result: ViewState;
    };
    setView: {
        params: {
            view: ViewTarget;
            duration?: number;
        };
        result: void;
    };
    lookAt: {
        params: {
            lngLat: LngLat;
            duration?: number;
        };
        result: PoseTier;
    };
    zoomIn: {
        params: undefined;
        result: void;
    };
    zoomOut: {
        params: undefined;
        result: void;
    };
    play: {
        params: PlayOptions | undefined;
        result: void;
    };
    pause: {
        params: undefined;
        result: void;
    };
    getPlayback: {
        params: undefined;
        result: PlaybackState;
    };
    getQuality: {
        params: undefined;
        result: QualityState;
    };
    getState: {
        params: undefined;
        result: ViewerState;
    };
    getPermalink: {
        params: undefined;
        result: string;
    };
    setOptions: {
        params: EmbedOptions;
        result: void;
    };
    /** For a host that shows the frame in fullscreen on its behalf and changes that by itself, as with the back button of a phone. */
    setFullscreen: {
        params: {
            active: boolean;
        };
        result: void;
    };
    subscribe: {
        params: {
            events: EmbedEvent[];
        };
        result: void;
    };
    unsubscribe: {
        params: {
            events: EmbedEvent[];
        };
        result: void;
    };
}
export type EmbedMethod = keyof EmbedMethodMap;
export interface EmbedEventMap {
    /** Sent without subscription. */
    image: {
        image: ImageSummary;
        previousImageId: ImageId | null;
    };
    /** Sent without subscription. */
    error: {
        code: string;
        message: string;
        fatal: boolean;
        imageId?: ImageId;
    };
    load: LoadEvent;
    /** At most 10 per second; the last state of a movement is always sent. */
    view: ViewerEventMap['view'];
    links: ViewerEventMap['links'];
    alternates: ViewerEventMap['alternates'];
    sequence: {
        sequenceId: string;
        position: number;
        count: number;
    };
    navigate: Omit<NavigateEvent, 'error'> & {
        error?: {
            code: string;
            message: string;
        };
    };
    playback: PlaybackState;
    quality: QualityState;
    sceneclick: ViewerEventMap['sceneclick'];
    fullscreen: ViewerEventMap['fullscreen'];
    /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
    link: LinkRequest;
    /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
    share: SharePayload;
    /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
    fullscreenrequest: {
        active: boolean;
    };
}
export type EmbedEvent = keyof EmbedEventMap;
/** Methods without parameters take none. */
export type EmbedArgs<K extends EmbedMethod> = undefined extends EmbedMethodMap[K]['params'] ? [params?: EmbedMethodMap[K]['params']] : [params: EmbedMethodMap[K]['params']];
/** Reconnect: the frame was loaded again; subscriptions are restored. */
export type EmbedClientEventMap = EmbedEventMap & {
    reconnect: EmbedReady;
};
export interface EmbedClient {
    readonly iframe: HTMLIFrameElement;
    /** The latest one. */
    readonly ready: EmbedReady;
    /** Rejects with a ViewerError, also with 'timeout' while a frame that was loaded again does not answer. */
    call<K extends EmbedMethod>(name: K, ...args: EmbedArgs<K>): Promise<EmbedMethodMap[K]['result']>;
    /** Subscribes on first use. */
    on<K extends keyof EmbedClientEventMap>(name: K, listener: (data: EmbedClientEventMap[K]) => void): Unsubscribe;
    destroy(): void;
}
export interface EmbedConnectOptions {
    /** In ms from the iframe's `load` event; default 10000; rejects 'timeout'. */
    timeout?: number;
    signal?: AbortSignal;
    /**
     * Answer `fullscreenrequest` by putting the iframe element into fullscreen, or into a fixed full-window box
     * where that is not possible; default true.
     */
    fullscreen?: boolean;
}
export interface EmbedCreateOptions extends EmbedConnectOptions {
    /** Default 'https://mapilio.com/embed/v1/'. */
    src?: string;
    /** Target, view and options, written as URL parameters; api, origin and cid are added. */
    state?: UrlState;
    /** Iframe title; default 'Street-level photo'. */
    title?: string;
}

// ---- types/errors.d.ts ----

import type { ImageId } from './image.js';
export type ErrorCode = 'webgl2_unavailable' | 'renderer_selftest_failed' | 'context_lost' | 'zero_size' | 'image_not_found' | 'image_unavailable' | 'image_timeout' | 'image_decode_failed' | 'image_route_degraded' | 'provider_error' | 'network' | 'timeout' | 'rate_limited' | 'local_network_blocked' | 'invalid_id' | 'invalid_target' | 'invalid_options' | 'no_image_near' | 'pose_insufficient' | 'superseded' | 'aborted' | 'unsupported' | 'destroyed' | 'unknown_method' | 'invalid_params' | 'not_ready' | 'unsupported_version';
export interface ViewerError extends Error {
    readonly name: 'ViewerError';
    readonly code: ErrorCode;
    /** True = the viewer cannot show the requested image; false = degraded but working. */
    readonly fatal: boolean;
    readonly imageId?: ImageId;
    /** HTTP status when one was received. */
    readonly status?: number;
    /** Typed as the `cause` of Error in the lib of the compiler: TypeScript 4.7 has it as Error, later ones as unknown. */
    readonly cause?: Error extends {
        cause?: infer C;
    } ? C : unknown;
}
export interface ViewerErrorConstructor {
    new (code: ErrorCode, message?: string): ViewerError;
    readonly prototype: ViewerError;
}

// ---- types/events.d.ts ----

import type { ViewerError } from './errors.js';
import type { GroundMarker } from './core.js';
import type { LngLat, ScreenPoint } from './geo.js';
import type { ImageId, ImageNode, ImageStub } from './image.js';
import type { Alternates, NavLink, PlaybackState } from './nav.js';
import type { DeviceClass, KeyAction } from './options.js';
import type { OverlayClickEvent } from './overlay.js';
import type { Unprojected, ViewState } from './view.js';
import type { Capabilities, QualityState } from './viewer.js';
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
    selfTest: {
        seam: boolean;
        pageTable: boolean;
        direction: boolean;
        mipBlit: boolean;
    } | null;
}
export interface CoreEventMap {
    /** Pixels of the shown image reached a stage. */
    load: LoadEvent;
    /** The view changed; at most one per frame. */
    view: ViewEvent;
    /** A click or tap that hit no overlay and no ground marker. */
    sceneclick: SceneClickEvent;
    overlayclick: OverlayClickEvent;
    groundmarkerclick: {
        marker: GroundMarker;
        source: 'pointer' | 'keyboard';
    };
    /**
     * Actions the core does not perform itself (step, next, prev, togglePlay, help, escape). A listener that uses the
     * key calls preventDefault() on `originalEvent`; otherwise the page gets the key.
     */
    keyaction: {
        action: KeyAction;
        originalEvent: KeyboardEvent;
    };
    /** The gesture guard held back a wheel turn or a one-finger drag. */
    gesturehint: {
        kind: 'wheel' | 'touch';
    };
    resize: {
        width: number;
        height: number;
        pixelRatio: number;
    };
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
    ready: {
        renderer: 'webgl2' | 'static';
        capabilities: Capabilities;
    };
    /** 'preview', 'base', then 'sharp' for the current image. */
    load: LoadEvent;
    /** The current image changed. */
    image: {
        image: ImageNode;
        previous: ImageNode | null;
    };
    /** The list of the current sequence became known or changed. */
    sequence: {
        sequenceId: string;
        frames: ImageStub[];
        position: number;
    };
    /** Enough to draw a map cone. */
    view: ViewEvent & {
        imageId: ImageId | null;
        lngLat: LngLat | null;
    };
    /** Again when a late map tile changes them. */
    links: {
        imageId: ImageId;
        links: NavLink[];
    };
    alternates: {
        imageId: ImageId;
        alternates: Alternates;
    };
    navigate: NavigateEvent;
    playback: PlaybackState;
    /** One of the two has changed. `hd` does so by itself with the quality 'auto'. */
    quality: QualityState;
    /** The image click-to-go chose, if any. */
    sceneclick: SceneClickEvent & {
        targetImageId: ImageId | null;
    };
    overlayclick: OverlayClickEvent;
    gesturehint: {
        kind: 'wheel' | 'touch';
    };
    fullscreen: {
        active: boolean;
        mode: 'native' | 'pseudo';
    };
    /** Device-orientation control. */
    motion: {
        active: boolean;
    };
    resize: {
        width: number;
        height: number;
        pixelRatio: number;
    };
    renderer: RendererEvent;
    /**
     * Failures of work the viewer does itself: moves, image loading, data requests, rendering. A rejection that only
     * answers the caller of a method, such as 'invalid_target' or 'unsupported', is not emitted, nor are
     * 'superseded' and 'aborted'.
     */
    error: ViewerError;
    destroy: Record<string, never>;
}

// ---- types/geo.d.ts ----

/** WGS 84 degrees, longitude first. */
export type LngLat = [lng: number, lat: number];
/** CSS pixels from the top left corner of the viewer. */
export interface ScreenPoint {
    x: number;
    y: number;
}

// ---- types/image.d.ts ----

import type { LngLat } from './geo.js';
import type { NavLink } from './nav.js';
export type ImageId = string;
export type Projection = 'equirectangular' | 'perspective';
/** Provider grade. */
export type PoseGrade = 'A' | 'B' | 'C' | 'D';
/** What the viewer does with it. */
export type PoseTier = 'exact' | 'approximate' | 'assumed' | 'none';
export type CameraModel =
/** Full 360° × 180°. */
{
    projection: 'equirectangular';
    width: number;
    height: number;
} | {
    projection: 'perspective';
    width: number;
    height: number;
    /** Horizontal field of view of the stored frame, degrees. */
    hfov: number;
    /**
     * Calibrated for this image or sequence; from a table of camera models; the value stored with the
     * image; 70° assumed.
     */
    hfovSource: 'measured' | 'table' | 'stored' | 'default';
    /** Radial distortion on normalised coordinates; default 0. */
    k1?: number;
    /** Radial distortion on normalised coordinates; default 0. */
    k2?: number;
};
export interface Pose {
    /** True-north bearing of the image centre; null = unknown. */
    bearing: number | null;
    /** Measured from the images; stated by the camera or the host; travelBearing − mountOffset; unknown. */
    bearingSource: 'measured' | 'direct' | 'travel' | 'none';
    /** Direction of travel at the image. */
    travelBearing: number | null;
    /** Signed angle from the image centre to the direction of travel, clockwise positive; 0 when unknown. */
    mountOffset: number;
    /** Camera tilt above the horizon; 0 when unknown. */
    pitch: number;
    /** Positive when the right side dips; 0 when unknown. */
    roll: number;
    /** Metres above the ground. */
    cameraHeight: number;
    cameraHeightSource: 'measured' | 'rig' | 'assumed';
    /** Degrees below the horizon from which the carrier hides the ground; 0 when unknown. */
    hiddenBelow: number;
    /**
     * 'assumed': unknown, or estimated by the viewer from how fast the sequence moved. Such a value places the arrows on
     * the road and blends the carrier during a walk, and nothing else goes by it.
     */
    hiddenBelowSource: 'measured' | 'assumed';
    /** From the provider; null when it grades nothing. */
    grade: PoseGrade | null;
    /** What the viewer switches features by; set by the viewer. */
    tier: PoseTier;
}
export interface ImageLevel {
    /** Size of the whole image at this level, px. */
    width: number;
    /** Size of the whole image at this level, px. */
    height: number;
    /** A file, or a template with {z} {col} {row} {x0} {y0} {x1} {y1} {w} {h}. */
    url: string;
    /** Cell size in level px; absent = single file. The last column and row may be smaller. */
    tileWidth?: number;
    /** Cell size in level px; absent = single file. The last column and row may be smaller. */
    tileHeight?: number;
    cols?: number;
    rows?: number;
    /** Name for the circuit breaker, for example 'crop'. */
    route?: string;
    /**
     * The host cuts every rectangle that is asked for, and does not only have the tiles. Tiles side by side then come in
     * one request, up to 3072 px a side, or two tiles where those are larger. The URL needs the corner {x0} {y0} and
     * either {x1} {y1} or {w} {h}, and must not use {col} and {row}.
     */
    anyRect?: boolean;
}
export interface ImageSource {
    /** Changes whenever the pixels change; cache key. */
    key: string;
    /** Native size, px. */
    width: number;
    /** Native size, px. */
    height: number;
    /**
     * Ascending; levels[0] is the base: one file, long side ≤ 2048; the widths of tile levels are related by powers
     * of two, give or take a pixel. Where every level is a single file, levels[0] may have any size, and the base is
     * made from it. A single file above the base is cut into tiles by the viewer; of several such files those are used
     * whose widths are related in the same way to the largest.
     */
    levels: ImageLevel[];
    /** Tiny inline image, base64. */
    placeholder?: {
        type: string;
        data: string;
        width: number;
        height: number;
    };
    /** Flat preview for static mode, the poster state and before upgrade. */
    poster?: string;
    /** Whole stored file, last resort. */
    fallback?: {
        url: string;
        width: number;
        height: number;
        route?: string;
    };
    /**
     * For a host that makes each picture on request: after a burst of eight it gets one to four new requests a
     * second, depending on how fast it answers; default false.
     */
    throttled?: boolean;
    /**
     * Concurrent requests to this image origin; default 6, or 3 when `throttled`; never above 6; a page
     * applies the lowest value declared for an origin.
     */
    maxConcurrent?: number;
    /** Default 'omit'. */
    credentials?: 'omit' | 'same-origin' | 'include';
    /**
     * In ms. base, tile, fallback: time until the response headers, defaults 5000, 3000, 10000. stall: longest
     * silence inside a body, default 4000.
     */
    timeouts?: {
        base?: number;
        tile?: number;
        fallback?: number;
        stall?: number;
    };
}
/** What CoreViewer.show() takes; an ImageNode is a valid descriptor. */
export interface ImageDescriptor {
    id?: ImageId | number;
    /** Full manifest, or `url`. */
    source?: ImageSource;
    /** One image file. */
    url?: string;
    /** Smaller file shown first. */
    previewUrl?: string;
    /** With `url`: default by the size of the file, where 2:1 and at least 4000 px wide is a panorama. */
    projection?: Projection;
    /** With `url`: measured horizontal field of view of a flat photo. */
    hfov?: number;
    /** Default: built from the decoded size, `projection` and `hfov`. */
    camera?: CameraModel;
    /** Bearing of the image centre; default pose.bearing, then 0. */
    bearing?: number;
    /** Without pose.tier the core takes 'approximate' when a bearing is given, else 'none'. */
    pose?: Partial<Pose>;
    /** Needed only for geo overlays and lookAt. */
    lngLat?: LngLat;
    /** Text alternative of the picture, exposed as the accessible description of the stage. */
    description?: string;
}
/** What the graph needs to know about a neighbour. */
export interface ImageStub {
    id: ImageId;
    lngLat: LngLat;
    sequenceId: string | null;
    /**
     * Frame number in the sequence when the provider knows it: increasing, gaps possible; a sort key, never a
     * neighbour test.
     */
    frame?: number;
    capturedAt: string | null;
    /** 'perspective' also where the provider cannot tell. */
    projection: Projection;
    /** Stored heading; null when unknown; semantics in capabilities.headingSemantics. */
    heading: number | null;
    contributorId?: string;
    /** The provider's own record, untouched. */
    raw?: unknown;
}
export interface ImageNode {
    id: ImageId;
    lngLat: LngLat;
    altitude?: number;
    capturedAt: string | null;
    capturedAtBasis: 'utc' | 'local' | 'unknown';
    camera: CameraModel;
    pose: Pose;
    source: ImageSource;
    /** Position and count are filled once the sequence list is known (event `sequence`). */
    sequence: {
        id: string;
        frame?: number;
        position?: number;
        count?: number;
    } | null;
    contributor?: {
        id?: string;
        name?: string;
    };
    device?: {
        make?: string;
        model?: string;
    };
    /** Only when the provider states one; the SDK states none on its own. */
    license?: {
        id?: string;
        name?: string;
        url?: string;
    };
    /** Text for the attribution line; default from the provider. */
    attribution?: string;
    /** Text alternative of the picture, when the provider has one. */
    description?: string;
    detectionCount?: number;
    /** Present when capabilities.links is 'server'. */
    links?: NavLink[];
    /** The provider's own record, untouched. */
    raw?: unknown;
}
/**
 * What a provider returns. The viewer adds pose.tier, and `camera` and `source` where the provider knows no more
 * of a picture than its `url`.
 */
export type ProviderNode = Omit<ImageNode, 'pose' | 'camera' | 'source'> & Pick<ImageDescriptor, 'camera' | 'source' | 'url' | 'previewUrl' | 'projection' | 'hfov'> & {
    pose: Omit<Pose, 'tier'>;
};

// ---- types/index.d.ts ----

export * from './core.js';
export * from './element.js';
export * from './embed.js';
export * from './errors.js';
export * from './events.js';
export * from './geo.js';
export * from './image.js';
export * from './map.js';
export * from './nav.js';
export * from './options.js';
export * from './overlay.js';
export * from './provider.js';
export * from './strings.js';
export * from './urlstate.js';
export * from './view.js';
export * from './viewer.js';

// ---- types/map.d.ts ----

/** The subset of the map API that is used. */
export interface MapLike {
    addSource(id: string, source: any): unknown;
    getSource(id: string): any;
    removeSource(id: string): unknown;
    addLayer(layer: any, beforeId?: string): unknown;
    getLayer(id: string): unknown;
    removeLayer(id: string): unknown;
    on(type: string, listener: (event: any) => void): unknown;
    off(type: string, listener: (event: any) => void): unknown;
    easeTo(options: any): unknown;
    /** With it the cone keeps its size on the screen. Without it the cone is 40 m long. */
    getZoom?(): number;
}
export interface MapAdapterOptions {
    /** Camera dot and view cone from `view` events; default true. The cone is 64 px long, from zoom 3 on. */
    cone?: boolean;
    /** Add the provider's coverage tiles as lines and points; default false. */
    coverage?: boolean;
    /** Keep the camera position in view; default true. */
    follow?: boolean;
    /** Map click calls viewer.moveTo({ lngLat }); default true. */
    clickToMove?: boolean;
    /** Metres; default 50. */
    clickRadius?: number;
    /** Insert the layers below this layer. */
    beforeId?: string;
    /**
     * Prefix of source and layer ids; default 'mapilio-viewer', followed by a counter so that two adapters on one
     * map do not collide.
     */
    idPrefix?: string;
    /** Paint overrides. */
    paint?: {
        cone?: Record<string, unknown>;
        dot?: Record<string, unknown>;
        coverage?: Record<string, unknown>;
    };
}
export interface MapAdapter {
    setOptions(options: MapAdapterOptions): void;
    /** Removes every source, layer and listener it added. */
    detach(): void;
}

// ---- types/nav.d.ts ----

import type { LngLat } from './geo.js';
import type { ImageId, ImageStub, Projection } from './image.js';
import type { ViewTarget } from './view.js';
/** Next and prev: same sequence; continue: another sequence ahead or behind; branch: a crossing pass. */
export type LinkKind = 'next' | 'prev' | 'continue' | 'branch';
export type MoveTarget = ImageId | number | {
    imageId: ImageId | number;
} | {
    lngLat: LngLat;
    /** Radius default 50 m. */
    radius?: number;
    /** 'best' = 360° before flat, newest, nearest. */
    prefer?: 'best' | 'nearest';
} | {
    sequenceId: string;
    /** 0-based position among the public frames in capture order; default 0. */
    position?: number;
} | {
    sequenceId: string;
    /** The `photoId` of older Mapilio links, which counts from 1 in a list ordered by id. */
    legacyIndex: number;
};
export type StepDirection = 'forward' | 'back' | 'left' | 'right' | 'next' | 'prev';
export type PlaybackSpeed = 1 | 2 | 4;
export interface MoveOptions {
    /** Keep what is looked at across the move, as `ShowOptions.keepView` does; default true. */
    keepView?: boolean;
    /** View to end on. */
    view?: ViewTarget;
    /** Face this place after the move. */
    lookAt?: LngLat;
    transition?: 'auto' | 'fade' | 'cut';
    signal?: AbortSignal;
}
/** Calibration a host knows and the data does not carry. */
export interface PoseCorrection {
    /** Applies to a sequence, or with `imageId` to one image. */
    sequenceId?: string;
    /** Applies to one image. */
    imageId?: ImageId;
    /**
     * True-north bearing of the image centre, the same for every matched frame: for rigs that keep their
     * compass orientation while the path bends. Wins over `mountOffset`.
     */
    bearing?: number;
    /**
     * Signed angle from the image centre to the direction of travel, clockwise positive: the yaw at which the
     * road ahead appears in the picture. For rigs that turn with their carrier.
     */
    mountOffset?: number;
    /** Metres above the ground. */
    cameraHeight?: number;
    /** Degrees below the horizon from which the carrier hides the ground (roof, nadir cap). */
    hiddenBelow?: number;
    /** Camera tilt, degrees. */
    pitch?: number;
    roll?: number;
    /** Flat photos: measured horizontal field of view; sets `hfovSource: 'measured'`. */
    hfov?: number;
}
export interface NavLink {
    /** The target. */
    imageId: ImageId;
    kind: LinkKind;
    /** True-north bearing from the current image to the target. */
    bearing: number;
    /** Metres. */
    distance: number;
    /** Of the target; 'perspective' also where the provider cannot tell. */
    projection: Projection;
    /** Of the target. */
    capturedAt: string | null;
    /** Of the target; null = it belongs to none; absent = not known. */
    sequenceId?: string | null;
}
export interface Alternate {
    imageId: ImageId;
    capturedAt: string | null;
    /** Metres from the current image. */
    distance: number;
    /** Travelling the same way as the current image. */
    sameDirection: boolean;
    projection: Projection;
    sequenceId: string | null;
}
export interface AlternateDay {
    /** Date 'YYYY-MM-DD' as given by the provider. */
    date: string;
    /** The image that stands for the day: same direction first, then nearest. */
    imageId: ImageId;
    /** At most 10 items. */
    items: Alternate[];
}
export interface Alternates {
    imageId: ImageId;
    /** Day of the shown image. */
    current: string | null;
    /** Days newest first, at most 30. */
    days: AlternateDay[];
    hasMore: boolean;
}
export interface PlaybackState {
    state: 'playing' | 'paused' | 'ended';
    speed: PlaybackSpeed;
    direction: 'forward' | 'back';
    /** True while playback waits for an image. */
    buffering: boolean;
}
export interface PlayOptions {
    speed?: PlaybackSpeed;
    direction?: 'forward' | 'back';
}
/** Public frames in capture order; a frame's place in `frames` is its `position`. */
export interface SequenceFrames {
    sequenceId: string;
    frames: ImageStub[];
}

// ---- types/options.d.ts ----

import type { ImageId, ImageNode } from './image.js';
import type { MoveTarget, PlaybackSpeed, PoseCorrection } from './nav.js';
import type { BlurRequest, ImageryProvider, TransformRequest } from './provider.js';
import type { Strings } from './strings.js';
import type { ViewTarget } from './view.js';
import type { LinkRequest, ReportContext, SharePayload, ViewerState } from './viewer.js';
/** Memory class. */
export type DeviceClass = 'low' | 'mid' | 'high';
export interface CoreOptions {
    /**
     * Element, or the id of one, to mount into; the viewer appends one child and writes no style on the container
     * itself.
     */
    container: HTMLElement | string;
    /** Initial view; default: image centre, pitch 0, fov 100. */
    view?: ViewTarget;
    /** Lower zoom limit; default 10. */
    minFov?: number;
    /** Zoom also stops where one stored pixel covers this many screen pixels; default 3. */
    maxScale?: number;
    /** Upper limit for gestures; default 120 (setView accepts up to 320). */
    maxFov?: number;
    /** Cap for the drawing buffer; default 2; the buffer is also capped by pixel count. */
    maxPixelRatio?: number;
    /**
     * HD means the sharp parts of a photo, in its full resolution; without them its base shows, at most 2048 px wide.
     * 'auto': HD while the connection is good; 'high': always, also with the data saver on; 'low': never. A change takes
     * effect at once; default 'auto'.
     */
    quality?: 'auto' | 'high' | 'low';
    /** GPU texture memory in MiB (tile array and base textures); default by device class: 46, 96 or 171. */
    memoryBudget?: number;
    /** 'auto' detects; a fixed class is for tests and for hosts that know their devices; default 'auto'. */
    deviceClass?: 'auto' | DeviceClass;
    /** WebGL context hint; default 'default'. */
    powerPreference?: 'default' | 'high-performance' | 'low-power';
    /** Wheel and one-finger guard; default 'auto'. */
    gesture?: 'auto' | 'greedy' | 'cooperative';
    /** Wheel zoom; default true. */
    wheel?: boolean;
    /** Double click or double tap zooms; default true. */
    doubleClickZoom?: boolean;
    /** Keep turning after release; default true. */
    inertia?: boolean;
    /** Focus-scoped keys; false disables, a map rebinds; default true. */
    keyboard?: boolean | KeyMap;
    /** 'auto' follows prefers-reduced-motion; default 'auto'. */
    reducedMotion?: boolean | 'auto';
    /** Accessible name of the viewer region; default '' in core. */
    label?: string;
    /**
     * Applied to every image request (kind 'image'), also to the plain picture of static mode and of the poster state,
     * where url and credentials count and headers cannot be sent.
     */
    transformRequest?: TransformRequest;
}
export type KeyAction = 'rotateLeft' | 'rotateRight' | 'tiltUp' | 'tiltDown' | 'zoomIn' | 'zoomOut' | 'reset' | 'stepForward' | 'stepBack' | 'next' | 'prev' | 'togglePlay' | 'help' | 'escape';
/** KeyboardEvent.key values, with 'Shift+' prefix where needed. */
export type KeyMap = Partial<Record<KeyAction, string[] | false>>;
/**
 * 'look': four buttons that turn and tilt the view by 15°, the single-click alternative to dragging. 'detections': the
 * switch for the objects that the provider has found. 'quality': the HD button and the choice of the photo quality.
 * 'dateRail': the list of other days. 'blur': marks faces and number plates that can still be recognised.
 */
export type ControlName = 'compass' | 'zoom' | 'look' | 'step' | 'play' | 'scrubber' | 'dateRail' | 'detections' | 'quality' | 'fullscreen' | 'motion' | 'share' | 'report' | 'blur' | 'help';
export interface ViewerOptions extends Omit<CoreOptions, 'container'> {
    /**
     * Mount inside this element: the viewer appends its own host element. Exactly one of `container` and `host`.
     */
    container?: HTMLElement | string;
    /**
     * Or: use this element itself as the shadow host. An open shadow root already on it is reused; destroy()
     * empties the root and leaves the element in place.
     */
    host?: HTMLElement;
    /** Default: mapilio(), the public images of Mapilio. */
    provider?: ImageryProvider;
    /** First image; shorthand for `target`. A value that can never be an id or a target throws 'invalid_options'. */
    image?: ImageId | number;
    /** First image by coordinate or sequence position. */
    target?: MoveTarget;
    /**
     * 'auto': nothing is requested until the viewer is within one viewport of being visible; 'eager': at
     * construction; 'poster': a flat preview with a start button, the rest on activation or start(); default
     * 'auto'.
     */
    start?: 'auto' | 'eager' | 'poster';
    /** 'minimal' = attribution, status, step controls; 'none' = headless; default 'full'. */
    ui?: 'full' | 'minimal' | 'none';
    /** Switch single controls on or off. With 'full' all are on that the viewer has a use for, except 'scrubber'. */
    controls?: Partial<Record<ControlName, boolean>>;
    /** Colour scheme of the default UI; default 'auto'. */
    theme?: 'auto' | 'light' | 'dark';
    /**
     * BCP 47 tag; default: the language of the host element, then 'en'. English is built in; other languages come with
     * `strings` or from the language scripts of the page. Fallback chain 'tr-TR', 'tr', 'en'.
     */
    locale?: string;
    /** Alias of `locale`; `locale` wins. */
    lang?: string;
    /** Overrides, or a catalogue from `@mapilio/viewer/locales/*`, which counts as the language named by `locale`. */
    strings?: Partial<Strings>;
    /** Distances in labels and announcements; default 'metric'. */
    units?: 'metric' | 'imperial';
    /**
     * The arrows for the ways out of an image: lying on the road, on the pad at the bottom centre, or none. While no road
     * is in the picture those of the road stand on the pad as well; default 'road'.
     */
    linkMarkers?: 'road' | 'pad' | 'none';
    /**
     * What a press on the picture does. true: on the ground it moves to the image nearest that spot, anywhere else
     * one step in that direction; 'ground': only presses on the ground move; default true.
     */
    clickToGo?: boolean | 'ground';
    /**
     * Pitch a panorama opens with: 'auto' looks slightly up, a number fixes it, 0 is level; an explicit
     * `view.pitch` wins; default 'auto'.
     */
    restPitch?: 'auto' | number;
    /**
     * How a flat photo opens: 'contain' shows all of it, 'cover' fills the frame. 'auto' fills the frame where that cuts
     * off little, shows all of it elsewhere, and goes halfway where that would leave it small, as on a phone held
     * upright. The visitor can zoom out to all of it either way, and none of them zooms in farther than `minFov` and
     * `maxScale` allow. A change takes effect with the next image; default 'auto'.
     */
    photoFit?: 'auto' | 'contain' | 'cover';
    /** 'auto' = walk where allowed, else fade; default 'auto'. */
    transition?: 'auto' | 'fade' | 'cut';
    /** Graph-aware prefetch; default true. */
    prefetch?: boolean;
    /** Compute alternates and offer the date rail; default true. */
    timeTravel?: boolean;
    /** Start playback after the first image; ignored under reduced motion; default false. */
    autoplay?: boolean;
    /** Default 1. */
    speed?: PlaybackSpeed;
    /** Per-sequence or per-image calibration. */
    poseCorrections?: PoseCorrection[];
    /** Name for the attribution line when the provider gives none. */
    contributorName?: (image: ImageNode) => string | null | undefined | Promise<string | null | undefined>;
    /**
     * Text alternative of the shown image; default `image.description`, then a sentence built from place, date and
     * direction.
     */
    describe?: (image: ImageNode) => string | null | undefined;
    /** Enables the report control and receives its clicks. */
    onReport?: (context: ReportContext) => void;
    /**
     * Takes what visitors ask to have blurred, in place of requestBlur() of the provider. A promise that rejects tells the
     * visitor that it could not be sent.
     */
    onBlurRequest?: (request: BlurRequest) => void | Promise<void>;
    /** When set, the share control and share() hand the data over instead of opening a share sheet. */
    onShare?: (payload: SharePayload) => void;
    /** When set, links of the UI are handed over instead of being opened. */
    onLink?: (link: LinkRequest) => void;
    /** Builds the link that share() uses; default: the provider's permalink, then getPermalink(). */
    shareUrl?: (state: ViewerState) => string;
}
export type ViewerUpdatableOptions = Partial<Omit<ViewerOptions, 'container' | 'host' | 'image' | 'target' | 'view' | 'start' | 'deviceClass' | 'powerPreference'>>;

// ---- types/overlay.d.ts ----

import type { LngLat, ScreenPoint } from './geo.js';
import type { ImageId } from './image.js';
import type { Detection, GeoJsonFeature, GeoJsonObject } from './provider.js';
import type { Unprojected, ViewState } from './view.js';
export type OverlayPosition = {
    space: 'image';
    u: number;
    v: number;
}
/** Relative to the image centre and the image horizon. */
 | {
    space: 'sphere';
    yaw: number;
    pitch: number;
} | {
    space: 'geo';
    lngLat: LngLat;
    /** Alt in metres above the ground at the camera; default 0. */
    alt?: number;
};
export type OverlayPath = {
    space: 'image';
    points: Array<[u: number, v: number]>;
} | {
    space: 'sphere';
    points: Array<[yaw: number, pitch: number]>;
} | {
    space: 'geo';
    points: Array<[lng: number, lat: number, alt?: number]>;
};
export interface OverlayStyle {
    /** CSS colour; default --mv-overlay-stroke. */
    stroke?: string;
    /** CSS px; default 2. */
    strokeWidth?: number;
    /** CSS colour; default none. */
    fill?: string;
    /** Colour drawn under strokes and text for contrast; default --mv-overlay-halo. */
    halo?: string;
    /** Marker dot radius, CSS px; default 6. */
    radius?: number;
}
export interface OverlayOptions {
    /** Default: generated. */
    id?: string;
    /** Image and sphere overlays show only on this image; default: the image shown when added. */
    imageId?: ImageId;
    /** Visible label and the name of the mirror button. */
    label?: string;
    /** Hit-tested, focusable, emits overlayclick; default true. */
    interactive?: boolean;
    /** Default true. */
    visible?: boolean;
    /** Geo overlays are hidden below this tier; default 'exact'. */
    minPoseTier?: 'exact' | 'approximate' | 'assumed';
    style?: OverlayStyle;
    /** Returned with overlayclick. */
    data?: unknown;
}
export interface Overlay {
    readonly id: string;
    setVisible(visible: boolean): this;
    setStyle(style: OverlayStyle): this;
    /** Same as viewer.removeOverlay(this). */
    remove(): void;
}
export type OverlayConstructor = abstract new () => Overlay;
/**
 * A point; a dot, or a host element positioned by the viewer (a host element is not part of a snapshot).
 */
export interface Marker extends Overlay {
    setPosition(position: OverlayPosition): this;
}
export interface MarkerConstructor {
    new (options: OverlayOptions & {
        position: OverlayPosition;
        element?: HTMLElement;
        anchor?: 'center' | 'bottom';
    }): Marker;
    readonly prototype: Marker;
}
/**
 * An axis-aligned box in image space; follows meridians and parallels on panoramas; u0 > u1 wraps the seam, as
 * in Detection.box.
 */
export interface Box extends Overlay {
}
export interface BoxConstructor {
    new (options: OverlayOptions & {
        box: [u0: number, v0: number, u1: number, v1: number];
    }): Box;
    readonly prototype: Box;
}
/**
 * Edges: 'image' = straight in the stored image (default in image space), 'geodesic' = great circles (default
 * otherwise).
 */
export interface Polygon extends Overlay {
    setPath(path: OverlayPath): this;
}
export interface PolygonConstructor {
    new (options: OverlayOptions & {
        path: OverlayPath;
        edges?: 'image' | 'geodesic';
    }): Polygon;
    readonly prototype: Polygon;
}
export interface Polyline extends Overlay {
    setPath(path: OverlayPath): this;
}
export interface PolylineConstructor {
    new (options: OverlayOptions & {
        path: OverlayPath;
        edges?: 'image' | 'geodesic';
    }): Polyline;
    readonly prototype: Polyline;
}
/** Points, lines and polygons in geo space. */
export interface GeoJsonLayer extends Overlay {
    setData(geojson: GeoJsonObject): this;
}
export interface GeoJsonLayerConstructor {
    new (options: Omit<OverlayOptions, 'style'> & {
        geojson: GeoJsonObject;
        /** Metres from the camera; default 60. */
        maxDistance?: number;
        style?: OverlayStyle | ((feature: GeoJsonFeature) => OverlayStyle);
        featureLabel?: (feature: GeoJsonFeature) => string | null;
    }): GeoJsonLayer;
    readonly prototype: GeoJsonLayer;
}
export interface DetectionsOptions {
    /** 'provider' calls provider.getDetections for each image when it exists; default 'provider'. */
    source?: 'provider' | 'manual';
    /** Default 0. */
    minScore?: number;
    filter?: (detection: Detection) => boolean;
    /** Readable class names; default: the class code. */
    labels?: Record<string, string> | ((cls: string) => string);
    /** The SDK ships no icons. */
    icon?: (cls: string) => CanvasImageSource | null;
    /** One for all, or one for each, for example by its class. */
    style?: OverlayStyle | ((detection: Detection) => OverlayStyle);
}
/** Boxes with labels; dot, icon or outline by size on screen. */
export interface DetectionsLayer extends Overlay {
    /** Supply detections yourself. */
    setData(imageId: ImageId, detections: Detection[]): this;
    /** Emphasise one detection and turn the view to it. */
    highlight(key: string | null): this;
}
export interface DetectionsLayerConstructor {
    new (options?: Omit<OverlayOptions, 'style'> & DetectionsOptions): DetectionsLayer;
    readonly prototype: DetectionsLayer;
}
export interface DrawFrame {
    view: ViewState;
    imageId: ImageId | null;
    pixelRatio: number;
    /** True while the view moves: draw less. */
    moving: boolean;
    project(position: OverlayPosition): ScreenPoint | null;
}
/** Custom draw hook on the 2D scene layer. */
export interface CustomLayer extends Overlay {
    /** Request a redraw. */
    invalidate(): void;
}
export interface CustomLayerConstructor {
    new (options: OverlayOptions & {
        draw: (ctx: CanvasRenderingContext2D, frame: DrawFrame) => void;
        /** Return a value other than null or undefined to claim the click. */
        hitTest?: (point: ScreenPoint, frame: DrawFrame) => unknown;
    }): CustomLayer;
    readonly prototype: CustomLayer;
}
export interface OverlayClickEvent {
    overlay: Overlay;
    overlayId: string;
    /** The Detection, GeoJSON feature, hitTest result, or options.data. */
    item: unknown;
    point: ScreenPoint;
    position: Unprojected;
    /** 'keyboard' = activated through the mirror button. */
    source: 'pointer' | 'keyboard';
}

// ---- types/provider.d.ts ----

import type { LngLat } from './geo.js';
import type { ImageId, ImageNode, ImageSource, ImageStub, PoseGrade, Projection, ProviderNode } from './image.js';
import type { Alternate, LinkKind, NavLink, SequenceFrames } from './nav.js';
import type { View, ViewState } from './view.js';
/** Image pixels; map or graph tiles; every other provider request. */
export type RequestKind = 'image' | 'tile' | 'data';
export interface RequestParameters {
    url: string;
    credentials?: 'omit' | 'same-origin' | 'include';
    /** Each header costs a preflight per URL on a cross-origin host. */
    headers?: Record<string, string>;
}
/** Called just before each fetch; undefined leaves the request as it is. */
export type TransformRequest = (url: string, kind: RequestKind) => string | RequestParameters | undefined;
export interface RequestOptions {
    signal?: AbortSignal;
    priority?: 'high' | 'low';
}
export interface ProviderCapabilities {
    /** 'client': the viewer works them out from getNear(). */
    links: 'server' | 'client' | 'none';
    alternates: 'server' | 'client' | 'none';
    /** `findNearest()` exists. */
    nearest: boolean;
    /** `getSequence()` exists. */
    sequences: boolean;
    /** `getDetections()` exists. */
    detections: boolean;
    /** `coverage()` returns vector tiles. */
    coverage: boolean;
    /** Nodes carry pose.grade. */
    poseQuality: boolean;
    /** Sources have tile levels. */
    imageTiles: boolean;
    /** `reportUrl()` exists. */
    report: boolean;
    /** `requestBlur()` exists. */
    blur: boolean;
    /** Most ids per getImages() call; 1 = no batching. */
    batchSize: number;
    /** Largest radius getNear() accepts, metres. */
    maxRadius: number;
    headingSemantics: 'image' | 'travel' | 'mixed' | 'unknown';
}
export interface Detection {
    /** Unique within the image; not stable across re-processing. */
    key: string;
    /** Class code as the provider names it. */
    class: string;
    /**
     * 0 to 1 of the stored image, origin top left; x0 > x1 means the box wraps the seam: it runs from x0 to the
     * right edge and from the left edge to x1.
     */
    box: [x0: number, y0: number, x1: number, y1: number];
    /** Score of this box, 0 to 1. */
    score?: number;
    /** Confidence of the map object, 0 to 1. */
    confidence?: number;
    objectId?: string;
    position?: {
        lngLat: LngLat;
        quality: string;
    };
}
/** A face or a number plate that can still be recognised in an image. */
export interface BlurArea {
    kind: 'face' | 'plate';
    /** As in Detection.box: 0 to 1 of the stored image, origin top left; x0 > x1 wraps the seam. */
    box: [x0: number, y0: number, x1: number, y1: number];
}
export interface BlurRequest {
    image: ImageNode;
    /** One to ten. */
    areas: BlurArea[];
    view: ViewState;
    permalink: string;
}
export interface CoverageSource {
    /** Vector tile templates with {x} {y} {z}. */
    tiles: string[];
    minzoom: number;
    maxzoom: number;
    /** Source layer with image points. */
    pointLayer: string;
    pointMinzoom: number;
    /** Feature property that holds the image id; absent = the feature id is the image id. */
    idProperty?: string;
    /** Source layer with sequence lines. */
    lineLayer?: string;
}
/**
 * The built-in factories return providers that already carry their graph. The Viewer wraps any other provider
 * whose `links` is 'client' and that has no getLinks(), so a provider of your own needs getImage() and
 * getNear() only. Call withClientGraph() yourself to share one graph between several viewers.
 */
export interface ImageryProvider {
    readonly name: string;
    readonly capabilities: ProviderCapabilities;
    /** Default text of the attribution line. */
    readonly attribution: string;
    /** Rejects 'image_not_found'. */
    getImage(id: ImageId, options?: RequestOptions): Promise<ProviderNode>;
    /** Every image within radius metres. */
    getNear(center: LngLat, radius: number, options?: RequestOptions): Promise<ImageStub[]>;
    /** Missing ids are left out. */
    getImages?(ids: ImageId[], options?: RequestOptions): Promise<ProviderNode[]>;
    getLinks?(id: ImageId, options?: RequestOptions): Promise<{
        links: NavLink[];
        alternates: Alternate[];
        alternatesHasMore?: boolean;
    }>;
    getSequence?(sequenceId: string, options?: RequestOptions): Promise<SequenceFrames>;
    findNearest?(lngLat: LngLat, options?: RequestOptions & {
        radius?: number;
        prefer?: 'best' | 'nearest';
    }): Promise<ImageStub | null>;
    getDetections?(id: ImageId, options?: RequestOptions): Promise<Detection[]>;
    /** Old links that count positions in an older list. */
    resolve?(ref: {
        sequenceId: string;
        legacyIndex: number;
    }, options?: RequestOptions): Promise<ImageId | null>;
    coverage?(): CoverageSource | null;
    /** Https link to a report page; the report control opens it when onReport is not set. */
    reportUrl?(image: ImageNode): string | null;
    /** Asks for places in an image to be blurred. Resolves when the request has arrived, not when it is done. */
    requestBlur?(request: BlurRequest, options?: RequestOptions): Promise<void>;
    /**
     * Canonical https page for this image and view; used by share() and the report context before
     * getPermalink().
     */
    permalink?(image: ImageNode, view: View): string | null;
    /**
     * The provider applies it to its own 'tile' and 'data' requests; the Viewer applies it to 'image' requests
     * of this provider's images.
     */
    transformRequest?: TransformRequest;
    destroy?(): void;
}
export interface ProviderRequestOptions {
    /**
     * For data, tile and image requests; 'include' needs an explicit Access-Control-Allow-Origin on the host.
     */
    credentials?: 'omit' | 'same-origin' | 'include';
    /** Becomes the provider's transformRequest. */
    transformRequest?: TransformRequest;
}
/** Credentials default 'omit'. */
export interface MapilioOptions extends ProviderRequestOptions {
    /** Default 'https://geo.mapilio.com/map/{x}/{y}/{z}'. */
    tileUrl?: string;
    /** Default 17. */
    tileZoom?: number;
    /** Default 'https://geo.mapilio.com/mapilio/ows'. */
    wfsUrl?: string;
    /**
     * Default 'https://cdn.mapilio.com', which never gets more than three image requests at once. Name a cache of
     * your own here if you put one in front.
     */
    imageHost?: string;
    /** Default 'https://end.mapilio.com'; used only to resolve legacy sequence links and to send requestBlur(). */
    legacyApiUrl?: string;
    /** Https template with {id}; default none: the report control then needs onReport. */
    reportUrl?: string;
    /** Default 'Mapilio'; the SDK states no licence on its own. */
    attribution?: string;
}
/**
 * `raw` of nodes and stubs from mapilio(): one shape, whether the record came from a point tile or from WFS.
 */
export interface MapilioRecord {
    id: number;
    sequence_uuid: string;
    heading: number | null;
    fov: number | null;
    /** 'WIDTHxHEIGHT' as stored. */
    resolution: string | null;
    capture_time: string | null;
    filename: string;
    uploaded_hash: string;
    created_by_id: number | null;
    device_make: string | null;
    device_model: string | null;
    /** Further properties of the layer, passed through. */
    [property: string]: unknown;
}
/** Credentials default 'omit'. */
export interface MapilioApiOptions extends ProviderRequestOptions {
    /** For example 'https://api.example/api/v1'; the provider appends '/imagery/…'. */
    baseUrl: string;
    /** Sent as ?key=; never in a header. */
    key?: string;
    /** The optional graph tile endpoint exists; enables coverage(); default false. */
    graphTiles?: boolean;
    attribution?: string;
}
export interface StaticItem {
    id: ImageId | number;
    lngLat: LngLat;
    /** One image file, or `source`. */
    url?: string;
    source?: ImageSource;
    previewUrl?: string;
    /**
     * Default: by the size rule (2:1 and ≥ 4000 px wide = equirectangular). Links and lists follow `width` and `height`
     * or `source`, and take an image that states none of them for a flat photo.
     */
    projection?: Projection;
    width?: number;
    height?: number;
    hfov?: number;
    /** Bearing of the image centre. */
    bearing?: number;
    /** Camera tilt above the horizon; used where `grade` is 'A' or 'B'. */
    pitch?: number;
    /** Positive when the right side dips; used where `grade` is 'A' or 'B'. */
    roll?: number;
    /**
     * How far the pose can be trusted. 'A' and 'B': it was measured, so overlays at coordinates show without a lower
     * `minPoseTier`; 'C': stated by the camera; 'D': a guess. Default 'C' where there is a bearing.
     */
    grade?: PoseGrade;
    cameraHeight?: number;
    capturedAt?: string;
    /** Items of one sequence keep the order of the list, or of `frame` when every item has one. */
    sequenceId?: string;
    frame?: number;
    links?: Array<{
        imageId: ImageId | number;
        kind?: LinkKind;
    }>;
    attribution?: string;
    license?: {
        id?: string;
        name?: string;
        url?: string;
    };
    description?: string;
}
export interface GeoJsonFeature {
    type: 'Feature';
    id?: string | number;
    geometry: {
        type: string;
        coordinates: unknown;
    } | null;
    properties: Record<string, unknown> | null;
}
export interface GeoJsonObject {
    type: string;
    features?: GeoJsonFeature[];
    [key: string]: unknown;
}
/** Credentials default 'same-origin'. */
export interface StaticOptions extends ProviderRequestOptions {
    /** Array, FeatureCollection of points (properties as StaticItem), or the URL of either. */
    items: StaticItem[] | GeoJsonObject | string;
    /** 'auto': those of the item where it has any, else worked out from the positions; default 'auto'. */
    links?: 'auto' | 'items' | 'none';
    attribution?: string;
}
/** Credentials default 'same-origin'. */
export interface StacOptions extends ProviderRequestOptions {
    /** STAC API landing page; needs stac_version 1.x and a search link. */
    url: string;
    /** Limit searches to these collections. */
    collections?: string[];
    attribution?: string;
}

// ---- types/react.d.ts ----

import type * as React from 'react';
import type { ViewerError } from './errors.js';
import type { ViewerEventMap } from './events.js';
import type { ViewerOptions } from './options.js';
import type { Viewer } from './viewer.js';
export interface MapilioViewerProps extends Omit<ViewerOptions, 'container' | 'host'> {
    /** Class of the wrapper div, which is the viewer's host element. */
    className?: string;
    /** Style of the wrapper div; give it a height here or through the class. */
    style?: React.CSSProperties;
    /**
     * Light-DOM children of the host: fallback content, or host controls when they carry a `slot` attribute.
     */
    children?: React.ReactNode;
    onReady?: (viewer: Viewer) => void;
    onLoad?: (event: ViewerEventMap['load']) => void;
    onImage?: (event: ViewerEventMap['image']) => void;
    onSequence?: (event: ViewerEventMap['sequence']) => void;
    onView?: (event: ViewerEventMap['view']) => void;
    onLinks?: (event: ViewerEventMap['links']) => void;
    onAlternates?: (event: ViewerEventMap['alternates']) => void;
    onNavigate?: (event: ViewerEventMap['navigate']) => void;
    onPlayback?: (event: ViewerEventMap['playback']) => void;
    onQuality?: (event: ViewerEventMap['quality']) => void;
    onSceneClick?: (event: ViewerEventMap['sceneclick']) => void;
    onOverlayClick?: (event: ViewerEventMap['overlayclick']) => void;
    onGestureHint?: (event: ViewerEventMap['gesturehint']) => void;
    onFullscreen?: (event: ViewerEventMap['fullscreen']) => void;
    onMotion?: (event: ViewerEventMap['motion']) => void;
    onResize?: (event: ViewerEventMap['resize']) => void;
    onRenderer?: (event: ViewerEventMap['renderer']) => void;
    onError?: (error: ViewerError) => void;
}

// ---- types/strings.d.ts ----

import type { en } from '../locales/en.js';
/** Every key of the English catalogue, 'Namespace.Key'. */
export type StringKey = keyof typeof en;
/** Values may hold {name} placeholders. */
export type Strings = Record<StringKey, string>;

// ---- types/urlstate.d.ts ----

import type { LngLat } from './geo.js';
import type { MoveTarget } from './nav.js';
import type { ViewerOptions } from './options.js';
import type { ViewTarget } from './view.js';
export interface UrlState {
    target?: MoveTarget;
    view?: ViewTarget;
    lookAt?: LngLat;
    options?: Partial<Omit<ViewerOptions, 'container' | 'host' | 'provider'>>;
    accent?: string;
    api?: boolean;
    origin?: string;
    cid?: string;
    bridge?: {
        kind: 'rn' | 'webkit' | 'android' | 'object';
        object?: string;
    };
}

// ---- types/view.d.ts ----

import type { LngLat } from './geo.js';
import type { PoseTier } from './image.js';
export interface View {
    /** True-north bearing of the view centre; relative to the image centre when the tier is 'none'. */
    bearing: number;
    /** Degrees above the horizon. */
    pitch: number;
    /** Degrees along the longer side of the viewport. */
    fov: number;
}
export type ViewTarget = Partial<View> & {
    /**
     * Horizontal field of view, as an alternative to `fov`; converted for the viewport of the moment;
     * `fov` wins when both are given.
     */
    hfov?: number;
};
export interface ViewState extends View {
    /** Horizontal field of view of the viewport. */
    hfov: number;
    /** Vertical field of view of the viewport. */
    vfov: number;
    /** View centre relative to the image centre, (−180, 180]. */
    yaw: number;
    /** Zoom limits in force for this image and viewport. */
    minFov: number;
    /** Zoom limits in force for this image and viewport. */
    maxFov: number;
    /** Viewer width, CSS px. */
    width: number;
    /** Viewer height, CSS px. */
    height: number;
    /** Drawing-buffer pixels per CSS px in use now. */
    pixelRatio: number;
    /** True over a flat photo. Its view keeps lines straight however wide it is; that of a panorama bends them from 90° on. */
    flat: boolean;
    /** How far `bearing` can be trusted for a map cone. */
    bearingAccuracy: PoseTier;
}
export interface AnimationOptions {
    /** In ms; 0 applies at once; ignored (0) under reduced motion. */
    duration?: number;
    /** Aborting stops the animation where it is. */
    signal?: AbortSignal;
}
export interface Unprojected {
    /** World direction under the point. */
    bearing: number;
    /** World direction under the point. */
    pitch: number;
    /** The same direction relative to the image. */
    sphere: {
        yaw: number;
        pitch: number;
    };
    /** Null outside a flat photo. */
    image: {
        u: number;
        v: number;
    } | null;
    /**
     * Ground-plane hit; null above the horizon, beyond 30 m, inside the part of the ground the carrier
     * hides (`pose.hiddenBelow`), and where the pose or the camera model does not allow it.
     */
    ground: {
        distance: number;
        lngLat: LngLat | null;
    } | null;
    /** Accuracy class of `bearing` and `ground`. */
    accuracy: PoseTier;
}

// ---- types/viewer.d.ts ----

import type { CoreHandle, SnapshotOptions } from './core.js';
import type { Emitter, ViewerEventMap } from './events.js';
import type { LngLat, ScreenPoint } from './geo.js';
import type { ImageId, ImageNode, PoseTier } from './image.js';
import type { Alternates, MoveOptions, MoveTarget, NavLink, PlaybackState, PlayOptions, PoseCorrection, SequenceFrames, StepDirection } from './nav.js';
import type { KeyAction, ViewerOptions, ViewerUpdatableOptions } from './options.js';
import type { Overlay, OverlayPosition } from './overlay.js';
import type { ImageryProvider } from './provider.js';
import type { AnimationOptions, Unprojected, ViewState, ViewTarget } from './view.js';
export interface ViewerState {
    imageId: ImageId | null;
    bearing: number;
    pitch: number;
    fov: number;
    lngLat: LngLat | null;
    sequenceId: string | null;
    /** Place of the image in its sequence list, once the list is known. */
    position: number | null;
    /** Public frames of the sequence, once known. */
    count: number | null;
    playing: boolean;
    fullscreen: boolean;
    /** Device-orientation control is on. */
    motion: boolean;
}
export interface QualityState {
    /** The option. */
    quality: 'auto' | 'high' | 'low';
    /** What comes of it now: whether the sharp parts of a photo are loaded. */
    hd: boolean;
}
export interface Capabilities {
    /** False = static mode. */
    webgl2: boolean;
    fullscreen: 'native' | 'pseudo' | 'none';
    motion: 'available' | 'needs-permission' | 'unavailable';
    /** 'native' also while `onShare` is set. */
    share: 'native' | 'clipboard' | 'none';
    /** A report hook or URL exists. */
    report: boolean;
    /** Somebody takes requests to blur a place, the application or the provider, and there is a renderer to mark it on. */
    blur: boolean;
    /** The provider knows what is in its images, and there is a renderer to draw it. */
    detections: boolean;
    /** Links can open a new browsing context. False in a sandbox without allow-popups, or of which nobody can tell. */
    popups: boolean;
}
export interface ReportContext {
    image: ImageNode;
    view: ViewState;
    permalink: string;
}
export interface ShareOptions {
    /** Default: the label of the viewer, that is the `label` option, else its localised default. */
    title?: string;
    /** Default: the text of the attribution line. */
    text?: string;
    /** Share a picture file where the platform allows. */
    snapshot?: boolean;
}
export interface SharePayload {
    url: string;
    title: string;
    text: string;
}
export interface LinkRequest {
    url: string;
    kind: 'attribution' | 'license' | 'report' | 'permalink';
}
export interface Viewer {
    /** Resolves with the `ready` event; never rejects; later callers get a resolved promise. */
    readonly ready: Promise<void>;
    readonly core: CoreHandle;
    /**
     * Shadow host of the UI: the `host` option, or a div with class 'mapilio-viewer' appended to the container.
     */
    readonly element: HTMLElement;
    /** The provider in use: the object passed in, or its wrapped form. */
    readonly provider: ImageryProvider;
    /** Begin loading now: ends the poster state and overrides the wait for visibility. */
    start(): void;
    /**
     * Resolves when the image is shown; latest call wins; the current image resolves at once and emits nothing.
     */
    moveTo(target: MoveTarget, options?: MoveOptions): Promise<ImageNode>;
    /** Null when no link fits the direction or no image is shown. */
    step(direction: StepDirection, options?: MoveOptions): Promise<ImageNode | null>;
    getImage(): ImageNode | null;
    /** Null while the links of the current image are not computed. */
    getLinks(): NavLink[] | null;
    getAlternates(): Alternates | null;
    /** Frames of the current sequence, from the cache behind the `sequence` event. */
    getSequence(): Promise<SequenceFrames | null>;
    getView(): ViewState;
    /** Before the first image it changes the initial view. */
    setView(view: ViewTarget, options?: AnimationOptions): Promise<void>;
    /**
     * Resolves with the accuracy class; rejects 'pose_insufficient' at tier 'none' and 'not_ready' before the first
     * image.
     */
    lookAt(lngLat: LngLat, options?: AnimationOptions): Promise<PoseTier>;
    zoomIn(): void;
    zoomOut(): void;
    project(position: OverlayPosition): ScreenPoint | null;
    unproject(point: ScreenPoint): Unprojected | null;
    play(options?: PlayOptions): void;
    pause(): void;
    getPlayback(): PlaybackState;
    getQuality(): QualityState;
    addOverlay<T extends Overlay>(overlay: T): T;
    removeOverlay(overlay: Overlay | string): void;
    /**
     * Adds or replaces the entry for that sequence or image; applies at once to the shown image when it matches.
     */
    setPoseCorrection(correction: PoseCorrection): void;
    removePoseCorrection(match: {
        sequenceId?: string;
        imageId?: ImageId;
    }): void;
    getPoseCorrections(): PoseCorrection[];
    /**
     * Call inside a user gesture; resolves false when permission is refused or a later call has turned it off;
     * rejects only with 'unsupported'.
     */
    setMotion(active: boolean): Promise<boolean>;
    /** Native where possible, else pseudo-fullscreen; the `fullscreen` event names the mode. */
    setFullscreen(active: boolean): Promise<void>;
    getCapabilities(): Capabilities;
    getKeyMap(): Record<KeyAction, string[] | false>;
    getState(): ViewerState;
    /**
     * The baseUrl (default: the page URL) with image, bearing, pitch and fov merged into its query, less what belongs to
     * this visit of the page; never writes the page URL.
     */
    getPermalink(baseUrl?: string): string;
    /** The attribution line is always drawn. */
    snapshot(options?: Omit<SnapshotOptions, 'attribution'>): Promise<Blob>;
    /** The `onShare` option, else Web Share, else clipboard; a dismissed share sheet resolves 'cancelled'. */
    share(options?: ShareOptions): Promise<'shared' | 'copied' | 'cancelled'>;
    /**
     * Read the custom properties again; also runs on setOptions({ theme }) and on colour-scheme and forced-colours
     * changes.
     */
    refreshTheme(): void;
    setOptions(options: ViewerUpdatableOptions): void;
    resize(): void;
    focus(): void;
    destroy(): void;
    on: Emitter<ViewerEventMap>['on'];
    once: Emitter<ViewerEventMap>['once'];
    off: Emitter<ViewerEventMap>['off'];
}
export interface ViewerConstructor {
    new (options: ViewerOptions): Viewer;
    readonly prototype: Viewer;
}
/** The viewer as the default UI sees it. */
export type ViewerApi = Viewer;
