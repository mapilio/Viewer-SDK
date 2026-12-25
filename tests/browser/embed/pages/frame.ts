// The embed page as it is served, with a mock viewer or the default one. Both get a button for fullscreen.

import { startPage } from '../../../../src/embed/page/page.ts';
import type { ViewerOptions } from '../../../../src/types/index.ts';
import { MockViewer } from '../../../helpers/mock-viewer.ts';
import { RealViewer } from '../../../helpers/real-viewer.ts';

declare global {
  interface Window {
    viewer: MockViewer;
    violations: string[];
  }
}

window.violations = [];
addEventListener('securitypolicyviolation', ({ violatedDirective, blockedURI }) => window.violations.push(`${violatedDirective} ${blockedURI}`));

/** The test says which when it answers with this script. */
declare const REAL_VIEWER: boolean;

class FrameViewer extends ((REAL_VIEWER ? RealViewer : MockViewer) as typeof MockViewer) {
  constructor(options: ViewerOptions) {
    super(options);
    window.viewer = this;
    const button = document.createElement('button');
    button.textContent = 'Full screen';
    button.style.position = 'absolute';
    button.addEventListener('click', () => void this.setFullscreen(!this.getState().fullscreen));
    this.element.shadowRoot!.append(button);
  }
}

startPage(window, FrameViewer);
