import type { Page } from '@playwright/test';
import { mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { ImageDescriptor } from '../../../src/types/index.ts';
import { sequence } from '../../fixtures/town.ts';

export const HOST = 'https://cdn.example.invalid';

const PANO = sequence('main-east').points[0]!;
const PHOTO = sequence('cross-phone').points[0]!;

function describe(point: typeof PANO, more: Partial<ImageDescriptor>): ImageDescriptor {
  const { width, height, properties } = point;
  const { uploaded_hash: hash, filename } = properties;
  return {
    id: String(point.id),
    source: { ...mapilioSource({ hash, filename, width, height, imageHost: HOST }), throttled: false },
    lngLat: [point.lngLat[0], point.lngLat[1]],
    bearing: 0,
    ...more,
  };
}

export const pano = (more: Partial<ImageDescriptor> = {}): ImageDescriptor => describe(PANO, more);
export const photo = (more: Partial<ImageDescriptor> = {}): ImageDescriptor => describe(PHOTO, { projection: 'perspective', ...more });

export async function open(page: Page, image: ImageDescriptor, { size = [960, 540], path = 'scene' }: { size?: [width: number, height: number]; path?: string } = {}): Promise<void> {
  await page.goto(`/tests/browser/scene/pages/${path}.html`);
  await page.waitForFunction(() => 'scene' in window);
  await page.evaluate(
    ([descriptor, [width, height]]) => {
      Object.assign(document.getElementById('photo')!.style, { width: `${width}px`, height: `${height}px` });
      return window.scene.open(descriptor);
    },
    [image, size] as const,
  );
}
