/** FNV-1a mit Nachmischen: gleicher Text, gleiche Zahl zwischen 0 und 1. */
export function hashFraction(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}

/** Zufällig, aber bei gleichem `seed` immer gleich. */
export function shuffleBySeed<T extends { id: string }>(
  rows: readonly T[],
  seed: string,
): T[] {
  return rows
    .map((row) => ({ row, rank: hashFraction(`${seed}:${row.id}`) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}

/** „Last Christmas (Pudding Mix)“ und „Last Christmas - Remastered“ sind ein Lied. */
function songKey(title: string, artistId: string | null): string {
  const base = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/(\S)\s*[([].*$/u, '$1')
    .replace(
      /\s[-–]\s.*\b(?:remaster\w*|version|edit|mix|live|mono|stereo|single|radio)\b.*$/u,
      '',
    )
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return `${artistId ?? ''}:${base || title}`;
}

/** Jedes Lied nur einmal, auch wenn es auf mehreren Alben liegt. */
export function uniqueSongs<T>(
  rows: readonly T[],
  read: (row: T) => { title: string; artistId: string | null },
  taken = new Set<string>(),
): T[] {
  return rows.filter((row) => {
    const { title, artistId } = read(row);
    const key = songKey(title, artistId);
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

type KeyOf<T> = (row: T) => string | null;

function groupRows<T>(rows: readonly T[], keyOf: KeyOf<T>) {
  const groups = new Map<string, { first: number; rows: T[] }>();
  rows.forEach((row, index) => {
    // Ohne Künstler oder Album steht jeder Titel für sich.
    const key = keyOf(row) ?? `?${String(index)}`;
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { first: index, rows: [row] });
  });
  return [...groups.values()];
}

/** Rückt Titel weg, wo zwei gleiche noch aufeinanderträfen. */
function separateNeighbours<T>(rows: readonly T[], keyOf: KeyOf<T>): T[] {
  const list = [...rows];
  const keyAt = (index: number) => {
    const row = list[index];
    return row === undefined ? null : keyOf(row);
  };
  for (let index = 1; index < list.length; index += 1) {
    const key = keyAt(index);
    if (key === null || keyAt(index - 1) !== key) continue;
    const next = list.findIndex(
      (row, position) => position > index && keyOf(row) !== key,
    );
    if (next > 0) {
      list.splice(index, 0, ...list.splice(next, 1));
      continue;
    }
    // Dahinter kommt nur noch derselbe: eine Lücke weiter vorn suchen.
    const gap = list.findIndex(
      (row, position) =>
        position < index && keyOf(row) !== key && keyAt(position - 1) !== key,
    );
    if (gap < 0) break;
    list.splice(gap, 0, ...list.splice(index, 1));
  }
  return list;
}

/**
 * Verteilt gleiche Künstler gleichmäßig über die Liste und innerhalb eines
 * Künstlers seine Alben. Alle anderen Titel behalten ihre Reihenfolge und
 * füllen die Plätze dazwischen. Die Schlüssel kommen vom Groben zum Feinen.
 */
export function spreadOut<T>(
  rows: readonly T[],
  ...[keyOf, ...finer]: readonly KeyOf<T>[]
): T[] {
  if (!keyOf || rows.length < 3) return [...rows];
  const groups = groupRows(rows, keyOf);
  const places = new Map<number, T>();
  const placeNear = (wanted: number, row: T) => {
    for (let away = 0; away < rows.length; away += 1) {
      const free = [wanted + away, wanted - away].find(
        (place) => place >= 0 && place < rows.length && !places.has(place),
      );
      if (free === undefined) continue;
      places.set(free, row);
      return;
    }
  };
  groups
    .filter((group) => group.rows.length > 1)
    .sort((a, b) => b.rows.length - a.rows.length || a.first - b.first)
    .forEach((group) => {
      const step = rows.length / group.rows.length;
      const start = Math.min(group.first, step / 2);
      spreadOut(group.rows, ...finer).forEach((row, index) => {
        placeNear(Math.floor(start + index * step), row);
      });
    });
  const singles = groups.flatMap((group) =>
    group.rows.length === 1 ? group.rows : [],
  );
  let nextSingle = 0;
  const placed = rows.flatMap((_, place) => {
    const row = places.get(place) ?? singles[nextSingle++];
    return row === undefined ? [] : [row];
  });
  return separateNeighbours(placed, keyOf);
}

/**
 * Nimmt `limit` Titel reihum: von jedem Künstler einen, dann den zweiten, und
 * dabei jedes Mal von einem anderen seiner Alben. Vorn Stehendes kommt zuerst.
 */
export function takeTurns<T>(
  rows: readonly T[],
  limit: number,
  ...[keyOf, ...finer]: readonly KeyOf<T>[]
): T[] {
  if (!keyOf) return rows.slice(0, limit);
  return groupRows(rows, keyOf)
    .flatMap((group) =>
      takeTurns(group.rows, group.rows.length, ...finer).map((row, turn) => ({
        row,
        turn,
        first: group.first,
      })),
    )
    .sort((a, b) => a.turn - b.turn || a.first - b.first)
    .slice(0, limit)
    .map(({ row }) => row);
}
