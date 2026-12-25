// The page of network.spec.ts: it asks the network for what the test tells it to and reports what came back.

export interface Fetched {
  status: number;
  /** The headers the page may read, names in lower case. */
  headers: Record<string, string>;
  size: number;
  /** From the request to the last byte. */
  ms: number;
}

export interface Failed {
  failed: string;
  ms: number;
}

export interface Decoded {
  width: number;
  height: number;
  /** Red, green, blue and alpha at each of the places asked for. */
  pixels: number[][];
}

export interface Probe {
  /** `abortAfter` in milliseconds. */
  get(url: string, abortAfter?: number): Promise<Fetched | Failed>;
  send(url: string, headers: Record<string, string>): Promise<Fetched | Failed>;
  bytes(url: string): Promise<number[]>;
  json(url: string): Promise<unknown>;
  /** Places are fractions of the width and height. */
  picture(url: string, places: [across: number, down: number][]): Promise<Decoded>;
  element(url: string): Promise<'load' | 'error'>;
  /** `limit` requests are under way at a time. */
  pool(urls: string[], limit: number): Promise<number[]>;
  socket(url: string): Promise<string>;
}

async function get(url: string, abortAfter?: number, headers?: Record<string, string>): Promise<Fetched | Failed> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = abortAfter === undefined ? undefined : setTimeout(() => controller.abort(), abortAfter);
  try {
    const response = await fetch(url, { signal: controller.signal, headers });
    const size = (await response.arrayBuffer()).byteLength;
    return { status: response.status, headers: Object.fromEntries(response.headers), size, ms: performance.now() - started };
  } catch (error) {
    return { failed: (error as Error).name, ms: performance.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

async function picture(url: string, places: [number, number][]): Promise<Decoded> {
  const response = await fetch(url);
  const bitmap = await createImageBitmap(await response.blob());
  const { width, height } = bitmap;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const pixels = places.map(([across, down]) => {
    const x = Math.min(width - 1, Math.floor(across * width));
    const y = Math.min(height - 1, Math.floor(down * height));
    context.drawImage(bitmap, x, y, 1, 1, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
  bitmap.close();
  return { width, height, pixels };
}

function element(url: string): Promise<'load' | 'error'> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve('load');
    image.onerror = () => resolve('error');
    image.src = url;
  });
}

async function pool(urls: string[], limit: number): Promise<number[]> {
  const statuses: number[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length) {
      const index = next++;
      const response = await fetch(urls[index]!);
      await response.arrayBuffer();
      statuses[index] = response.status;
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return statuses;
}

function socket(url: string): Promise<string> {
  return new Promise((resolve) => {
    const opened = new WebSocket(url);
    opened.onopen = () => resolve('open');
    opened.onclose = (event) => resolve(`closed ${event.code}`);
  });
}

const probe: Probe = {
  get,
  send: (url, headers) => get(url, undefined, headers),
  bytes: async (url) => [...new Uint8Array(await (await fetch(url)).arrayBuffer())],
  json: async (url) => (await fetch(url)).json(),
  picture,
  element,
  pool,
  socket,
};

(window as unknown as { probe: Probe }).probe = probe;
