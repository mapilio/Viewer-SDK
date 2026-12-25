import type { ProviderCapabilities } from '../types/index.ts';

/** What the built-in providers have in common. */
export const CAPABILITIES: ProviderCapabilities = {
  links: 'client',
  alternates: 'client',
  nearest: true,
  sequences: true,
  detections: false,
  coverage: false,
  poseQuality: false,
  imageTiles: false,
  report: false,
  blur: false,
  batchSize: 1,
  maxRadius: 200,
  headingSemantics: 'image',
};

/** Nodes a provider remembers. */
export const NODES = 200;
