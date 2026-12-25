// The development page:  npm run serve  and open /examples/dev/.
// Press the road or a mark on it to go there, drag to turn, and let it play.
// ?image=<id> opens another image of the town, ?markers=pad or none marks the ways on differently, ?ui=none takes
// the interface away, and ?throttled asks for pictures as slowly as the public host needs.

import { mapilio } from '../../src/data/mapilio/provider.ts';
import type { StepDirection, ViewerOptions } from '../../src/types/index.ts';
import { Viewer } from '../../src/viewer/viewer.ts';

const query = new URLSearchParams(location.search);
const town = `${location.origin}/town`;

const provider = mapilio({ tileUrl: `${town}/geo/map/{x}/{y}/{z}`, wfsUrl: `${town}/geo/mapilio/ows`, legacyApiUrl: `${town}/legacy`, imageHost: `${town}/images` });
if (query.has('throttled')) {
  const { getImage } = provider;
  provider.getImage = async (...request) => {
    const node = await getImage(...request);
    return { ...node, source: { ...node.source!, throttled: true, maxConcurrent: 3 } };
  };
}

const viewer = new Viewer({
  container: 'street',
  image: query.get('image') ?? '900000010',
  provider,
  label: 'Street',
  linkMarkers: (query.get('markers') ?? 'road') as ViewerOptions['linkMarkers'],
  ui: (query.get('ui') ?? 'full') as ViewerOptions['ui'],
});

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const began = performance.now();
const say = (line: string): void => byId('events').prepend(`${((performance.now() - began) / 1000).toFixed(2)} s  ${line}\n`);

viewer.on('load', ({ imageId, stage, complete, limited }) => say(`load ${stage}  ${imageId}${complete ? '' : '  incomplete'}${limited ? '  limited' : ''}`));
viewer.on('sceneclick', ({ targetImageId, bearing }) => say(`press at ${bearing.toFixed(0)}  ${targetImageId ?? 'nothing there'}`));
viewer.on('navigate', ({ phase, cause, to, error }) => say(`navigate ${phase}  ${to ?? ''}  ${cause}${error ? `  ${error.code}` : ''}`));
viewer.on('playback', ({ state, speed, buffering }) => {
  say(`playback ${state}  x${speed}${buffering ? '  buffering' : ''}`);
  document.querySelector('[data-do="play"]')!.textContent = state === 'playing' ? 'Pause' : 'Play';
});
viewer.on('image', ({ image }) => say(`image  ${image.id}  ${image.camera.width}x${image.camera.height}  ${image.capturedAt}`));
viewer.on('links', ({ links }) => say(`links  ${links.map(({ kind, imageId, distance }) => `${kind} ${imageId} ${distance.toFixed(1)} m`).join(', ') || 'none'}`));
viewer.on('renderer', ({ state, deviceClass, selfTest }) => say(`renderer ${state}  ${deviceClass}  ${JSON.stringify(selfTest)}`));
viewer.on('error', ({ code, message }) => say(`error ${code}  ${message}`));

const show = (): void => {
  const { bearing, pitch, fov, yaw, width, height, pixelRatio, bearingAccuracy } = viewer.getView();
  const { imageId, position, count } = viewer.getState();
  byId('state').textContent = [
    `image    ${imageId ? `${imageId}, number ${(position ?? NaN) + 1} of ${count} in its sequence` : 'none'}`,
    `bearing  ${bearing.toFixed(1)} (${bearingAccuracy}), ${yaw.toFixed(1)} from the image centre`,
    `pitch    ${pitch.toFixed(1)}`,
    `fov      ${fov.toFixed(1)}`,
    `size     ${width}x${height} at ${pixelRatio.toFixed(2)}`,
  ].join('\n');
};
for (const type of ['view', 'sequence', 'image'] as const) viewer.on(type, show);

const turn = (across: number, up = 0) => (): void => {
  const { bearing, pitch } = viewer.getView();
  void viewer.setView({ bearing: bearing + across, pitch: pitch + up }, { duration: 300 });
};
const step = (direction: StepDirection) => (): void => {
  viewer.step(direction).then(
    (image) => image || say(`no ${direction} image`),
    () => {},
  );
};
const actions: Record<string, () => void> = {
  prev: step('prev'),
  next: step('next'),
  play: () => (viewer.getState().playing ? viewer.pause() : viewer.play({ speed: 2 })),
  left: turn(-30),
  right: turn(30),
  up: turn(0, 15),
  down: turn(0, -15),
  in: () => viewer.zoomIn(),
  out: () => viewer.zoomOut(),
};
document.querySelector('nav')!.addEventListener('click', ({ target }) => actions[(target as HTMLElement).dataset.do ?? '']?.());
