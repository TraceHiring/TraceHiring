// M2-REV-14 (M2-6, I-M2-9, rule 9): one date-of-birth / age column rule for the browser's header check and the api's
// row-key check. Header text (the CSV) and row keys (JSON) both go through isDobOrAgeColumn. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { isDobOrAgeColumn } from './contracts-m2.js';

/** Every header or key the browser and the api refused before this change, plus the "Age in years" family. */
const REFUSED = [
  // the browser's earlier list (apps/recruiter file.test.ts)
  'dob',
  'DOB',
  'date_of_birth',
  'Date of Birth',
  'birth_date',
  'birthday',
  'year_of_birth',
  'age',
  'd_o_b',
  'age_years',
  'years_old',
  // the api's earlier list (services/api uploads rows.test.ts)
  'dateOfBirth',
  'birthYear',
  'ageYears',
  'yearsOld',
  // M2-REV-14: what the browser let through as unknown_column
  'Age in years',
  'age_in_years',
  'ageInYears',
  'Age (years)',
  'years old',
  'D.O.B',
  'DoB',
  'candidate_age',
  'candidateAge',
  'age_group',
  'age18',
  // review spec F3: the plural is the same word (the api's old /^age/ refused it)
  'ages',
  'candidate_ages',
  'candidateAges',
];

/** The columns the screen knows (snake and the api's camel keys) and near misses that are not age data. */
const NOT_AGE = [
  'full_name',
  'email',
  'e_mail',
  'phone',
  '18_or_older',
  'slot_starts_at',
  'language',
  'rowNo',
  'fullName',
  'adult18',
  'slotStartsAt',
  'city',
  'manager',
  'page',
  'stage',
  'stages',
  'college',
  'agent',
  'agents',
  'agency',
  'agenda',
  'percentage',
  'languages',
  'pages',
];

describe('isDobOrAgeColumn (M2-REV-14)', () => {
  it.each(REFUSED)('refuses %s', (name) => {
    expect(isDobOrAgeColumn(name)).toBe(true);
  });
  it.each(NOT_AGE)('leaves %s to the column check', (name) => {
    expect(isDobOrAgeColumn(name)).toBe(false);
  });
});
