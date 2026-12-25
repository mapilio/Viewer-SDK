import { expect, test } from '@playwright/test';
import { FIRST_ID, openRoad } from '../../fixtures/road.ts';

test.skip(!process.env.VIEWER_SPEED, 'measures, and depends on what else the machine does: VIEWER_SPEED=1 runs it');

const STEP = Number(process.env.VIEWER_STEP ?? 3);

for (const [megabits, off] of [
  [20, 0.1],
  [5, 0.15],
] as const) {
  for (const speed of [1, 2, 4] as const) {
    test(`playback at ${speed}x over ${megabits} Mbit/s keeps its promise about the road`, async ({ page }) => {
      const road = await openRoad({ rate: (megabits * 1e6) / 8000, step: STEP });
      try {
        await page.goto('/tests/browser/nav/pages/drive.html');
        await page.waitForFunction(() => 'drive' in window);
        const { from, to, ...drive } = await page.evaluate(([origin, first, step, at]) => window.drive(origin, first, step, at), [road.origin, FIRST_ID, STEP, speed] as const);
        const requests = road.asked.filter((at) => at >= from && at <= to).length / 10;
        const round = (value: number): number => Math.round(value * 100) / 100;
        console.log(
          `${megabits} Mbit/s, ${speed}x: ${round(drive.speed)} m/s of ${8 * speed}, ${round(drive.images)} images/s, ${round(requests)} requests/s, ` +
            `most at once ${road.peak()}, waiting ${round(100 * drive.waiting)} %, longest ${Math.round(drive.longest)} ms, ${road.data()} data requests`,
        );
        expect(Math.abs(drive.speed / (8 * speed) - 1)).toBeLessThan(off);
        expect(drive.waiting).toBeLessThan(0.05);
        expect(road.peak()).toBeLessThanOrEqual(3);
      } finally {
        road.stop();
      }
    });
  }
}
