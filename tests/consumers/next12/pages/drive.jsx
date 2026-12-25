import { useState } from 'react';
import { staticProvider } from '@mapilio/viewer/providers';
import { MapilioViewer } from '@mapilio/viewer/react';

const PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAN0lEQVR42u3PQQkAAAgEsMtpEpOY1ww+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQErhYsBkCmsNKJ+AAAAABJRU5ErkJggg==';

const items = [];
for (let i = 0, x = 0, y = 0; i < 18; i++) {
  items.push({ id: `${i}`, sequenceId: 'bend', url: PHOTO, width: 64, height: 32, projection: 'equirectangular', lngLat: [x / 111320, y / 111320] });
  const turned = (i * 12 * Math.PI) / 180;
  x += 1.7 * Math.sin(turned);
  y += 1.7 * Math.cos(turned);
}
const provider = staticProvider({ items });

export default function Drive() {
  const [shown, setShown] = useState([]);
  return (
    <main data-shown={shown.join(' ')}>
      <MapilioViewer
        style={{ height: 300 }}
        provider={provider}
        image="0"
        speed={4}
        onImage={({ image }) => setShown((ids) => [...ids, image.id])}
      />
    </main>
  );
}
