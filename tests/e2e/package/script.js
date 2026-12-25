import { hostOf } from './host.js';

window.tour = hostOf(new mapilio.Viewer({ container: 'street', image: START }));
