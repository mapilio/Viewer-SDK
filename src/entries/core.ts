import { CustomLayer as CustomLayerClass, Marker as MarkerClass } from '../core/scene/items.ts';
import { CoreViewer as CoreViewerClass } from '../core/viewer.ts';
import type {
  CoreViewer as CoreViewerType,
  CoreViewerConstructor,
  CustomLayer as CustomLayerType,
  CustomLayerConstructor,
  Marker as MarkerType,
  MarkerConstructor,
} from '../types/index.ts';

export interface CoreViewer extends CoreViewerType {}
export const CoreViewer: {
  new (...args: ConstructorParameters<CoreViewerConstructor>): CoreViewer;
  readonly prototype: CoreViewer;
} = CoreViewerClass;

export interface Marker extends MarkerType {}
export const Marker: {
  new (...args: ConstructorParameters<MarkerConstructor>): Marker;
  readonly prototype: Marker;
} = MarkerClass;

export interface CustomLayer extends CustomLayerType {}
export const CustomLayer: {
  new (...args: ConstructorParameters<CustomLayerConstructor>): CustomLayer;
  readonly prototype: CustomLayer;
} = CustomLayerClass;

export { mapilioFileUrl, mapilioSource } from '../shared/mapilio-source.ts';
export { isViewerError, ViewerError } from './errors.ts';
export type {
  AnimationOptions,
  CameraModel,
  CoreEventMap,
  CoreOptions,
  DeviceClass,
  DrawFrame,
  Emitter,
  ErrorCode,
  GroundCursor,
  GroundMarker,
  ImageDescriptor,
  ImageId,
  ImageLevel,
  ImageNode,
  ImageSource,
  ImageStub,
  KeyAction,
  KeyMap,
  LinkKind,
  LngLat,
  LoadEvent,
  NavLink,
  Overlay,
  OverlayClickEvent,
  OverlayOptions,
  OverlayPosition,
  OverlayStyle,
  Pose,
  PoseGrade,
  PoseTier,
  Projection,
  ProviderNode,
  RendererEvent,
  RequestKind,
  RequestParameters,
  SceneClickEvent,
  ScreenPoint,
  ShowOptions,
  SnapshotOptions,
  TransformRequest,
  Unprojected,
  Unsubscribe,
  View,
  ViewEvent,
  ViewState,
  ViewTarget,
} from '../types/index.ts';
