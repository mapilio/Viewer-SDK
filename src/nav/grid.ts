// A uniform grid over a plane in metres. It finds the points around a place without looking at all of them.

const SIZE = 25;
const HALF = 0x8000;

const keyOf = (column: number, row: number): number => (column + HALF) * 2 * HALF + row + HALF;

export class Grid<T> {
  private _squares = new Map<number, T[]>();

  add(x: number, y: number, item: T): void {
    const key = keyOf(Math.floor(x / SIZE), Math.floor(y / SIZE));
    const square = this._squares.get(key);
    if (square) square.push(item);
    else this._squares.set(key, [item]);
  }

  /** Everything within `radius` of a place, and some of what lies just beyond. */
  around(x: number, y: number, radius: number): T[] {
    const found: T[] = [];
    const last = (v: number): number => Math.floor((v + radius) / SIZE);
    for (let column = Math.floor((x - radius) / SIZE); column <= last(x); column++) {
      for (let row = Math.floor((y - radius) / SIZE); row <= last(y); row++) {
        for (const item of this._squares.get(keyOf(column, row)) ?? []) found.push(item);
      }
    }
    return found;
  }
}
