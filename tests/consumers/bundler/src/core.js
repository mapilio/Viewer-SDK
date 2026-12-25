import { CoreViewer, mapilioSource } from '@mapilio/viewer/core';

export const open = (container) => new CoreViewer({ container, keyboard: false });
export const picture = (hash, filename) => mapilioSource({ hash, filename, width: 7680, height: 3840 });
