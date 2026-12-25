// Large files. Decoded, one takes over 100 MB, so a page decodes them one at a time and closes each picture as soon
// as everything that is wanted from it at the moment has been cut out.

import type { PageRecord } from '../page.ts';

/** Runs a job after those before it. */
export function inTurn<T>(page: PageRecord, job: () => Promise<T>): Promise<T> {
  const result = page.decoding.then(job);
  page.decoding = result.catch(() => {});
  return result;
}

interface Piece {
  isWanted(): boolean;
  cut(picture: ImageBitmap): Promise<ImageBitmap>;
  resolve(bitmap: ImageBitmap): void;
  reject(error: unknown): void;
}

/** Cuts pieces from files. Pieces of one file that are asked for while it is being decoded come from the same picture. */
export function createCutter(page: PageRecord) {
  const open = new Map<Blob, Piece[]>();
  return (file: Blob, decode: () => Promise<ImageBitmap>, isWanted: () => boolean, cut: Piece['cut']): Promise<ImageBitmap> =>
    new Promise((resolve, reject) => {
      const piece = { isWanted, cut, resolve, reject };
      const others = open.get(file);
      if (others) {
        others.push(piece);
        return;
      }
      const pieces: Piece[] = [piece];
      open.set(file, pieces);
      const work = async (): Promise<void> => {
        let picture: ImageBitmap | undefined;
        try {
          // The list may grow on the way.
          for (const next of pieces) {
            if (!next.isWanted()) continue;
            if (!picture) picture = await decode();
            next.resolve(await next.cut(picture));
          }
        } catch (error) {
          for (const next of pieces) next.reject(error);
        }
        open.delete(file);
        if (picture) picture.close();
      };
      void inTurn(page, work);
    });
}
