# Vue, Svelte, Angular and plain JavaScript

`<mapilio-viewer>` is a custom element, so it works wherever you write HTML. For React there is a [component](react-and-next.md).

```html
<script src="mapilio-viewer.min.js"></script>

<mapilio-viewer image="7490662" theme="dark" controls="scrubber -share"></mapilio-viewer>
```

The script registers the element. With a bundler, `import '@mapilio/viewer/element'` does the same. The element takes the width of its parent and is 16:9 high; give it a `height` in your styles for another shape.

[The reference](../reference/element.md) lists the attributes and properties. The rest of this page is what a framework has to be told.

## Attributes, properties and events

Texts, numbers and yes or no are attributes: `image`, `theme`, `bearing`, `click-to-go`. Objects and functions are properties: `provider`, `strings`, `describe`. An attribute would turn them into the text `[object Object]`.

Events are `CustomEvent`s with the name of the [event of the viewer](../reference/viewer.md#events), and the data is in `event.detail`. They do not bubble, so listen on the element itself.

`onReport`, `onBlurRequest`, `onShare` and `onLink` are properties that hold a function. Frameworks take a name that starts with "on" for an event and set nothing. Set these four by hand, as shown below for each.

## Plain JavaScript

```html
<mapilio-viewer image="7490662"></mapilio-viewer>
<p>Photo <output id="shown"></output></p>
<button id="north" type="button">Look north</button>

<script src="mapilio-viewer.min.js"></script>
<script type="module">
  const element = document.querySelector('mapilio-viewer');
  element.addEventListener('image', (event) => {
    document.getElementById('shown').textContent = event.detail.image.id;
  });
  element.onShare = ({ url }) => console.log('Share', url);

  const viewer = await element.whenReady();
  document.getElementById('north').onclick = () => viewer.setView({ bearing: 0 }, { duration: 300 });
</script>
```

With a bundler, write `import '@mapilio/viewer/element';` as the first line of the module and leave the script tag out. A browser alone cannot find a package by its name.

`element.viewer` is the [viewer](../reference/viewer.md) with all its methods. It is `null` until the element is on the page. `whenReady()` waits for it.

`element.image` is the photo you asked for, not the one on the screen. The visitor walks on and the attribute stays; the event `image` tells you where they are.

## Vue

Tell the compiler that the element is not a Vue component:

```js
// vite.config.js
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    vue({
      template: { compilerOptions: { isCustomElement: (tag) => tag === 'mapilio-viewer' } },
    }),
  ],
});
```

```vue
<script setup>
import { ref, useTemplateRef } from 'vue';
import { mapilio } from '@mapilio/viewer/providers';
import '@mapilio/viewer/element';

const provider = mapilio();
const element = useTemplateRef('street');
const image = ref('7490662');
const share = ({ url }) => console.log('Share', url);
const lookNorth = () => element.value.viewer?.setView({ bearing: 0 }, { duration: 300 });
</script>

<template>
  <mapilio-viewer
    ref="street"
    :image="image"
    :provider="provider"
    :controls="{ scrubber: true }"
    :onShare.prop="share"
    @image="image = $event.detail.image.id"
  >
    <button slot="top-end" type="button" @click="lookNorth">North</button>
  </mapilio-viewer>
  <p>Photo {{ image }}</p>
  <button type="button" @click="image = '4131938'">Go to the crossing</button>
</template>
```

`:provider` sets the property, because the element has one of that name. `.prop` forces it for `onShare`, which Vue would otherwise take for a listener.

Do not put a provider or the viewer into `ref()` or `reactive()`. Vue wraps what it finds there into proxies, and you pay for each access. A plain constant will do, or `shallowRef()` if it changes.

## Svelte

Svelte 5 needs no settings:

```svelte
<script>
  import { mapilio } from '@mapilio/viewer/providers';
  import '@mapilio/viewer/element';

  const provider = mapilio();
  const share = ({ url }) => console.log('Share', url);
  let image = $state('7490662');
  let element;

  const lookNorth = () => element.viewer?.setView({ bearing: 0 }, { duration: 300 });

  $effect(() => {
    element.onShare = share;
  });
</script>

<mapilio-viewer
  bind:this={element}
  {image}
  {provider}
  controls={{ scrubber: true }}
  onimage={(event) => (image = event.detail.image.id)}
>
  <button slot="top-end" type="button" onclick={lookNorth}>North</button>
</mapilio-viewer>
<p>Photo {image}</p>
<button type="button" onclick={() => (image = '4131938')}>Go to the crossing</button>
```

An event is `on` and its name in lower case: `onimage`, `onsceneclick`. Objects reach the element as properties. `$state()` wraps objects into proxies, so keep a provider out of it.

## Angular

Name the element in `schemas`, or the compiler refuses it:

```ts
// src/app/app.ts
import { Component, CUSTOM_ELEMENTS_SCHEMA, ElementRef, afterNextRender, signal, viewChild } from '@angular/core';
import { mapilio } from '@mapilio/viewer/providers';
import '@mapilio/viewer/element';
import type { MapilioViewerElement } from '@mapilio/viewer/element';

@Component({
  selector: 'app-root',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <mapilio-viewer
      #street
      [image]="image()"
      [provider]="provider"
      [controls]="controls"
      (image)="image.set($any($event).detail.image.id)"
    >
      <button slot="top-end" type="button" (click)="lookNorth()">North</button>
    </mapilio-viewer>
    <p>Photo {{ image() }}</p>
    <button type="button" (click)="image.set('4131938')">Go to the crossing</button>
  `,
})
export class App {
  protected readonly image = signal('7490662');
  protected readonly provider = mapilio();
  protected readonly controls = { scrubber: true };
  private readonly street = viewChild.required<ElementRef<MapilioViewerElement>>('street');

  constructor() {
    afterNextRender(() => {
      this.street().nativeElement.onShare = ({ url }) => console.log('Share', url);
    });
  }

  protected lookNorth(): void {
    void this.street().nativeElement.viewer?.setView({ bearing: 0 }, { duration: 300 });
  }
}
```

`[image]` sets a property, `(image)` listens to the event. The two share a name and do not get in each other's way. Angular does not know the type of the event, which is what `$any()` is for.

Angular refuses a binding to a property that starts with "on", for security reasons, so `onShare` is set in code.

## Server rendering

The module can be imported where there is no DOM. The element then does nothing, and the server writes the tag as it stands in your template. The browser starts the viewer when the script arrives.

A rule keeps the place free until then, and a child of the element is shown in it.

```html
<style>
  mapilio-viewer:not(:defined) { display: block; aspect-ratio: 16 / 9; }
</style>

<mapilio-viewer image="7490662">
  <a href="/photos/7490662">Open the photo</a>
</mapilio-viewer>
```

## What was run

The samples of this page ran in Chromium on 23 December 2026 with Vue 3.5.48, Svelte 5.63.0 and Angular 22.3.4, each as a production build. They are not part of the test suite. The element itself is tested there in Chromium, Firefox and WebKit.
