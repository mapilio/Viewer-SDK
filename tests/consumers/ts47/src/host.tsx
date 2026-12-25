import * as React from 'react';
import {
  applyUrlState,
  Box,
  CustomLayer,
  DetectionsLayer,
  formatUrlState,
  GeoJsonLayer,
  isViewerError,
  Marker,
  parseUrlState,
  Polygon,
  Polyline,
  version,
  Viewer,
  ViewerError,
} from '@mapilio/viewer';
import type {
  CoreHandle,
  Detection,
  ErrorCode,
  ImageNode,
  ImageryProvider,
  MoveTarget,
  NavLink,
  Overlay,
  OverlayPath,
  Strings,
  UrlState,
  ViewerEventMap,
  ViewerOptions,
  ViewState,
} from '@mapilio/viewer';
import { CoreViewer, mapilioFileUrl, mapilioSource } from '@mapilio/viewer/core';
import type { CoreOptions, GroundMarker, ImageDescriptor, KeyMap } from '@mapilio/viewer/core';
import { MapilioViewerElement } from '@mapilio/viewer/element';
import type { MapilioViewerEventMap } from '@mapilio/viewer/element';
import { connectEmbed, createEmbed } from '@mapilio/viewer/embed';
import type { EmbedClient, EmbedMethodMap, ImageSummary } from '@mapilio/viewer/embed';
import english, { en } from '@mapilio/viewer/locales/en';
import turkish, { tr } from '@mapilio/viewer/locales/tr';
import { attachMap } from '@mapilio/viewer/map';
import type { MapAdapter, MapLike } from '@mapilio/viewer/map';
import { mapilio, mapilioApi, stac, staticProvider, withClientGraph } from '@mapilio/viewer/providers';
import type { ProviderNode, StaticItem } from '@mapilio/viewer/providers';
import { MapilioViewer } from '@mapilio/viewer/react';
import type { MapilioViewerProps } from '@mapilio/viewer/react';

type IsAny<T> = 0 extends 1 & T ? true : false;
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const typed: [
  IsAny<Viewer>,
  IsAny<CoreViewer>,
  IsAny<MapilioViewerElement>,
  IsAny<MapilioViewerProps>,
  IsAny<MapAdapter>,
  IsAny<EmbedClient>,
  IsAny<ImageryProvider>,
  IsAny<Strings>,
] = [false, false, false, false, false, false, false, false];

export const shapes: [
  Same<MapilioViewerEventMap['image'], CustomEvent<ViewerEventMap['image']>>,
  Same<EmbedMethodMap['step']['result'], ImageSummary | null>,
  Same<Viewer['core'], CoreHandle>,
  'show' extends keyof CoreHandle ? true : false,
] = [true, true, true, false];

export const catalogues: Strings[] = [en, tr, english, turkish];

const items: StaticItem[] = [
  { id: 'a', lngLat: [-40.01, 30.02], url: '/tour/a.jpg', bearing: 90 },
  { id: 2, lngLat: [-40.0101, 30.02], url: '/tour/b.jpg', links: [{ imageId: 'a', kind: 'prev' }] },
];

export const providers: ImageryProvider[] = [
  mapilio(),
  mapilio({
    tileZoom: 16,
    transformRequest: (url, kind) => (kind === 'tile' ? { url, credentials: 'omit' } : undefined),
  }),
  mapilioApi({ baseUrl: 'https://imagery.example/api/v1', key: 'public' }),
  staticProvider({ items, links: 'auto' }),
  stac({ url: 'https://stac.example/', collections: ['street'] }),
];

class ArchiveProvider implements ImageryProvider {
  readonly name = 'archive';
  readonly attribution = 'City archive';
  readonly capabilities: ImageryProvider['capabilities'] = {
    links: 'client',
    alternates: 'client',
    nearest: false,
    sequences: false,
    detections: false,
    coverage: false,
    poseQuality: false,
    imageTiles: false,
    report: false,
    blur: false,
    batchSize: 1,
    maxRadius: 100,
    headingSemantics: 'image',
  };

