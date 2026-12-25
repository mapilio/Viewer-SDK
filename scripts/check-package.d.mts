export declare function concernsMissing(path: string[], missing: string[], built: string[]): boolean;
export declare function checkFallbacks(
  names: string[],
  files: Set<string>,
  read: (file: string) => { main?: string; module?: string; types?: string },
): string[];
