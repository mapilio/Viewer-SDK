import type { UrlState } from '../types/index.ts';

export type Bridge = NonNullable<UrlState['bridge']>;

/** Where the app that shows the page puts the object that takes messages. */
const PATHS: Partial<Record<Bridge['kind'], string>> = {
  rn: 'ReactNativeWebView',
  webkit: 'webkit.messageHandlers.mapilio',
  android: 'MapilioHost',
};

export interface BridgeEnd {
  send(text: string): void;
  close(): void;
}

/**
 * Talks to a native app that shows the page in a web view. The app calls `MapilioBridge.receive(json)`; answers go
 * to the object that the URL names. Only the app can reach either, so there is no origin to check.
 */
export function openBridge(window: Window, { kind, object }: Bridge, receive: (text: unknown) => void): BridgeEnd {
  const scope = window as unknown as { MapilioBridge?: { receive(text: unknown): void } };
  const own = { receive };
  scope.MapilioBridge = own;
  const path = (PATHS[kind] ?? object ?? '').split('.');
  return {
    send(text) {
      // Looked up every time: an app may add its object after the page has loaded.
      const target = path.reduce<unknown>((value, name) => (value as Record<string, unknown> | undefined)?.[name], window);
      try {
        // Called as a method, since the object of an Android app refuses anything else.
        (target as { postMessage?(text: string): void } | undefined)?.postMessage?.(text);
      } catch (error) {
        console.error(error);
      }
    },
    close() {
      if (scope.MapilioBridge === own) delete scope.MapilioBridge;
    },
  };
}
