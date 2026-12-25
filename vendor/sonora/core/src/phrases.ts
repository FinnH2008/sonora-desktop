function toWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Kommt eine der Wortfolgen vor? Das letzte Wort darf länger sein. */
export function containsPhrase(
  text: string,
  phrases: readonly string[],
): boolean {
  const words = toWords(text);
  return phrases.some((phrase) => {
    const wanted = toWords(phrase);
    return words.some((_, start) =>
      wanted.every((part, index) => {
        const word = words[start + index];
        if (word === undefined) return false;
        return index === wanted.length - 1
          ? word.startsWith(part)
          : word === part;
      }),
    );
  });
}
