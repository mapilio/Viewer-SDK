import type { Server } from 'node:http';

export declare function serveExamples(options?: { port?: number | string; host?: string }): Promise<{ server: Server; port: number; url: string }>;
/** The folders of examples/ that hold one. */
export declare function examples(): string[];