  async getImage(id: string): Promise<ProviderNode> {
    return {
      id,
      lngLat: [-40.01, 30.02],
      capturedAt: null,
      capturedAtBasis: 'unknown',
      camera: { projection: 'equirectangular', width: 4096, height: 2048 },
      pose: {
        bearing: 90,
        bearingSource: 'direct',
        travelBearing: null,
        mountOffset: 0,
        pitch: 0,
        roll: 0,
        cameraHeight: 2,
        cameraHeightSource: 'assumed',
        hiddenBelow: 0,
        hiddenBelowSource: 'assumed',
        grade: null,
      },
      source: {
        key: id,
        width: 4096,
        height: 2048,
        levels: [{ width: 2048, height: 1024, url: `/archive/${id}.jpg` }],
      },
      sequence: null,
    };
  }

  async getNear() {
    return [];
  }
}

const options: ViewerOptions = {
  container: 'street',
  provider: withClientGraph(new ArchiveProvider()),
  target: { lngLat: [-40.01, 30.02], radius: 30, prefer: 'nearest' },
  view: { bearing: 120, hfov: 90 },
  controls: { share: false, compass: true },
  strings: { ...tr, 'Viewer.Label': 'Sokak' },
  keyboard: { next: ['n'], help: false },
  speed: 2,
  onShare: ({ url, title }) => console.log(url, title),
  contributorName: async (image) => image.contributor?.name,
};

const roof: OverlayPath = { space: 'sphere', points: [[0, 0], [10, 0], [10, 10]] };
const kerb: OverlayPath = { space: 'geo', points: [[-40.01, 30.02], [-40.02, 30.02, 1]] };

export async function openViewer(detections: Detection[]): Promise<Overlay[]> {
  const viewer = new Viewer(options);

  const stop = viewer.on('image', ({ image, previous }) => {
    const [lng, lat]: [number, number] = image.lngLat;
    console.log(lng, lat, previous?.id, image.capturedAt?.slice(0, 10));
  });
  viewer.on('view', ({ bearing, hfov, imageId, moving }) => console.log(bearing + hfov, imageId, moving));
  viewer.once('ready', ({ renderer, capabilities }) => console.log(renderer === 'static', capabilities.fullscreen));
  viewer.on('error', (error: ViewerError) => console.log(error.fatal, error.status));
  viewer.on('overlayclick', ({ overlay, item, source }) => console.log(overlay.id, item, source === 'keyboard'));
  viewer.on('navigate', ({ phase, error }) => {
    if (phase === 'cancel' && error?.code === 'superseded') stop();
  });

  await viewer.ready;
  const target: MoveTarget = { sequenceId: 'sequence-1', position: 3 };
  const image: ImageNode = await viewer.moveTo(target, { lookAt: [-40.02, 30.02], transition: 'fade' });
  const next: ImageNode | null = await viewer.step('forward');
  const links: NavLink[] | null = viewer.getLinks();
  const view: ViewState = viewer.core.getView();
  console.log(image.id, next?.id, links?.[0]?.kind, view.yaw, version);

  const labels = { stop: 'Stop sign' };
  const signs = viewer.addOverlay(new DetectionsLayer({ source: 'manual', labels, icon: () => null }));
  signs.setData(image.id, detections).highlight(detections[0]?.key ?? null);

  return [
    signs,
    viewer.addOverlay(new Box({ box: [0.4, 0.4, 0.6, 0.6], label: 'Exit' })).setStyle({ stroke: '#fff' }),
    viewer.addOverlay(new Marker({ position: { space: 'geo', lngLat: [-40.01, 30.02], alt: 2 }, anchor: 'bottom' })),
    viewer.addOverlay(new Polygon({ path: roof })).setPath(roof),
    viewer.addOverlay(new Polyline({ path: kerb, edges: 'geodesic' })),
    viewer.addOverlay(
      new GeoJsonLayer({
        geojson: { type: 'FeatureCollection', features: [] },
        style: (feature) => ({ fill: feature.properties ? '#0a7' : '#777' }),
      }),
    ),
    viewer.addOverlay(
      new CustomLayer({
        draw: (ctx, frame) => {
          const point = frame.project({ space: 'image', u: 0.5, v: 0.5 });
          if (point) ctx.fillRect(point.x, point.y, 4, 4);
        },
      }),
    ),
  ];
}

