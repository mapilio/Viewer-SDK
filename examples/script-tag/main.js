// The script puts everything into one global object, mapilio.
const viewer = new mapilio.Viewer({ container: 'street', image: 7490662 });

const caption = document.getElementById('caption');

viewer.on('image', ({ image }) => {
  const day = image.capturedAt?.slice(0, 10) ?? 'an unknown day';
  caption.textContent = `Image ${image.id}, taken on ${day}`;
});

viewer.on('error', (error) => {
  if (error.fatal) caption.textContent = `The image cannot be shown (${error.code})`;
});
