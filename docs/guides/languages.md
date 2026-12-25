# Languages

English is built in. Turkish comes with the package as a file of its own, so that a page loads only what it shows.

```js
import { Viewer } from '@mapilio/viewer';
import tr from '@mapilio/viewer/locales/tr';

const viewer = new Viewer({
  container: 'street',
  image: 7490662,
  locale: 'tr',
  strings: tr,
});
```

`locale` names the language and `strings` brings its texts. Both can change at any time: `viewer.setOptions({ locale: 'en', strings: {} })` goes back to English.

On a page with script tags the language is a second script, before or after that of the viewer. It registers itself, and the viewer finds it by its name:

```html
<div id="street" style="height: 480px"></div>
<script src="/vendor/mapilio-viewer.min.js"></script>
<script src="/vendor/locales/tr.min.js"></script>
<script>
  const viewer = new mapilio.Viewer({ container: 'street', image: 7490662, locale: 'tr' });
</script>
```

The [embed page](embedding.md) has both languages in it and takes `lang=tr`.

## Which language is used

Without `locale` the viewer takes the `lang` attribute of the nearest element around it, usually that of `<html>`. If it has no texts for that language it speaks English.

A tag is looked up from the long to the short form: `tr-TR`, then `tr`, then `en`. A key that is missing in one language is taken from the next, so an incomplete translation shows English words and never an empty button.

Dates, numbers and distances are written by the browser, for the region in the tag: `en-GB` gives "14 Jun 2025" and `en-US` "Jun 14, 2025". When the texts fall back to English, so do dates and numbers. Distances are metric unless you set `units: 'imperial'`.

## Changing single texts

Pass only the keys you want to change:

```js
import { Viewer } from '@mapilio/viewer';

const viewer = new Viewer({
  container: 'street',
  image: 7490662,
  strings: {
    'Control.Dates': 'Other years',
    'Go.Forward': 'Forward, {distance}',
  },
});
```

The words in braces are placeholders. Keep them as they are; they may stand anywhere in the text. The keys and the English texts are in [`src/locales/en.ts`](https://github.com/mapilio/Viewer-SDK/blob/main/src/locales/en.ts), and TypeScript completes them.

## Adding a language

Start from the English texts and replace them one by one:

```js
import { Viewer } from '@mapilio/viewer';
import en from '@mapilio/viewer/locales/en';

const de = {
  ...en,
  'Viewer.Label': 'Straßenfoto',
  'Action.Next': 'Nächstes Foto',
  'Action.Prev': 'Vorheriges Foto',
  'Control.Dates': 'Weitere Aufnahmen',
  'Photo.Position': 'Foto {position} von {count}',
};

const viewer = new Viewer({ container: 'street', image: 7490662, locale: 'de', strings: de });
```

The viewer counts the keys to tell a translation from a few changed texts. An object with more than half of the keys is a translation: the interface is marked as `lang="de"`, and dates and numbers are German. With fewer keys the texts change and the rest stays English. Do not ship a half-finished object like this one, because a screen reader would read the English remainder with a German voice.

To give a language to everybody, add `src/locales/de.ts` to the repository:

- It exports an object of the type `Strings`, which has every key. The compiler names the ones that are missing.
- The build finds the file by its name and makes `@mapilio/viewer/locales/de` and `dist/locales/de.min.js` of it.
- `npm test` finds it too, and checks that every text is there and has the placeholders of the English one.
- The embed page has its own list of languages, in `src/embed/page/page.ts`. The same test tells you when the new one is missing there.

[`tr.ts`](https://github.com/mapilio/Viewer-SDK/blob/main/src/locales/tr.ts) shows the shape.

## Plural forms

There are none. A text has one form for all numbers. The texts are worded so that this works: "photo 34 of 210" and "12 m" read well with any number, and the units come from the browser, which knows its plurals. Word a translation the same way, "photo 1 of 1" rather than "1 photos".

## Right to left

The viewer reads the writing direction of the element it stands in, not of the language. Set `dir` on the page or around the viewer:

```html
<div dir="rtl" lang="ar">
  <div id="street" style="height: 480px"></div>
</div>

<script type="module">
  import { Viewer } from '@mapilio/viewer';

  const viewer = new Viewer({
    container: 'street',
    image: 7490662,
    strings: { 'Control.Dates': 'تواريخ أخرى', 'Control.More': 'المزيد' },
  });
</script>
```

The corners change sides, lists open the other way, and the arrows of "previous" and "next" are mirrored. The buttons that turn the view keep their order, because left stays left in the picture.

If you change `dir` while the viewer is on the page, call `viewer.setOptions({})` afterwards. Nothing tells the viewer about that change.

No right-to-left language ships with the package yet. The mirrored layout is tested in the browser with `dir="rtl"`; what a native reader makes of it is not known.
