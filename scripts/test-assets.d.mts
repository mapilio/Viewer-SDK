export type Rendition = 'placeholder' | 'base' | 'tile' | 'fallback';

/** What a picture needs to know about an image: its stored size and the number its colours carry. */
export interface StoredImage { width: number; height: number; index: number }

/** A box in pixels of the stored image: origin top left, upper bounds exclusive. */
export interface CropBox { x0: number; y0: number; x1: number; y1: number }

export interface PixelReading {
  /** `index % CODE_PERIOD` of the image. */
  code: number;
  rendition: Rendition;
  /** Position in the stored image: 0 at the left or top edge, 1 at the right or bottom edge. */
  u: number;
  v: number;
}

export interface TestPicture extends StoredImage { cols: number; rows: number; tile: number }

export declare const RENDITIONS: readonly Rendition[];
export declare const CODE_PERIOD: number;
export declare const POSITION_TOLERANCE: number;
export declare function positionTolerance(mips: number): number;
export declare const PANORAMA: TestPicture;
export declare const PHOTO: TestPicture;
export declare function readPixel(pixels: ArrayLike<number>, at?: number): PixelReading | null;
export declare function cropSize(box: CropBox, height: number): { width: number; height: number };
export declare function cropPicture(image: StoredImage, box: CropBox, height: number, rendition: Rendition): Buffer;
export declare function wholePicture(image: StoredImage, options?: { rendition?: Rendition; width?: number }): Buffer;
export declare function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer;
export declare function writeTestAssets(dir?: string): string;
