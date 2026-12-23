// The practice test's file (specs/m3b-candidate-experience.md B-2, Q52), checked by hand: it is served as it is and could be
// anything. Each text is in both languages, so practice speaks the language of the page.
import type { Language } from '../i18n/define';

type Text = Readonly<Record<Language, string>>;
export type PracticeItem =
  | { kind: 'mcq'; prompt: Text; options: { id: string; label: Text }[] }
  | { kind: 'written'; prompt: Text; maxChars: number }
  | { kind: 'voice'; prompt: Text; prepSeconds: number; maxAnswerSeconds: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isText = (v: unknown): v is Text =>
  isObj(v) && (['en', 'hi'] as const).every((l) => typeof v[l] === 'string' && v[l] !== '');
const isBetween = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

const isItem = (v: unknown): v is PracticeItem => {
  if (!isObj(v) || !isText(v['prompt'])) return false;
  switch (v['kind']) {
    case 'mcq':
      return (
        Array.isArray(v['options']) &&
        v['options'].length >= 2 &&
        v['options'].every((o) => isObj(o) && typeof o['id'] === 'string' && isText(o['label']))
      );
    case 'written':
      return isBetween(v['maxChars'], 1, 10_000);
    case 'voice':
      return isBetween(v['prepSeconds'], 0, 120) && isBetween(v['maxAnswerSeconds'], 15, 300);
    default:
      return false;
  }
};

/** The questions, or null when the file is missing or is not one of ours. */
export const questionsOf = (file: unknown): PracticeItem[] | null =>
  isObj(file) &&
  Array.isArray(file['items']) &&
  file['items'].length > 0 &&
  file['items'].every(isItem)
    ? file['items']
    : null;
