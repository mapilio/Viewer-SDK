import {
  Box,
  CustomLayer,
  DetectionsLayer,
  GeoJsonLayer,
  Marker,
  Overlay,
  Polygon,
  Polyline,
  Viewer,
  ViewerError,
} from '@mapilio/viewer';
import { CoreViewer } from '@mapilio/viewer/core';
import { MapilioViewerElement } from '@mapilio/viewer/element';
import { createEmbed } from '@mapilio/viewer/embed';
import english, { en } from '@mapilio/viewer/locales/en';
import turkish, { tr } from '@mapilio/viewer/locales/tr';
import { attachMap } from '@mapilio/viewer/map';
import { mapilio } from '@mapilio/viewer/providers';
import { MapilioViewer } from '@mapilio/viewer/react';

export const viewer = new Viewer({ container: 'street' });
export const core = new CoreViewer({ container: 'street' });
export const marker = new Marker({ position: { space: 'image', u: 0.5, v: 0.5 } });
export const box = new Box({ box: [0, 0, 1, 1] });
export const polygon = new Polygon({ path: { space: 'image', points: [] } });
export const polyline = new Polyline({ path: { space: 'image', points: [] } });
export const places = new GeoJsonLayer({ geojson: { type: 'FeatureCollection', features: [] } });
export const signs = viewer.addOverlay(new DetectionsLayer({ source: 'manual' }));
export const layer = new CustomLayer({ draw() {} });
export const error = new ViewerError('network');
export const element = new MapilioViewerElement();
export const tag = document.createElement('mapilio-viewer');

export const classes = {
  Viewer,
  CoreViewer,
  Overlay,
  Marker,
  Box,
  Polygon,
  Polyline,
  GeoJsonLayer,
  DetectionsLayer,
  CustomLayer,
  ViewerError,
  MapilioViewerElement,
};
export const functions = { attachMap, createEmbed, mapilio };
export const Component = MapilioViewer;

export const provider = mapilio();
export const view = viewer.getView();
export const links = viewer.getLinks();
export const image = viewer.getImage();
export const reason = (value: unknown) => (value instanceof ViewerError ? value : null);
export const labels = [english, en, turkish, tr].map((table) => table['Viewer.Label']);

export class Pin extends Marker {
  pinned = true;
}
export const pin = new Pin({ position: { space: 'image', u: 0.5, v: 0.5 } }).setVisible(false);
