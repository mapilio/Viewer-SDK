import type { ViewTarget } from '../types/index.ts';

/** Whether these members are finite numbers, where they are there at all. */
export const areFinite = (source: object | null | undefined, ...names: string[]): boolean =>
  names.every((name) => Number.isFinite((source as Record<string, unknown> | null | undefined)?.[name] ?? 0));

/** Whether a view can be used. It may have other members, as the one has that a viewer tells. */
export const isView = (view?: ViewTarget | null): boolean => areFinite(view, 'bearing', 'pitch', 'fov', 'hfov');
