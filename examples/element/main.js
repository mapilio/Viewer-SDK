// With the package installed: import '@mapilio/viewer/element', in place of the script in index.html that loads it.
const street = document.querySelector('mapilio-viewer');
const caption = document.getElementById('caption');

// Events of the viewer arrive as DOM events. What they carry is in `detail`.
street.addEventListener('image', ({ detail }) => {
  caption.textContent = `Image ${detail.image.id}`;
});

// Attributes can change at any time.
document.getElementById('ui').addEventListener('change', ({ target }) => {
  street.setAttribute('ui', target.value);
});
