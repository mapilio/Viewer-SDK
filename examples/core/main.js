// With the package installed: from '@mapilio/viewer/core'.
import { CoreViewer } from '../../dist/esm/core.js';

// The core draws pictures and handles input. Which pictures there are, and how they are linked, is up to the page.
const STEP = 8;
const pictures = [1, 2, 3, 4, 5].map((number) => ({
  id: `north-${number}`,
  url: `../pictures/north-${number}.png`,
  projection: 'equirectangular',
  bearing: 0,
}));

const viewer = new CoreViewer({ container: 'street', label: 'An invented street' });
let current = 0;

const arrow = (index, bearing, label) => pictures[index] && { id: String(index), bearing, distance: 5, label };

async function go(index) {
  const forward = index > current;
  const walk = { bearing: forward ? 0 : 180, distance: STEP };
  await viewer.show(pictures[index], { keepView: true, transition: index === current ? 'fade' : { walk } });
  current = index;
  viewer.setGroundMarkers([arrow(index + 1, 0, 'Go north'), arrow(index - 1, 180, 'Go south')].filter(Boolean));
}

viewer.on('groundmarkerclick', ({ marker }) => go(Number(marker.id)).catch(report));

// The core leaves these keys to the page: arrow up and arrow down.
viewer.on('keyaction', ({ action, originalEvent }) => {
  const index = current + (action === 'stepForward' ? 1 : action === 'stepBack' ? -1 : 0);
  if (index === current || !pictures[index]) return;
  originalEvent.preventDefault();
  go(index).catch(report);
});

const readout = document.getElementById('readout');
viewer.on('view', ({ bearing, pitch, fov }) => {
  readout.textContent = `${bearing.toFixed()}° / ${pitch.toFixed()}° / ${fov.toFixed()}°`;
});

const turn = (degrees) => viewer.setView({ bearing: viewer.getView().bearing + degrees }, { duration: 300 });
document.getElementById('left').addEventListener('click', () => turn(-30));
document.getElementById('right').addEventListener('click', () => turn(30));
document.getElementById('in').addEventListener('click', () => viewer.zoomIn());
document.getElementById('out').addEventListener('click', () => viewer.zoomOut());

function report(error) {
  // A newer call of show() replaces the one before.
  if (error.code !== 'superseded') readout.textContent = error.message;
}

go(0).catch(report);
