// What the test drives, whichever way the viewer came into the page.

/** `destroy`: how this page gets rid of its viewer. */
export const hostOf = (viewer, destroy = () => viewer.destroy()) => {
  const moves = [];
  viewer.on('navigate', ({ phase, to, cause }) => phase === 'end' && moves.push([to, cause]));
  return {
    moves,
    state: () => viewer.getState(),
    links: () => viewer.getLinks(),
    step: (direction) => viewer.step(direction),
    play: (options) => viewer.play(options),
    pause: () => viewer.pause(),
    destroy,
  };
};
