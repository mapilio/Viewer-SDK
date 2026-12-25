// With the package installed: from '@mapilio/viewer' and from '@mapilio/viewer/providers'.
import { Viewer } from '../../dist/esm/index.js';
import { staticProvider } from '../../dist/esm/providers.js';

const viewer = new Viewer({
  container: 'street',
  // Ten pictures of an invented street: one drive in 2024, and one back again in 2026.
  provider: staticProvider({ items: 'images.json', attribution: 'An invented street' }),
  image: 'north-1',
});

const caption = document.getElementById('caption');

viewer.on('image', ({ image }) => {
  caption.textContent = `${image.id}, ${image.capturedAt.slice(0, 10)}`;
});

viewer.on('error', (error) => {
  if (error.fatal) caption.textContent = `The image cannot be shown (${error.code})`;
});
