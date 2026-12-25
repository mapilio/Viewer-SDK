import { createEmbed } from '@mapilio/viewer/embed';

const { port } = location;
createEmbed('street', { src: `http://localhost:${port}/embed/v1/`, state: { target: START } }).then((client) => {
  const moves = [];
  client.on('navigate', ({ phase, to, cause }) => phase === 'end' && moves.push([to, cause]));
  window.tour = {
    moves,
    state: () => client.call('getState'),
    links: () => client.call('getLinks'),
    step: (direction) => client.call('step', { direction }),
    play: (options) => client.call('play', options),
    pause: () => client.call('pause'),
    destroy: () => client.destroy(),
  };
});
