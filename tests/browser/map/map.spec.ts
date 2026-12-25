import { expect, test } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import { PRODUCTION_HOSTS } from '../../fixtures/world.ts';
import type {} from './pages/map.ts';

test.use({ worldOptions: { ...PRODUCTION_HOSTS, fileWidth: 1024 } });

const DRIVE = sequence('main-east').points;
const id = (i: number): string => String(DRIVE[i]!.id);

test('the map follows the default viewer, moves it, and is left as it was', async ({ page, network }) => {
  await page.goto('/tests/browser/map/pages/map.html');
  await page.waitForFunction(() => 'mapBench' in window);
  const seen = await page.evaluate(
    async ([first, there]) => {
      const { attachMap, FakeMap, mapilio, Viewer } = window.mapBench;
      const map = new FakeMap();
      const style = map.ids;
      const viewer = new Viewer({ container: 'street', image: first, ui: 'none' });
      attachMap(viewer, map, { coverage: true });
      const camera = () => [...map.sources].find(([name]) => name.endsWith('-camera'))![1].data!.features;
      const dot = (): number[] => camera().find(({ geometry }) => geometry.type === 'Point')!.geometry.coordinates.map((value: number) => +value.toFixed(6));
      const ended = (): Promise<unknown> => new Promise((resolve) => viewer.on('navigate', ({ phase }) => phase === 'end' && setTimeout(resolve, 50)));
      const drawn = (): Promise<unknown> => new Promise((resolve) => viewer.once('view', () => setTimeout(resolve)));

      await ended();
      const opened = { dot: dot(), place: viewer.getState().lngLat!.map((value) => +value.toFixed(6)), shapes: camera().length, layers: map.ids.length - style.length };
      const cone = JSON.stringify(camera());
      const turned = drawn();
      await viewer.setView({ bearing: viewer.getView().bearing + 90 });
      await turned;
      const isTurned = JSON.stringify(camera()) !== cone;

      const moved = ended();
      map.fire('click', { lngLat: { lng: there[0], lat: there[1] } });
      await moved;
      const pressed = { id: viewer.getImage()!.id, dot: dot(), place: viewer.getState().lngLat!.map((value) => +value.toFixed(6)) };

      const emptied = new Promise<void>((resolve) => viewer.on('view', ({ imageId }) => imageId === null && resolve()));
      viewer.setOptions({ provider: { ...mapilio(), getImage: () => Promise.reject(Object.assign(new Error('none'), { name: 'ViewerError', code: 'image_not_found' })) } });
      await emptied;
      const empty = camera().length;
      viewer.destroy();
      return { opened, isTurned, pressed, empty, left: [map.ids.join() === style.join(), map.sources.size, map.listening] };
    },
    [id(5), [...DRIVE[12]!.lngLat]] as const,
  );
  expect(seen.opened.dot).toEqual(seen.opened.place);
  expect(seen.opened).toMatchObject({ shapes: 2, layers: 4 });
  expect(seen.isTurned).toBe(true);
  expect(seen.pressed.id).not.toBe(id(5));
  expect(seen.pressed.dot).toEqual(seen.pressed.place);
  expect(Math.hypot(...seen.pressed.place.map((value, i) => value - DRIVE[12]!.lngLat[i]!))).toBeLessThan(0.0005);
  expect(seen).toMatchObject({ empty: 0, left: [true, 0, 0] });
  await network.quiet();
});
