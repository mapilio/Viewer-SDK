// A long straight road, and a host for it that takes its time: for measuring how playback keeps up.
//
//   const road = await openRoad({ rate: 20e6 / 8000 });     20 Mbit/s
//   road.origin                                             tiles, WFS and pictures, all from here
//   road.stop()
//
// Every picture is sent after the same wait, and all of them share one line. The counts are those of the pictures alone.

import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { wholePicture } from '../../scripts/test-assets.mjs';
import { fromLocal, localFrame } from '../../src/shared/local.ts';
import { encodeTile, sint } from './mvt.ts';
import { EXTENT, POINT_LAYER, tileOfPath } from './tiles.ts';

export const FIRST_ID = 700_000_000;
const SEQUENCE = '00000000-0000-4000-a000-000000000001';
const WIDTH = 7680;
const HEIGHT = 3840;
const TICK = 5;

export interface RoadOptions {
  /** Bytes per ms that the line carries, for all pictures together. */
  rate: number;
  /** Bytes of a picture. */
  size?: number;
  /** Milliseconds to the first byte of a picture. */
  wait?: number;
  /** Milliseconds that an answer about positions takes. */
  data?: number;
  images?: number;
  /** Metres from one image to the next. */
  step?: number;
}

export interface Road {
  readonly origin: string;
  /** When each picture was asked for, as Date.now(). */
  readonly asked: readonly number[];
  /** The most pictures that were under way at once. */
  peak(): number;
  /** Requests for data. */
  data(): number;
  stop(): void;
}

export async function openRoad({ rate, size = 244_000, wait = 400, data = 60, images = 450, step = 3 }: RoadOptions): Promise<Road> {
  const frame = localFrame([-29.99, 44.99]);
  const time = (i: number): string => new Date(Date.UTC(2026, 3, 1, 12, 0, i)).toISOString().slice(0, 19).replace('T', ' ') + '.0';
  const points = Array.from({ length: images }, (_, i) => ({
    lngLat: fromLocal(frame, i * step, 0),
    properties: {
      id: FIRST_ID + i,
      sequence_uuid: SEQUENCE,
      uploaded_hash: 'a'.repeat(32),
      filename: `road-${i}.jpg`,
      resolution: `${WIDTH}x${HEIGHT}`,
      capture_time: time(i),
      created_by_id: 1,
      heading: 90,
      fov: 360,
      device_make: 'none',
      device_model: 'none',
    },
  }));

  const drawn = wholePicture({ width: WIDTH, height: HEIGHT, index: 1 }, { rendition: 'base', width: 2048 });
  const picture = Buffer.concat([drawn, Buffer.alloc(Math.max(0, size - drawn.length))]);
  const asked: number[] = [];
  let flying = 0;
  let peak = 0;
  let queries = 0;

  const line = new Map<ServerResponse, number>();
  let ticked = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const share = Math.round((rate * (now - ticked)) / (line.size || 1));
    ticked = now;
    for (const [response, sent] of line) {
      response.write(picture.subarray(sent, sent + share));
      line.set(response, sent + share);
      if (sent + share < picture.length) continue;
      line.delete(response);
      response.end();
    }
  }, TICK);

  const tile = (path: string): Uint8Array | null => {
    const at = tileOfPath(path);
    if (!at) return null;
    const across = 2 ** at.z;
    const features = points.flatMap(({ lngLat: [lng, lat], properties }) => {
      const north = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
      const x = Math.round((((lng + 180) / 360) * across - at.x) * EXTENT);
      const y = Math.round((((1 - north / Math.PI) / 2) * across - at.y) * EXTENT);
      if (Math.min(x, y) < 0 || Math.max(x, y) >= EXTENT) return [];
      return [{ type: 1 as const, geometry: [[x, y] as const], properties: { ...properties, id: sint(properties.id), created_by_id: sint(1) } }];
    });
    return encodeTile([{ name: POINT_LAYER, features }]);
  };

  const rows = (filter: string): string => {
    const id = /^id=(\d+)$/.exec(filter)?.[1];
    const found = id ? points.filter(({ properties }) => properties.id === Number(id)) : points;
    return JSON.stringify({ type: 'FeatureCollection', features: found.map(({ lngLat, properties }) => ({ geometry: { type: 'Point', coordinates: lngLat }, properties })) });
  };

  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url!, 'http://road');
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('cache-control', 'no-store');
    if (pathname.startsWith('/v2/')) {
      asked.push(Date.now());
      peak = Math.max(peak, ++flying);
      response.on('close', () => {
        flying--;
        line.delete(response);
      });
      setTimeout(() => {
        if (response.destroyed) return;
        response.writeHead(200, { 'content-type': 'image/png' });
        response.flushHeaders();
        line.set(response, 0);
      }, wait);
      return;
    }
    queries++;
    setTimeout(() => response.end(tile(pathname) ?? rows(searchParams.get('CQL_FILTER') ?? '')), data);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    peak: () => peak,
    data: () => queries,
    stop() {
      clearInterval(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}
