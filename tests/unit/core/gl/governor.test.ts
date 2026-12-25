import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIB, budgetOf, bufferRatio, createGovernor, detectDevice, layerCount } from '../../../../src/core/gl/governor.ts';
import type { Governor } from '../../../../src/core/gl/governor.ts';
import type { ViewerWindow } from '../../../../src/shared/env.ts';

const HZ60 = 1000 / 60;

function display(period: number): { governor: Governor; draw(ms: (scale: number) => number, time: number): number[] } {
  const governor = createGovernor();
  for (let i = 0; i < 12; i++) governor.sample(period, false);
  return {
    governor,
    draw(ms, time) {
      const scales = [governor.scale];
      for (let at = 0; at < time; ) {
        const interval = Math.ceil(ms(governor.scale) / period - 1e-6) * period;
        governor.sample(interval, true);
        at += interval;
        if (governor.scale !== scales[scales.length - 1]) scales.push(governor.scale);
      }
      return scales;
    },
  };
}

const byArea = (full: number) => (scale: number): number => full * scale * scale;

for (const [name, period] of [['60 Hz', HZ60], ['120 Hz', HZ60 / 2], ['a cap at 30 frames', 2 * HZ60]] as const) {
  test(`${name}: a GPU that keeps up is left alone`, () => {
    const { governor, draw } = display(period);
    assert.deepEqual(draw(() => period * 0.7, 20_000), [1]);
    assert.equal(governor.anisotropic, true);
    assert.equal(governor.strained, false);
  });
}

test('the ladder goes down to where the frames fit, and stays', () => {
  const { governor, draw } = display(HZ60);
  assert.deepEqual(draw(byArea(38), 1500), [1, 0.75, 0.5]);
  assert.equal(governor.anisotropic, false);
  assert.equal(governor.strained, true);
});

test('at 120 Hz a 60 Hz GPU goes down as well', () => {
  const { draw } = display(HZ60 / 2);
  assert.deepEqual(draw(byArea(14), 1500), [1, 0.75]);
});

test('anisotropic filtering goes before resolution does', () => {
  const { governor } = display(HZ60);
  for (let i = 0; i < 8; i++) governor.sample(2 * HZ60, true);
  assert.equal(governor.scale, 1);
  assert.equal(governor.anisotropic, false);
  assert.equal(governor.strained, false);
});

test('one spike changes nothing', () => {
  const { governor } = display(HZ60);
  for (let i = 0; i < 200; i++) governor.sample(i === 60 ? 250 : HZ60, true);
  assert.equal(governor.scale, 1);
  assert.equal(governor.anisotropic, true);
});

test('intervals with an upload or without a drawing do not count', () => {
  const { governor } = display(HZ60);
  for (let i = 0; i < 200; i++) governor.sample(i % 2 ? HZ60 : 6 * HZ60, i % 2 === 1);
  assert.equal(governor.anisotropic, true);
});

test('a step that does not help is undone, and the governor rests', () => {
  const { governor, draw } = display(HZ60);
  const scales = draw(() => 40, 9000);
  assert.deepEqual(scales, [1, 0.75, 0.5, 1]);
  assert.equal(governor.strained, false);
});

for (const [name, period, costs] of [['60 Hz', HZ60, [30, 33]], ['120 Hz', HZ60 / 2, [15, 16.6]], ['30 Hz', 2 * HZ60, [60, 66]]] as const) {
  test(`${name}: a frame that needs two periods also at the first smaller size is not given up on`, () => {
    for (const cost of costs) {
      const { governor, draw } = display(period);
      const scales = draw((scale) => (governor.anisotropic ? 1.3 : 1) * byArea(cost)(scale), 120_000);
      assert.deepEqual(scales.slice(0, 3), [1, 0.75, 0.5], String(cost));
      assert.ok(scales.length < 16 && !scales.slice(1).includes(1), scales.join());
      assert.equal(governor.strained, true);
    }
  });
}

