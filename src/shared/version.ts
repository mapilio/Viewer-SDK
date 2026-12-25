declare const __VIEWER_VERSION__: string | undefined;

/** Version of the package; the build puts it in. */
export const version: string = typeof __VIEWER_VERSION__ === 'string' ? __VIEWER_VERSION__ : '0.0.0-dev';
