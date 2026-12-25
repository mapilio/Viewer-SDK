import type { BuildOptions, BuildResult } from 'esbuild';

export declare const MODULES: Record<string, string>;
export declare const GLOBALS: Record<string, string>;
export declare const TARGET: string;
export declare const shared: BuildOptions;
export declare function present(map: Record<string, string>): Record<string, string>;
export declare function minifyGlsl(source: string): string;
export declare function minifyCss(source: string): string;
export declare function shortNames(text: string): Map<string, string>;
export declare function outsideNames(): Set<string>;
export declare function internalNames(): string[];
export declare const GL: Record<string, number>;
export declare function inlineGl(source: string): string;
export declare function globalBuild(entry: string): BuildOptions;
export declare function compile(options: BuildOptions): Promise<BuildResult>;
export declare function bundler(): (options: BuildOptions) => Promise<BuildResult>;
