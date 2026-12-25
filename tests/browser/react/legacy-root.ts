// createRoot() for a React that has only ReactDOM.render().

import type { ReactNode } from 'react';
import * as ReactDOM from 'react-dom';

interface Legacy {
  render(node: ReactNode, container: Element): void;
  unmountComponentAtNode(container: Element): void;
}

export function createRoot(container: Element): { render(node: ReactNode): void; unmount(): void } {
  const { render, unmountComponentAtNode } = ReactDOM as unknown as Legacy;
  return { render: (node) => render(node, container), unmount: () => unmountComponentAtNode(container) };
}
