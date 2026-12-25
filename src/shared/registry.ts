// Tables that every copy of the library on a page shares. A page can carry several copies: two
// bundles, or an ES module next to a script tag. They meet under a registered symbol, which
// carries the version of the data behind it.
//
// The shape of a table never changes within a version. Whoever needs another shape takes the next
// version number and gets a table of their own, so no copy ever reads data it does not know.
// The file that describes a table has to be listed in outsideNames() of scripts/build.mjs, or the build shortens
// the names in it, differently in each copy.

/** Returns the table of this name and version on `scope`, created on first use. */
export function pageTable<T extends object>(
  name: string,
  version: number,
  create: () => T,
  scope: object = globalThis,
): T {
  const key = Symbol.for(`mapilio.viewer.${name}.v${version}`);
  const tables = scope as Record<symbol, T | undefined>;
  const found = tables[key];
  if (found) return found;
  // Sealed: the values change, the set of members does not.
  const table = Object.seal(create());
  Object.defineProperty(scope, key, { value: table });
  return table;
}
