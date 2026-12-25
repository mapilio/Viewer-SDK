import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineElement, MapilioViewerElement } from '../../../src/element/element.ts';
import { OPTIONS } from '../../../src/shared/optionnames.ts';

const ATTRIBUTES = `image sequence position lnglat latlng bearing pitch fov start ui controls theme lang locale units gesture
  quality transition link-markers photo-fit rest-pitch autoplay speed click-to-go time-travel keyboard prefetch wheel inertia
  double-click-zoom reduced-motion min-fov max-fov max-scale max-pixel-ratio memory-budget device-class label`.split(/\s+/);

const PROPERTIES = `image sequence position lngLat bearing pitch fov start ui controls theme units gesture quality transition
  linkMarkers photoFit restPitch autoplay speed clickToGo timeTravel keyboard prefetch wheel inertia doubleClickZoom reducedMotion
  minFov maxFov maxScale maxPixelRatio memoryBudget deviceClass label provider strings poseCorrections contributorName
  describe transformRequest onReport onBlurRequest onShare onLink shareUrl viewer whenReady`.split(/\s+/);

const CALLBACKS = ['constructor', 'connectedCallback', 'disconnectedCallback', 'adoptedCallback', 'attributeChangedCallback'];

test('it watches the attributes of the documentation', () => {
  assert.deepEqual([...MapilioViewerElement.observedAttributes].sort(), [...ATTRIBUTES].sort());
});

test('it has the properties of the documentation, and leaves lang to the platform', () => {
  const own = Object.getOwnPropertyNames(MapilioViewerElement.prototype);
  assert.deepEqual(own.filter((name) => !name.startsWith('_') && !CALLBACKS.includes(name)).sort(), [...PROPERTIES].sort());
});

test('nothing of the list of spellings is left out', () => {
  for (const { attribute, alias, property } of OPTIONS) {
    for (const name of [attribute, alias]) if (name) assert.ok(MapilioViewerElement.observedAttributes.includes(name), name);
    if (property && property !== 'lang') assert.ok(property in MapilioViewerElement.prototype, property);
  }
});

test('the viewer cannot be replaced from outside', () => {
  const { set } = Object.getOwnPropertyDescriptor(MapilioViewerElement.prototype, 'viewer')!;
  assert.equal(set, undefined);
});

test('defining it does nothing where there are no custom elements', () => {
  assert.equal('customElements' in globalThis, false);
  assert.doesNotThrow(defineElement);
});
