// The page around the frames in embed.spec.ts. It keeps the clients it made and what they heard.

import { connectEmbed, createEmbed } from '../../../../src/entries/embed.ts';
import type { EmbedClient, EmbedConnectOptions, EmbedCreateOptions, EmbedMethod } from '../../../../src/types/index.ts';

const EVENTS = ['image', 'error', 'view', 'navigate', 'link', 'reconnect'] as const;

interface Entry {
  client: EmbedClient;
  heard: { name: string; data: unknown }[];
}

const entries: Entry[] = [];
const violations: string[] = [];
addEventListener('securitypolicyviolation', ({ violatedDirective, blockedURI }) => violations.push(`${violatedDirective} ${blockedURI}`));

/** With a target, the first call goes out in the same task as the subscriptions, and is waited for. */
async function keep(client: EmbedClient, target?: string): Promise<number> {
  const entry: Entry = { client, heard: [] };
  for (const name of EVENTS) client.on(name, (data: unknown) => entry.heard.push({ name, data }));
  const index = entries.push(entry) - 1;
  if (target) await client.call('moveTo', { target });
  return index;
}

const coded = (error: { name: string; code: string }): never => {
  throw new Error(`${error.name} ${error.code}`);
};

export const host = {
  violations,
  create: (options: EmbedCreateOptions, first?: string): Promise<number> =>
    createEmbed('street', options).then((client) => keep(client, first)).catch(coded),

  connect(src: string, attributes: Record<string, string> = {}, options: EmbedConnectOptions = {}, first?: string): Promise<number> {
    const iframe = document.createElement('iframe');
    for (const [name, value] of Object.entries({ ...attributes, src })) iframe.setAttribute(name, value);
    document.getElementById('street')!.append(iframe);
    return connectEmbed(iframe, options).then((client) => keep(client, first)).catch(coded);
  },

  call: (index: number, name: EmbedMethod, params?: unknown): Promise<unknown> =>
    (entries[index]!.client.call as (name: string, params: unknown) => Promise<unknown>)(name, params).catch(coded),
  heard: (index: number, name: string): unknown[] => entries[index]!.heard.filter((one) => one.name === name).map(({ data }) => data),
  ready: (index: number) => entries[index]!.client.ready,
  destroy: (index: number): void => entries[index]!.client.destroy(),
};

declare global {
  interface Window {
    host: typeof host;
  }
}

window.host = host;
