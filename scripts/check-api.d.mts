export declare function reachable(types: string, folders: string[]): Map<string, string>;
export declare function snapshot(types: string): string;
export declare function difference(recorded: string, emitted: string, count?: number): string | null;
