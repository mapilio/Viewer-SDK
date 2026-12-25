/**
 * Whether the widths of two levels are related by a power of two, but for the rounding. The renderer needs that of the
 * grids it draws together, because one texel of the page table stands for 1, 2, 4... cells of the finest.
 */
export const isRelated = (width: number, other: number): boolean => Math.abs(other / 2 ** Math.round(Math.log2(other / width)) - width) < 1;
