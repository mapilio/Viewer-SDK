import '@mapilio/viewer/element';
import { hostOf } from './host.js';

const element = document.querySelector('mapilio-viewer');
element.whenReady().then((viewer) => {
  window.tour = hostOf(viewer, () => element.remove());
});
