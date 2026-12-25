// A provider with the network of the town and a clock of its own.

import type { mapilio as factory } from '../../../src/data/mapilio/provider.ts';
import type { ImageryProvider, MapilioOptions } from '../../../src/types/index.ts';
import { World } from '../../fixtures/world.ts';
import type { WorldOptions, WorldRequest } from '../../fixtures/world.ts';
import { Clock } from '../../helpers/clock.ts';

export const HOSTS: MapilioOptions = {
  tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}',
  wfsUrl: 'https://geo.example.invalid/mapilio/ows',
  imageHost: 'https://cdn.example.invalid',
  legacyApiUrl: 'https://end.example.invalid',
};

export interface Setup {
  world: World;
  clock: Clock;
  provider: ImageryProvider;
  done<T>(promise: Promise<T>): Promise<T>;
  /** Since the last call, sorted. */
  asked(): string[];
}

export type Factory = (options: MapilioOptions, window: Window) => ImageryProvider;

export function setup(mapilio: typeof factory, options: MapilioOptions = {}, worldOptions: WorldOptions = {}): Setup {
  const world = new World(worldOptions);
  const clock = new Clock({ fetch: world.fetch });
  const provider = (mapilio as Factory)({ ...HOSTS, ...options }, clock.asWindow());
  let seen = 0;
  return {
    world,
    clock,
    provider,
    async done(promise) {
      let over = false;
      const end = (): void => void (over = true);
      promise.then(end, end);
      for (let i = 0; !over && i < 200; i++) await clock.run(1);
      return promise;
    },
    asked() {
      const names = world.requests.slice(seen).map((r: WorldRequest) => r.route ?? r.url);
      seen = world.requests.length;
      return names.sort();
    },
  };
}
