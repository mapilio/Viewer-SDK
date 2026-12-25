// With the package installed: from '@mapilio/viewer/embed'.
import { createEmbed } from '../../dist/esm/embed.js';

const caption = document.getElementById('caption');

try {
  // The server of the examples answers this address with the files of dist/embed.
  const embed = await createEmbed('street', { src: '/embed/v1/', state: { target: 7490662 } });

  const say = (image) => {
    if (image) caption.textContent = `Image ${image.id}`;
  };
  say(await embed.call('getImage'));
  embed.on('image', ({ image }) => say(image));
  embed.on('error', ({ code }) => (caption.textContent = `Error: ${code}`));

  document.getElementById('back').addEventListener('click', () => embed.call('step', { direction: 'prev' }));
  document.getElementById('forward').addEventListener('click', () => embed.call('step', { direction: 'next' }));
} catch (error) {
  caption.textContent = `The frame does not answer (${error.code})`;
}
