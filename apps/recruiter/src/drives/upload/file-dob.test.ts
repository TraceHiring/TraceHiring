// M2-REV-14 (M2-6, E21, rule 9): the browser refuses every date-of-birth or age header the api refuses, with the
// date_of_birth_column copy (not unknown_column), through the one rule shared with the api (contracts-m2).
import { describe, expect, it } from 'vitest';
import { csvOf, csvRow, HEADER } from '../testing/fixtures.test-helpers';
import { checkInviteBytes } from './file';

const check = (text: string) => checkInviteBytes('people.csv', new TextEncoder().encode(text));

describe('date-of-birth and age headers (M2-REV-14)', () => {
  it.each([
    'Age in years',
    'age in years',
    'Age-in-years',
    'Age (years)',
    'years old',
    'D.O.B',
    'candidate age',
    'age group',
    'dob',
    'Date of Birth',
    'age',
  ])('%s gets the date_of_birth_column refusal', (column) => {
    expect(check(csvOf(`${HEADER},${column}`, `${csvRow(1)},24`))).toEqual({
      ok: false,
      refusal: 'date_of_birth_column',
    });
  });

  it('a known column that only contains the letters "age" (language) is still read', () => {
    const result = check(csvOf('full_name,email,language', 'Asha Rao,a@example.test,hi'));
    expect(result.ok).toBe(true);
  });
});
