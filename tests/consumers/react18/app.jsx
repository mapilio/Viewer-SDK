import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { MapilioViewer } from '@mapilio/viewer/react';

const root = createRoot(document.getElementById('root'));
const ref = React.createRef();
const ready = [];

const street = (
  <MapilioViewer ref={ref} className="street" style={{ height: 300 }} onReady={(viewer) => ready.push(viewer)}>
    <button slot="top-start">Close street</button>
  </MapilioViewer>
);

window.host = {
  ref,
  ready,
  mount: () => root.render(<React.StrictMode>{street}</React.StrictMode>),
  unmount: () => root.unmount(),
  answer: (viewer) => viewer.moveTo('100042').then(() => 'moved', (error) => error.code),
};
