// Candidate copy in English and Hindi (specs/m3b-candidate-experience.md B-5, §4.7). Each area keeps its own file and
// i18n/catalog.ts merges them. No library: a string with `{name}` in it is filled by `say`. Every Hindi text stays
// `pending` until a native reviewer and counsel approve it (F-M3b-6, before M8).
export type Language = 'en' | 'hi';
export const LANGUAGES = ['en', 'hi'] as const satisfies readonly Language[];

export interface CopyEntry {
  readonly en: string;
  readonly hi: string;
  readonly review: 'pending' | 'approved';
}
export type CopyArea = Readonly<Record<string, CopyEntry>>;

/** Keeps the keys of an area as literal types. */
export const defineCopy = <const A extends CopyArea>(area: A): A => area;

/** The `{…}` names in a text, for the compiler. */
type NamesIn<Text extends string> = Text extends `${string}{${infer Name}}${infer Rest}`
  ? Name | NamesIn<Rest>
  : never;
type Filled = Readonly<Record<string, string | number>>;
/** What a text needs beside its key: nothing, or a value for each of its names. */
export type ValuesFor<Text extends string> = string extends Text
  ? [values?: Filled]
  : [NamesIn<Text>] extends [never]
    ? []
    : [values: Readonly<Record<NamesIn<Text>, string | number>>];

/** The names in `{…}`, sorted, each once. */
export const placeholdersOf = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => m[1] ?? ''))].sort();

/** The entry in one language with its placeholders filled. A missing or unknown name throws: a bug, never shown text. */
export const say = <E extends CopyEntry>(
  entry: E,
  language: Language,
  ...[given]: ValuesFor<E['en']>
): string => {
  const values: Filled = given ?? {};
  const names = placeholdersOf(entry[language]);
  if (names.join() !== Object.keys(values).sort().join()) throw new Error('copy values do not fit');
  return entry[language].replace(/\{([a-zA-Z]+)\}/g, (_match, name: string) =>
    String(values[name]),
  );
};
