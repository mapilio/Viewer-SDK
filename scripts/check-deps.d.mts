export declare const RULES: Record<string, string[]>;
export declare function check(files: Iterable<[file: string, text: string]>): { file: string; target: string | null; scope: string | null }[];
