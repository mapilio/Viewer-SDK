import { MapilioViewer } from '@mapilio/viewer/react';
import { createElement, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { hostOf } from './host.js';

const root = createRoot(document.getElementById('street'));

function Street() {
  const [image, setImage] = useState(START);
  return createElement(MapilioViewer, {
    className: 'viewer',
    image,
    onImage: (event) => setImage(event.image.id),
    onReady: (viewer) => {
      window.tour = hostOf(viewer, () => root.unmount());
    },
  });
}

root.render(createElement(StrictMode, null, createElement(Street)));