test('frames with two images in them do not spoil a trial', () => {
  for (const cost of [31, 32, 33, 34]) {
    const { governor } = display(HZ60);
    for (let time = 0; time < 60_000; ) {
      const isMixed = time % 1000 < 200;
      const full = cost * (isMixed ? 2.1 : governor.anisotropic ? 1.3 : 1);
      const interval = Math.ceil(byArea(full)(governor.scale) / HZ60) * HZ60;
      governor.sample(interval, true, isMixed);
      time += interval;
    }
    assert.ok(governor.scale < 1 && governor.strained, String(cost));
  }
});

test('the lowest rung is tried once, and a trial from it goes back to where it began', () => {
  const { governor, draw } = display(HZ60);
  const scales = draw((scale) => (scale > 0.5 ? 140 * scale * scale : 40), 6000);
  assert.deepEqual(scales.slice(0, 5), [1, 0.75, 0.5, 0.375, 0.5]);
  assert.equal(governor.strained, true);
});

test('a better GPU load is found by trying, and failed tries get rare', () => {
  const { governor, draw } = display(HZ60);
  draw(byArea(38), 1500);
  assert.equal(governor.scale, 0.5);
  const tries = draw(byArea(38), 60_000).filter((scale) => scale === 0.75).length;
  assert.ok(tries >= 3 && tries <= 5, String(tries));
  draw(() => 5, 80_000);
  assert.equal(governor.scale, 1);
  assert.equal(governor.anisotropic, true);
  assert.equal(governor.strained, true);
});

test('the slowest GPU ends at the lowest rung', () => {
  const { draw } = display(HZ60);
  assert.deepEqual(draw(byArea(400), 9000).slice(0, 4), [1, 0.75, 0.5, 0.375]);
});

test('layers by tile size and device class', () => {
  const table: Record<number, number[]> = { 512: [18, 48, 97], 672: [10, 28, 56], 720: [9, 24, 49], 960: [5, 13, 27], 1024: [4, 12, 24] };
  for (const [edge, layers] of Object.entries(table)) {
    const size = Number(edge);
    assert.deepEqual((['low', 'mid', 'high'] as const).map((device) => layerCount(budgetOf(device).tiles, size, size)), layers, edge);
  }
  assert.equal(layerCount(2048 * MIB, 256, 256), 254);
});

test('a memory budget pays for the bases first', () => {
  const { tiles, bases } = budgetOf('high', 171);
  assert.equal(bases, 4);
  assert.ok(Math.abs(tiles / MIB - 128) < 0.5);
  assert.equal(budgetOf('low', 10).tiles, 0);
  assert.equal(layerCount(budgetOf('low', 30).tiles, 1024, 1024), 0);
});

test('the drawing buffer is capped by ratio and by pixels', () => {
  assert.equal(bufferRatio(390, 844, 3, 2, 4e6), 2);
  assert.equal(bufferRatio(390, 844, 1.5, 2, 4e6), 1.5);
  const ratio = bufferRatio(2560, 1440, 2, 2, 3840 * 2160);
  assert.ok(Math.abs(ratio * ratio * 2560 * 1440 - 3840 * 2160) < 1);
  assert.equal(bufferRatio(0, 0, 2, 2, 4e6), 2);
});

test('the device class comes from pointer, screen and memory', () => {
  const win = (coarse: boolean, width: number, height: number, deviceMemory?: number): ViewerWindow =>
    ({
      matchMedia: () => ({ matches: coarse }),
      screen: { width, height },
      navigator: { deviceMemory },
    }) as unknown as ViewerWindow;
  assert.equal(detectDevice(win(true, 390, 844, 8)), 'low');
  assert.equal(detectDevice(win(true, 820, 1180, 8)), 'mid');
  assert.equal(detectDevice(win(true, 820, 1180, 4)), 'low');
  assert.equal(detectDevice(win(false, 1920, 1080)), 'high');
  assert.equal(detectDevice(win(false, 1920, 1080, 2)), 'low');
  assert.equal(detectDevice({ navigator: {} } as unknown as ViewerWindow), 'high');
});
