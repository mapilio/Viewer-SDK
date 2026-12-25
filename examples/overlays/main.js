// With the package installed: from '@mapilio/viewer' and from '@mapilio/viewer/providers'.
import { Box, GeoJsonLayer, Marker, Polyline, Viewer } from '../../dist/esm/index.js';
import { staticProvider } from '../../dist/esm/providers.js';

const viewer = new Viewer({
  container: 'street',
  provider: staticProvider({ items: '../own-images/images.json', attribution: 'An invented street' }),
  image: 'north-2',
  view: { bearing: 30 },
});

// These directions come from the file, not from a measurement, so places on the ground are good to a few degrees.
// Overlays in geo space ask for 'exact' unless told otherwise.
const minPoseTier = 'approximate';

const overlays = [
  // A place in the world: seen from every picture.
  new Marker({
    position: { space: 'geo', lngLat: [-39.9999429, 45.0001975], alt: 3.4 },
    label: 'Road sign',
    data: 'The road sign',
    minPoseTier,
  }),
  new Polyline({
    path: { space: 'geo', points: [[-39.9999543, 44.99982], [-39.9999543, 45.0005399]] },
    label: 'Kerb',
    data: 'The kerb',
    style: { stroke: '#ffd400', strokeWidth: 4 },
    minPoseTier,
  }),
  new GeoJsonLayer({
    geojson: {
      type: 'Feature',
      properties: { name: 'House number 2' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[-39.9998859, 45.000009], [-39.9997844, 45.000009], [-39.9997844, 45.000117], [-39.9998859, 45.000117], [-39.9998859, 45.000009]]],
      },
    },
    featureLabel: (feature) => feature.properties.name,
    style: { stroke: '#00c2a8', fill: 'rgba(0, 194, 168, .25)' },
    minPoseTier,
  }),
  // A part of one picture, from 0 to 1 of its width and height.
  new Box({ imageId: 'north-2', box: [0.79, 0.49, 0.815, 0.585], label: 'Front door', data: 'The front door' }),
];
for (const overlay of overlays) viewer.addOverlay(overlay);

const caption = document.getElementById('caption');

// `item` is the `data` of an overlay, or the feature of a GeoJSON layer.
viewer.on('overlayclick', ({ item }) => {
  caption.textContent = item.properties?.name ?? item;
});

document.getElementById('switch').addEventListener('change', ({ target }) => {
  for (const overlay of overlays) overlay.setVisible(target.checked);
});
