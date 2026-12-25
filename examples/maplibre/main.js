import { Map } from 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
// With the package installed: from '@mapilio/viewer' and from '@mapilio/viewer/map'.
import { Viewer } from '../../dist/esm/index.js';
import { attachMap } from '../../dist/esm/map.js';

const map = new Map({
  container: 'map',
  zoom: 17,
  center: [0, 0],
  style: {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
  },
});

const viewer = new Viewer({ container: 'street', image: 7490662 });

// Draws the camera and its field of view, follows it, and moves the viewer when somebody clicks on the map.
attachMap(viewer, map, { coverage: true });
