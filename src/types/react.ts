import type * as React from 'react';
import type { ViewerError } from './errors.ts';
import type { ViewerEventMap } from './events.ts';
import type { ViewerOptions } from './options.ts';
import type { Viewer } from './viewer.ts';

export interface MapilioViewerProps extends Omit<ViewerOptions, 'container' | 'host'> {
  /** Class of the wrapper div, which is the viewer's host element. */
  className?: string;
  /** Style of the wrapper div; give it a height here or through the class. */
  style?: React.CSSProperties;
  /**
   * Light-DOM children of the host: fallback content, or host controls when they carry a `slot` attribute.
   */
  children?: React.ReactNode;
  onReady?: (viewer: Viewer) => void;
  onLoad?: (event: ViewerEventMap['load']) => void;
  onImage?: (event: ViewerEventMap['image']) => void;
  onSequence?: (event: ViewerEventMap['sequence']) => void;
  onView?: (event: ViewerEventMap['view']) => void;
  onLinks?: (event: ViewerEventMap['links']) => void;
  onAlternates?: (event: ViewerEventMap['alternates']) => void;
  onNavigate?: (event: ViewerEventMap['navigate']) => void;
  onPlayback?: (event: ViewerEventMap['playback']) => void;
  onQuality?: (event: ViewerEventMap['quality']) => void;
  onSceneClick?: (event: ViewerEventMap['sceneclick']) => void;
  onOverlayClick?: (event: ViewerEventMap['overlayclick']) => void;
  onGestureHint?: (event: ViewerEventMap['gesturehint']) => void;
  onFullscreen?: (event: ViewerEventMap['fullscreen']) => void;
  onMotion?: (event: ViewerEventMap['motion']) => void;
  onResize?: (event: ViewerEventMap['resize']) => void;
  onRenderer?: (event: ViewerEventMap['renderer']) => void;
  onError?: (error: ViewerError) => void;
}
