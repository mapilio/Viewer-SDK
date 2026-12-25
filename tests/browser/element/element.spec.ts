import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/network.ts';
import { MOCK_IMAGE_HOST } from '../../helpers/mock-world.ts';
import { serve } from './bundle.ts';
import type {} from './pages/element.ts';

const EVENTS =
  'ready load image sequence view links alternates navigate playback quality sceneclick overlayclick gesturehint fullscreen motion resize renderer error destroy'.split(' ');

const problems = new WeakMap<Page, string[]>();

test.use({ worldOptions: { images: MOCK_IMAGE_HOST } });

for (const real of [false, true]) {
  test.describe(real ? 'the default viewer' : 'the mock', () => {
    test.beforeEach(async ({ page }) => {
      const seen: string[] = [];
      problems.set(page, seen);
      page.on('pageerror', (error) => seen.push(String(error)));
      page.on('console', (message) => message.type() === 'error' && seen.push(message.text()));
      await serve(page, 'tests/browser/element/pages/element.ts', { real });
      await page.goto('/tests/browser/element/pages/element.html');
      await page.waitForFunction(() => 'elementBench' in window);
    });

    test.afterEach(({ page }) => expect(problems.get(page)).toEqual([]));

    test('markup and properties from before the definition are taken over', async ({ page }) => {
      await expect(page.getByText('Open the photo')).toBeVisible();
      const seen = await page.evaluate(async () => {
        const { first, define, provider, ids, viewer } = window.elementBench;
        Object.assign(first, { image: ids[4], provider, speed: 2 });
        define();
        await first.whenReady();
        const { given } = viewer(first);
        return {
          upgraded: first instanceof window.elementBench.Class,
          target: given.target,
          view: given.view,
          ui: given.ui,
          speed: given.speed,
          own: Object.keys(first).filter((name) => !name.startsWith('_') && name.length > 2),
          host: given.host === first && first.viewer!.element === first,
          image: first.image,
          provider: given.provider === provider && first.provider === provider,
        };
      });
      expect(seen).toEqual({
        upgraded: true,
        target: '900000004',
        view: { bearing: 120 },
        ui: 'minimal',
        speed: 2,
        own: [],
        host: true,
        image: '900000004',
        provider: true,
      });
      await expect(page.getByText('Open the photo')).toBeHidden();
      await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
    });

    test('every attribute and property of the list reaches the viewer', async ({ page }) => {
      const rows = await page.evaluate(async () => {
        const { define, create, options, viewer, viewers, sequenceId, provider, task } = window.elementBench;
        define();
        const text: Record<string, string> = {
          sequence: sequenceId,
          position: '3',
          lnglat: '-29.9987,44.9975',
          controls: 'zoom -share',
          theme: 'dark',
          gesture: 'greedy',
          quality: 'low',
          transition: 'cut',
          'link-markers': 'pad',
          ui: 'none',
          units: 'imperial',
          start: 'eager',
          'device-class': 'mid',
          lang: 'tr',
          speed: '4',
          label: 'Street',
          'reduced-motion': '1',
          'rest-pitch': '3',
          'photo-fit': 'cover',
        };
        const objects = { provider, strings: { 'Viewer.Label': 'x' }, poseCorrections: [{ imageId: 'a', bearing: 1 }] };
        const rows = [];
        for (const { option, property, attribute, kind, fixed } of options) {
          if (!property) continue;
          const string = text[attribute!] ?? (kind === 'boolean' ? 'false' : '900000007');
          const value: unknown = kind === 'object' ? (objects[property as 'strings'] ?? (() => null)) : undefined;
          const element = create();
          if (property === 'position') element.sequence = sequenceId;
          const set = (): void => {
            if (attribute) element.setAttribute(attribute, string);
            else (element as unknown as Record<string, unknown>)[property] = value;
          };
          set();
          const typed = create();
          if (attribute) (typed as unknown as Record<string, unknown>)[property] = string;
          const [parsed, taken] = [element, typed].map((from) => (from as unknown as Record<string, unknown>)[property]);
          document.body.append(element);
          const { given } = viewer(element);
          const start = given[option === 'image' ? 'target' : option];

          const late = create();
          document.body.append(late);
          await late.whenReady();
          if (property === 'position') late.sequence = sequenceId;
          const { mock } = late.viewer as (typeof viewers)[0];
          (late as unknown as Record<string, unknown>)[property] = attribute
            ? (element as unknown as Record<string, unknown>)[property]
            : value;
          await task();
          const calls = mock.calls.filter(({ method }) => /^(setOptions|moveTo|setView)$/.test(method));
          const [call] = calls;
          const given2 = call?.method === 'setOptions' ? (call.args[0] as Record<string, unknown>)[option] : call?.args[0];
          rows.push({
            property,
            attribute,
            parsed: attribute && parsed,
            typed: attribute && taken,
            inClass: property in window.elementBench.Class.prototype,
            read: (element as unknown as Record<string, unknown>)[property] !== undefined,
            start: JSON.stringify(start ?? null),
            same: kind === 'object' ? start === value && given2 === value : JSON.stringify(start) === JSON.stringify(given2),
            calls: calls.map(({ method }) => method).join(),
            expected: option === 'image' || option === 'target' ? 'moveTo' : option === 'view' ? 'setView' : fixed ? '' : 'setOptions',
          });
          element.remove();
          late.remove();
          if (attribute) {
            element.removeAttribute(attribute);
            if (kind !== 'id' && kind !== 'index' && kind !== 'lnglat' && property !== 'lang' && (element as unknown as Record<string, unknown>)[property] !== undefined) {
              rows.push({ property: `${property} stays`, start: '' });
            }
          }
        }
        return rows;
      });
      expect(rows.length).toBeGreaterThan(44);
      for (const row of rows) {
        expect(row, row.property).toMatchObject({ inClass: true, read: true, calls: row.expected });
        expect(row.start, row.property).not.toBe('null');
        if (row.expected) expect(row.same, row.property).toBe(true);
        if (row.attribute) expect(row.typed, row.property).toEqual(row.parsed);
      }
    });

    test('attributes are read as the table says', async ({ page }) => {
      const seen = await page.evaluate(() => {
        const { define, create } = window.elementBench;
        define();
        const read = (attributes: Record<string, string>, name: string): unknown => (create(attributes) as unknown as Record<string, unknown>)[name];
        const both = create({ lnglat: '1,2', latlng: '4,3' });
        const lngLat = [both.lngLat];
        both.removeAttribute('lnglat');
        lngLat.push(both.lngLat);
        both.removeAttribute('latlng');
        lngLat.push(both.lngLat);
        return {
          on: ['', '1', 'true'].map((text) => read({ autoplay: text }, 'autoplay')),
          off: ['0', 'false'].map((text) => read({ wheel: text }, 'wheel')),
          controls: read({ controls: 'zoom -date-rail' }, 'controls'),
          restPitch: ['auto', '4'].map((text) => read({ 'rest-pitch': text }, 'restPitch')),
          unknown: read({ ui: 'huge' }, 'ui') ?? null,
          none: ['image', 'sequence', 'position', 'lngLat', 'provider'].map((name) => read({}, name)),
          number: (() => {
            const element = create();
            (element as { image: unknown }).image = 42;
            return element.image;
          })(),
          lngLat,
        };
      });
      expect(seen).toEqual({
        on: [true, true, true],
        off: [false, false],
        controls: { zoom: true, dateRail: false },
        restPitch: ['auto', 4],
        unknown: null,
        none: [null, null, null, null, null],
        number: '42',
        lngLat: [[1, 2], [3, 4], null],
      });
    });

    test('the language comes from lang, then from locale', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, create, viewer, task } = window.elementBench;
        define();
        const element = create({ locale: 'tr' });
        document.body.append(element);
        const seen: unknown[] = [viewer(element).given.locale];
        element.lang = 'en-GB';
        await task();
        seen.push(viewer(element).mock.options.locale, element.getAttribute('lang'));
        element.removeAttribute('lang');
        await task();
        return [...seen, viewer(element).mock.options.locale];
      });
      expect(seen).toEqual(['tr', 'en-GB', 'en-GB', 'tr']);
    });

    test('changes made together are one move and one call of setOptions', async ({ page, network }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, sequenceId, ids, task } = window.elementBench;
        define();
        await first.whenReady();
        const { mock } = viewer(first);
        const calls = () => mock.calls.filter(({ method }) => /^(setOptions|moveTo|setView)$/.test(method)).map(({ method, args }) => [method, ...args.filter(Boolean)]);
        first.sequence = sequenceId;
        first.position = 6;
        first.theme = 'dark';
        first.removeAttribute('ui');
        await task();
        const seen = [calls()];
        mock.clear();
        first.lngLat = [-29.99, 44.99];
        first.bearing = 10;
        await task();
        seen.push(calls());
        mock.clear();
        first.image = ids[8]!;
        first.setAttribute('image', ids[8]!);
        await task();
        first.image = ids[8]!;
        first.image = null;
        first.start = 'eager';
        await task();
        seen.push(calls());
        return JSON.stringify(seen);
      });
      expect(JSON.parse(seen)).toEqual([
        [
          ['setOptions', { theme: 'dark' }],
          ['moveTo', { sequenceId: '00000000-0000-4000-8000-000000000001', position: 6 }, {}],
        ],
        [['moveTo', { lngLat: [-29.99, 44.99] }, { view: { bearing: 10 } }]],
        [['moveTo', '900000008', {}]],
      ]);
      expect(network.requests.length > 0).toBe(real);
    });

    test('an equal place is no new request, and null makes room for the same image again', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, ids, task } = window.elementBench;
        define();
        await first.whenReady();
        const { mock } = viewer(first);
        const moves = (): unknown[] => mock.callsTo('moveTo').map(([target]) => target);
        first.lngLat = [-29.99, 44.99];
        await task();
        await mock.move(ids[9]!, 'click');
        mock.clear();
        first.lngLat = [-29.99, 44.99];
        first.label = 'Street';
        await task();
        const equal = moves();
        first.lngLat = [-29.98, 44.99];
        await task();
        const other = moves();
        first.image = ids[4]!;
        await task();
        await mock.move(ids[5]!, 'click');
        mock.clear();
        first.image = null;
        first.image = ids[4]!;
        await task();
        return { equal, other, again: moves(), id: first.viewer!.getImage()!.id };
      });
      expect(seen).toEqual({ equal: [], other: [{ lngLat: [-29.98, 44.99] }], again: ['900000004'], id: '900000004' });
    });

    test('a removed attribute brings the default back', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, task } = window.elementBench;
        define();
        await first.whenReady();
        first.removeAttribute('ui');
        await task();
        const [options] = viewer(first).mock.callsTo('setOptions')[0]! as [object];
        return ['ui' in options, (options as { ui?: string }).ui === undefined];
      });
      expect(seen).toEqual([true, true]);
    });

    test('every event of the viewer is dispatched on the element alone, with its payload', async ({ page }) => {
      const seen = await page.evaluate(async (types) => {
        const { define, first, viewer, task } = window.elementBench;
        const heard: string[] = [];
        const outside: string[] = [];
        const flags = new Set<string>();
        for (const type of types) {
          first.addEventListener(type, (event) => {
            heard.push(type);
            flags.add([event instanceof CustomEvent, event.bubbles, event.composed, event.target === first].join());
          });
          if (type !== 'error') document.addEventListener(type, () => outside.push(type));
        }
        define();
        await first.whenReady();
        await task();
        let id = '';
        first.addEventListener('image', ({ detail }) => (id = detail.image.id));
        await first.viewer!.moveTo(window.elementBench.ids[3]!);
        const { mock } = viewer(first);
        const payload = { kind: 'wheel' } as const;
        let same = false;
        first.addEventListener('gesturehint', ({ detail }) => (same = detail === payload));
        mock.emit('gesturehint', payload);
        for (const type of types) if (!heard.includes(type) && type !== 'destroy') mock.emit(type as 'motion', { active: true });
        first.remove();
        await task();
        return { missing: types.filter((type) => !heard.includes(type)), outside, flags: [...flags], id, same };
      }, EVENTS);
      expect(seen).toEqual({ missing: [], outside: [], flags: ['true,false,false,true'], id: '900000003', same: true });
    });

    test('a move inside the page keeps the viewer, also with changes on the way', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewers, ids, task } = window.elementBench;
        define();
        await first.whenReady();
        const { viewer } = first;
        first.remove();
        first.image = ids[9]!;
        await Promise.resolve();
        document.querySelector('#there')!.append(first);
        await task();
        return [first.viewer === viewer, viewers.length, first.viewer!.getImage()?.id];
      });
      expect(seen).toEqual([true, 1, '900000009']);
    });

    test('after a longer absence a new viewer goes on where the old one was', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, viewers, ids, task } = window.elementBench;
        define();
        const [old] = [await first.whenReady()];
        await old.moveTo(ids[20]!);
        await old.setView({ bearing: 200, pitch: 5, fov: 60 }, { duration: 0 });
        first.remove();
        await task();
        const gone = [first.viewer, viewers[0]!.mock.destroyed, first.shadowRoot!.childElementCount];
        const waiting = first.whenReady();
        document.body.append(first);
        const fresh = await waiting;
        const { target, view, ui } = viewer(first).given;
        const again = { fresh: fresh === first.viewer && fresh !== old, target, view, ui, count: viewers.length };
        await task();
        first.remove();
        await task();
        first.image = ids[2]!;
        document.body.append(first);
        return { gone, again, asked: viewer(first).given.target, view: viewer(first).given.view };
      });
      expect(seen).toEqual({
        gone: [null, true, 0],
        again: { fresh: true, target: '900000020', view: { bearing: 200, pitch: 5, fov: 60 }, ui: 'minimal', count: 2 },
        asked: '900000002',
      });
    });

    test('an element that leaves before its first image starts over with it', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, task } = window.elementBench;
        define();
        viewer(first).mock.hold('preview');
        const waiting = first.whenReady();
        first.remove();
        await task();
        document.body.append(first);
        const { target, view } = viewer(first).given;
        return { target, view, ready: (await waiting) === first.viewer };
      });
      expect(seen).toEqual({ target: '900000012', view: { bearing: 120 }, ready: true });
    });

    test('a move the page has asked for is not lost when the element leaves on the way', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewer, ids, task } = window.elementBench;
        define();
        await first.whenReady();
        await task();
        const again = async (): Promise<unknown[]> => {
          first.remove();
          await task();
          document.body.append(first);
          const { target, view } = viewer(first).given;
          await first.whenReady();
          await task();
          return [target, view?.bearing];
        };
        viewer(first).mock.hold('preview');
        first.image = ids[20]!;
        first.bearing = 30;
        await task();
        const seen = [await again()];

        first.image = ids[8]!;
        viewer(first).mock.hold('base');
        await task();
        await first.viewer!.setView({ bearing: 200 });
        seen.push(await again());

        viewer(first).mock.hold('preview');
        first.image = ids[7]!;
        await task();
        void viewer(first).mock.move(ids[3]!, 'click');
        viewer(first).mock.release('preview');
        await task();
        seen.push(await again());

        first.image = 'missing';
        await task();
        seen.push(await again());
        return seen;
      });
      expect(seen).toEqual([
        ['900000020', 30],
        ['900000008', 200],
        ['900000003', 200],
        ['900000003', 200],
      ]);
    });

    test('an element put back by a listener of destroy gets a viewer that is left alone', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewers, task } = window.elementBench;
        define();
        const old = await first.whenReady();
        let during: unknown;
        first.addEventListener(
          'destroy',
          () => {
            during = first.viewer;
            document.body.append(first);
          },
          { once: true },
        );
        first.remove();
        await task();
        const fresh = await first.whenReady();
        const stages = first.shadowRoot!.querySelectorAll('[part=stage]').length;
        return { during, fresh: fresh !== old && fresh === first.viewer, count: viewers.length, stages };
      });
      expect(seen).toEqual({ during: null, fresh: true, count: 2, stages: 1 });
    });

    test('a viewer that gets ready while the element is on its way is still announced', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, task } = window.elementBench;
        define();
        const waiting = first.whenReady();
        const viewer = first.viewer!;
        first.remove();
        await viewer.ready;
        const out = !first.isConnected;
        document.body.append(first);
        return [out, first.viewer === viewer, await Promise.race([waiting.then((ready) => ready === viewer), task()])];
      });
      expect(seen).toEqual([true, true, true]);
    });

    test('another document gets another viewer', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, viewers, task } = window.elementBench;
        define();
        await first.whenReady();
        const frame = document.createElement('iframe');
        document.body.append(frame);
        frame.contentDocument!.body.append(first);
        await task();
        const style = frame.contentWindow!.getComputedStyle(first);
        return [viewers.length, viewers[0]!.mock.destroyed, first.viewer === viewers[1], style.display];
      });
      expect(seen).toEqual([2, true, true, 'block']);
    });

    test('a viewer that cannot be created is reported, and the fallback content shows', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, refuse, task } = window.elementBench;
        refuse(true);
        define();
        const codes: string[] = [];
        first.addEventListener('error', ({ detail }) => codes.push(detail.code));
        const answer = await first.whenReady().then(
          () => 'ready',
          (error) => error.code,
        );
        await task();
        return [codes, answer, first.viewer];
      });
      expect(seen).toEqual([['invalid_options'], 'invalid_options', null]);
      await expect(page.getByText('Open the photo')).toBeVisible();

      const after = await page.evaluate(async () => {
        const { first, refuse, task } = window.elementBench;
        refuse(false);
        first.ui = 'full';
        await task();
        const viewer = await first.whenReady();
        return [viewer === first.viewer, window.elementBench.viewer(first).given.target];
      });
      expect(after).toEqual([true, '900000012']);
      await expect(page.getByText('Open the photo')).toBeHidden();
    });

    test('an engine without replaceChildren gets a viewer, or the fallback content', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, first, refuse, create, task } = window.elementBench;
        delete (DocumentFragment.prototype as Partial<DocumentFragment>).replaceChildren;
        refuse(true);
        define();
        const codes: string[] = [];
        first.addEventListener('error', ({ detail }) => codes.push(detail.code));
        await task();
        refuse(false);
        const other = create();
        document.body.append(other);
        return [codes, first.viewer, (await other.whenReady()) === other.viewer];
      });
      expect(seen).toEqual([['invalid_options'], null, true]);
      await expect(page.getByText('Open the photo')).toBeVisible();
    });

    test('an element whose shadow root is taken says so', async ({ page }) => {
      const seen = await page.evaluate(async () => {
        const { define, create, task } = window.elementBench;
        define();
        const element = create();
        const codes: string[] = [];
        element.addEventListener('error', ({ detail }) => codes.push(detail.name, detail.code));
        element.attachShadow({ mode: 'closed' });
        document.body.append(element);
        const answer = await element.whenReady().then(
          () => 'ready',
          (error) => error.code,
        );
        await task();
        return [codes, answer, element.viewer];
      });
      expect(seen).toEqual([['ViewerError', 'unsupported'], 'unsupported', null]);
    });

    test('it is a block of 16 to 9 unless the page says otherwise', async ({ page }) => {
      const seen = await page.evaluate(() => {
        const { define, first } = window.elementBench;
        define();
        const size = (): number[] => [first.offsetWidth, first.offsetHeight];
        const seen = [size()];
        first.className = 'short';
        seen.push(size());
        first.className = 'narrow';
        seen.push([...size(), first.offsetLeft]);
        first.hidden = true;
        return [...seen, size()];
      });
      expect(seen).toEqual([
        [640, 360],
        [640, 100],
        [600, 100, 20],
        [0, 0],
      ]);
    });
  });
}