export async function openCore(container: HTMLElement): Promise<void> {
  const keys: KeyMap = { reset: ['r'] };
  const settings: CoreOptions = { container, keyboard: keys, minFov: 20, gesture: 'cooperative' };
  const core = new CoreViewer(settings);
  const file = { hash: 'abc123', filename: 'street.jpg' };
  const source = mapilioSource({ ...file, width: 7680, height: 3840 });
  const picture: ImageDescriptor = { id: 100042, source, bearing: 90 };
  const markers: GroundMarker[] = [{ id: 'next', bearing: 90, label: 'Go forward' }];
  await core.show(picture, { transition: { walk: { bearing: 90, distance: 5 } } });
  await core.preload({ url: mapilioFileUrl(file), projection: 'perspective' });
  core.setGroundMarkers(markers);
  core.on('groundmarkerclick', ({ marker }) => console.log(marker.label));
  core.on('keyaction', ({ action, originalEvent }) => console.log(action === 'stepForward', originalEvent.key));
  const picked: Blob = await core.snapshot({ type: 'image/png' });
  console.log(picked.size, core.unproject({ x: 10, y: 10 })?.ground?.distance);
  core.destroy();
}

export async function useElement(): Promise<Viewer> {
  const element = document.createElement('mapilio-viewer');
  element.image = '100042';
  element.controls = { share: false };
  element.lngLat = [-40.01, 30.02];
  element.addEventListener('image', (event) => console.log(event.detail.image.id, event.detail.previous?.id));
  element.addEventListener('error', ({ detail }) => console.log(detail.code));
  element.addEventListener('click', (event) => console.log(event.type));
  console.log(element instanceof MapilioViewerElement);
  return element.whenReady();
}

export async function useEmbed(iframe: HTMLIFrameElement): Promise<string | null> {
  const embed = await connectEmbed(iframe, { timeout: 5000 });
  const image: ImageSummary = await embed.call('moveTo', { target: '100042', options: { view: { pitch: 5 } } });
  await embed.call('setView', { view: { bearing: 270 }, duration: 400 });
  await embed.call('zoomIn');
  const next = await embed.call('step', { direction: 'next' });
  embed.on('image', (data) => console.log(data.image.lngLat[0], data.previousImageId));
  embed.on('reconnect', (ready) => console.log(ready.session, ready.caps.popups));
  const other = await createEmbed('street', { state: { target: '100042' }, title: 'Street' });
  other.destroy();
  return next?.id ?? image.capturedAt;
}

export function useMap(viewer: Viewer, map: MapLike): () => void {
  const adapter: MapAdapter = attachMap(viewer, map, { coverage: true, paint: { dot: { 'circle-radius': 6 } } });
  adapter.setOptions({ follow: false });
  return () => adapter.detach();
}

export async function useUrl(viewer: Viewer): Promise<string> {
  const state: UrlState = parseUrlState('image=100042&bearing=90');
  await applyUrlState(viewer, state);
  return formatUrlState(viewer.getState());
}

export function explain(reason: unknown): ErrorCode | null {
  if (reason instanceof ViewerError || isViewerError(reason)) return reason.code;
  return null;
}

export function Street({ provider }: { provider: ImageryProvider }): JSX.Element {
  const viewer = React.useRef<Viewer>(null);
  const [image, setImage] = React.useState('100042');
  const props: MapilioViewerProps = { ui: 'minimal', className: 'street', provider };
  return (
    <MapilioViewer
      {...props}
      ref={viewer}
      image={image}
      style={{ height: 300 }}
      onReady={(ready) => ready.focus()}
      onImage={(event) => setImage(event.image.id)}
      onError={(error) => console.log(error.code)}
    >
      <button slot="top-start" onClick={() => viewer.current?.play({ speed: 4 })}>
        Play
      </button>
    </MapilioViewer>
  );
}
