export interface Problem {
  line: number;
  message: string;
}
export interface Block {
  language: string;
  line: number;
  code: string;
  continues: boolean;
  skip: string | null;
}
export interface Program {
  code: string;
  extension: string;
  isPart: boolean;
  hasGlobals: boolean;
  lineOf(line: number): number;
}
export interface Size {
  name: string;
  raw: number;
  gzip: number;
  brotli: number;
}
export declare const FORBIDDEN: [what: string, pattern: RegExp][];
export declare function blocksOf(text: string): Block[];
export declare function anchorsOf(text: string): Set<string>;
export declare function linksOf(text: string): { target: string; line: number }[];
export declare function deadLinks(path: string, text: string, read: (path: string) => string | null): Problem[];
export declare function forbiddenWords(text: string): Problem[];
export declare function scriptsOf(html: string): { kind: 'module' | 'script' | 'json' | 'other'; code: string; line: number }[];
export declare function syntaxError(code: string, kind: 'module' | 'script' | 'json' | 'jsx'): Promise<Problem | null>;
export declare function programsOf(text: string): Program[];
export declare function diagnosticsOf(output: string, files: Map<string, { path: string; lineOf(line: number): number; foreign?: boolean; hasGlobals?: boolean }>): (Problem & { file: string })[];
export declare function publicNames(api: string): { names: string[]; members: Map<string, string[]> };
export declare function missingNames(api: string, reference: string): string[];
export declare function checkSizes(text: string, rows: Size[], entries?: string[]): Problem[] | null;
export declare function checkMarkedSizes(text: string, rows: Size[]): Problem[];
export declare function wrongAttributes(html: string): Problem[];
