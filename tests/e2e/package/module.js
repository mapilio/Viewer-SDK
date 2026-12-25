import { Viewer } from '@mapilio/viewer';
import { hostOf } from './host.js';

window.tour = hostOf(new Viewer({ container: 'street', image: START }));
