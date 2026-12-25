import { hostOf } from './host.js';

const { Viewer } = require('@mapilio/viewer');

window.tour = hostOf(new Viewer({ container: 'street', image: START }));
