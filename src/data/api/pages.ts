/** Pages read for one question, in case a server never comes to an end. */
const PAGES = 100;

/** Reads page after page, until there are no more, one comes round again or enough is found. */
export async function readPages<T>(
  first: string | undefined,
  read: (page: string | undefined) => Promise<{ found: T[]; next: string | undefined }>,
  enough = Infinity,
): Promise<T[]> {
  const all: T[] = [];
  const seen = new Set<string | undefined>();
  let page = first;
  do {
    seen.add(page);
    const { found, next } = await read(page);
    for (const one of found) all.push(one);
    page = next;
  } while (page && !seen.has(page) && seen.size < PAGES && all.length < enough);
  return all;
}
