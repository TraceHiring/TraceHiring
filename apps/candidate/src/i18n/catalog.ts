// Every candidate text in both languages, by key (specs/m3b-candidate-experience.md B-5, §4.7): the list the tests read
// (catalog.test.ts, AT-M3b-24). No screen imports it: a screen takes its own area with `useCopy` (language.tsx), so a lazy
// screen's texts load with it. The lead owns this file; a new area file gets a line here, and candidate-guards.test.ts
// fails while it is missing.
import { deviceCheckCopy } from '../device-check/copy';
import { helpCopy } from '../help/copy';
import { lobbyCopy } from '../lobby/copy';
import { practiceCopy } from '../practice/copy';
import { scheduleCopy } from '../schedule/copy';
import { statusCopy } from '../status/copy';
import { testCopy } from '../test/copy';
import { voiceCopy } from '../voice/copy';
import { commonCopy } from './common';
import type { CopyArea } from './define';

/** By the file under src/. */
export const AREAS: Readonly<Record<string, CopyArea>> = {
  './i18n/common.ts': commonCopy,
  './lobby/copy.ts': lobbyCopy,
  './schedule/copy.ts': scheduleCopy,
  './status/copy.ts': statusCopy,
  './help/copy.ts': helpCopy,
  './test/copy.ts': testCopy,
  './voice/copy.ts': voiceCopy,
  './practice/copy.ts': practiceCopy,
  './device-check/copy.ts': deviceCheckCopy,
};
export const AREA_KEYS: readonly string[] = Object.values(AREAS).flatMap((a) => Object.keys(a));
export const CATALOG: CopyArea = Object.assign({}, ...Object.values(AREAS)) as CopyArea;
