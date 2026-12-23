// @vitest-environment happy-dom
// AT-M3b-29 (specs/m3b-candidate-experience.md B-15, B-41, W0-13): voice questions in the recruiter app. The item
// editor's two times and their bounds, the question language of every format, the three import columns, pools and the
// section editor, and the BPO Voice template. Synthetic data only.
import { VOICE_ITEM_LIMITS, type BankItemDetail } from '@trace/shared/contracts/m1';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fromDraftView,
  poolGap,
  newSection,
  setFormat,
  setMode,
  setNavigation,
  sectionIssues,
  servedCount,
} from '../../authoring/editor-v2-model';
import { FromTemplateView } from '../../authoring/FromTemplateRoute';
import { SectionsEditorView } from '../../authoring/SectionsEditor';
import { buildRow } from '../import/rows';
import {
  inProcessWorker,
  itemRow,
  mcqRow,
  xlsxEntries,
  zipBytes,
} from '../import/fixtures.test-helpers';
import { parseImport } from '../import/parse';
import { fieldLabel, rowErrorText } from '../import/texts';
import { DOCX_META_KEYS, ITEM_HEADERS, emptyValues, type ItemHeader } from '../import/template';
import { FilterForm } from '../FilterForm';
import { EMPTY_FILTERS } from '../filters';
import { emptyItemForm, formFromDetail, toDraft, type ItemForm } from '../item-form';
import { ItemContentView } from '../ItemContentView';
import { ItemFormView } from '../ItemFormView';
import { NewPoolForm } from '../PoolsRoute';
import { fakeApi, info } from '../testing/api.test-helpers';
import { mountScreen, type Mounted } from '../testing/dom.test-helpers';

const uid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const noop = () => undefined;

const voiceForm = (patch: Partial<ItemForm> = {}): ItemForm => ({
  ...emptyItemForm('voice'),
  stem: '[synthetic] Tell a caller where the parcel is.',
  skillKey: 'spoken_english',
  difficulty: '0.4',
  ...patch,
});

const detail = (content: Record<string, unknown>): BankItemDetail =>
  ({
    itemId: uid(1),
    itemVersionId: uid(2),
    versionNo: 1,
    workspaceId: uid(3),
    status: 'draft',
    origin: 'human',
    isParameterised: false,
    librarySourced: false,
    createdBy: uid(4),
    approvedBy: null,
    approvedAt: null,
    exposureCount: 0,
    content: {
      format: 'voice',
      stem: '[synthetic] Greet the caller.',
      prepSeconds: 0,
      maxAnswerSeconds: 120,
      skillKey: 'spoken_english',
      difficulty: 0.5,
      ...content,
    },
  }) as BankItemDetail;

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function mountForm(start: ItemForm, errors = [] as { path: string; message: string }[]) {
  let form = start;
  const Harness = () => (
    <ItemFormView
      form={form}
      errors={errors}
      formatLocked={false}
      onChange={(next) => {
        form = next;
      }}
    />
  );
  mounted = await mountScreen(<Harness />, { api: null, info: info('recruiter') });
  return { el: mounted, form: () => form };
}

describe('a voice question in the item editor', () => {
  it('starts with the default times and becomes a draft with them and nothing of other kinds', () => {
    const form = voiceForm();
    expect([form.prepSeconds, form.maxAnswerSeconds]).toEqual([
      String(VOICE_ITEM_LIMITS.prepSeconds.default),
      String(VOICE_ITEM_LIMITS.maxAnswerSeconds.default),
    ]);
    expect(toDraft(form)).toEqual({
      ok: true,
      draft: {
        format: 'voice',
        stem: '[synthetic] Tell a caller where the parcel is.',
        skillKey: 'spoken_english',
        difficulty: 0.4,
        prepSeconds: 30,
        maxAnswerSeconds: 90,
      },
    });
  });

  it.each<[keyof ItemForm & ('prepSeconds' | 'maxAnswerSeconds'), string, boolean]>([
    ['prepSeconds', '0', true],
    ['prepSeconds', '120', true],
    ['prepSeconds', '121', false],
    ['prepSeconds', '-1', false],
    ['prepSeconds', '1.5', false],
    ['prepSeconds', '', false],
    ['maxAnswerSeconds', '15', true],
    ['maxAnswerSeconds', '300', true],
    ['maxAnswerSeconds', '14', false],
    ['maxAnswerSeconds', '301', false],
    ['maxAnswerSeconds', '', false],
  ])('%s = "%s" is accepted: %s', (key, value, ok) => {
    const result = toDraft(voiceForm({ [key]: value }));
    expect(result.ok).toBe(ok);
    if (!result.ok) {
      expect(result.errors.map((e) => e.path)).toEqual([key]);
      const limits = VOICE_ITEM_LIMITS[key];
      expect(result.errors[0]?.message).toContain(
        `${String(limits.min)} to ${String(limits.max)} seconds`,
      );
    }
  });

  it('a question longer than 2000 characters is refused with that number', () => {
    const result = toDraft(voiceForm({ stem: 'x'.repeat(VOICE_ITEM_LIMITS.stemMax + 1) }));
    expect(result).toEqual({
      ok: false,
      errors: [{ path: 'stem', message: 'Write the question (1 to 2000 characters).' }],
    });
  });

  it('offers Voice as a format with its two time fields, no options and no rubric', async () => {
    const { el, form } = await mountForm(emptyItemForm('mcq'));
    const radio = [...el.container.querySelectorAll('label')].find(
      (l) => l.textContent === 'Voice',
    );
    await el.click(radio?.querySelector('input') ?? el.button('missing'));
    expect(form().format).toBe('voice');
    el.unmount();
    const voice = await mountForm(voiceForm());
    expect(voice.el.field('Preparation time (seconds, 0 to 120)').value).toBe('30');
    expect(voice.el.field('Answer time (seconds, 15 to 300)').value).toBe('90');
    expect(voice.el.text()).not.toMatch(/Options|Rubric|Variants/);
    await voice.el.type(voice.el.field('Answer time (seconds, 15 to 300)'), '45');
    expect(voice.form().maxAnswerSeconds).toBe('45');
  });

  it('links each time error to its field', async () => {
    const { el } = await mountForm(voiceForm(), [
      { path: 'prepSeconds', message: 'prep wrong' },
      { path: 'maxAnswerSeconds', message: 'answer wrong' },
    ]);
    for (const [label, message] of [
      ['Preparation time (seconds, 0 to 120)', 'prep wrong'],
      ['Answer time (seconds, 15 to 300)', 'answer wrong'],
    ] as const) {
      const field = el.field(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const id = field.getAttribute('aria-describedby') ?? '';
      expect(el.container.querySelector(`[id="${id}"]`)?.textContent).toBe(message);
    }
  });

  it('a stored voice item fills the form, and the read view names its times and language', () => {
    const form = formFromDetail(detail({ language: 'hi' }));
    expect([form.prepSeconds, form.maxAnswerSeconds, form.language]).toEqual(['0', '120', 'hi']);
    expect(toDraft(form)).toMatchObject({ ok: true, draft: { language: 'hi', prepSeconds: 0 } });
    const html = renderToString(<ItemContentView detail={detail({ language: 'hi' })} />);
    expect(html).toContain('Preparation time: 0 seconds. Answer time: 120 seconds.');
    expect(html).toContain('Hindi');
  });
});

describe('the question language (B-41)', () => {
  it.each(['mcq', 'written', 'voice'] as const)('%s offers English and Hindi', async (format) => {
    const { el, form } = await mountForm(emptyItemForm(format));
    const choice = (name: string) =>
      [...el.container.querySelectorAll('label')]
        .find((l) => l.textContent === name)
        ?.querySelector('input') as HTMLInputElement;
    expect(choice('English').checked).toBe(true);
    await el.click(choice('Hindi'));
    expect(form().language).toBe('hi');
  });

  it('a Hindi question is marked as Hindi with its options, in the form and in the read view', async () => {
    const options = [
      { id: 'o1', text: 'हाँ' },
      { id: 'o2', text: 'नहीं' },
    ];
    const hindi: ItemForm = {
      ...emptyItemForm('mcq'),
      ...{ language: 'hi', stem: 'क्या?', options, keyOptionId: 'o1', parameterised: true },
    };
    const names = ['Question', 'Option 1', 'Option 2', 'Question template', 'Option template 1'];
    const { el } = await mountForm(hindi);
    expect(names.map((name) => el.field(name).getAttribute('lang'))).toEqual(names.map(() => 'hi'));
    el.unmount();
    const english = await mountForm({ ...hindi, language: '' });
    expect(names.map((name) => english.el.field(name).hasAttribute('lang'))).toEqual(
      names.map(() => false),
    );
    const host = document.createElement('div');
    const content = {
      format: 'mcq',
      language: 'hi',
      stem: 'क्या?',
      options,
      key: { optionId: 'o1' },
    };
    host.innerHTML = renderToString(
      <ItemContentView
        detail={detail({ ...content, prepSeconds: undefined, maxAnswerSeconds: undefined })}
      />,
    );
    expect([...host.querySelectorAll('[lang="hi"]')].map((e) => e.textContent)).toEqual([
      'क्या?',
      'हाँ',
      'नहीं',
    ]);
  });

  it('is not sent for a new English question, and is sent when a Hindi one becomes English', () => {
    expect(toDraft(voiceForm())).not.toHaveProperty('draft.language');
    expect(toDraft(voiceForm({ language: 'hi' }))).toHaveProperty('draft.language', 'hi');
    expect(toDraft(voiceForm({ language: 'en' }))).toHaveProperty('draft.language', 'en');
  });
});

describe('the three import columns', () => {
  const build = (values: Partial<Record<ItemHeader, string>>) =>
    buildRow(
      {
        rowNo: 2,
        values: {
          ...emptyValues(),
          format: 'voice',
          skill: 'spoken_english',
          difficulty: '0.5',
          stem: '[synthetic] Greet the caller.',
          ...values,
        },
        extraProblems: [],
        inlineImage: null,
      },
      () => ({ kind: 'none' }),
    );

  it('are in the template and its docx meta keys', () => {
    for (const name of ['prep_seconds', 'max_answer_seconds', 'language'] as const) {
      expect(ITEM_HEADERS).toContain(name);
      expect(DOCX_META_KEYS).toContain(name);
    }
  });

  it('make a voice row; empty times are left to the api’s defaults', () => {
    expect(build({}).row).toEqual({
      rowNo: 2,
      format: 'voice',
      skillKey: 'spoken_english',
      difficulty: 0.5,
      stem: '[synthetic] Greet the caller.',
    });
    expect(
      build({ prep_seconds: '0', max_answer_seconds: '300', language: 'HI' }).row,
    ).toMatchObject({ prepSeconds: 0, maxAnswerSeconds: 300, language: 'hi' });
  });

  it.each<[string, string, Partial<Record<ItemHeader, string>>]>([
    ['prep_seconds', 'bad_format', { prep_seconds: '121' }],
    ['prep_seconds', 'bad_format', { prep_seconds: 'soon' }],
    ['max_answer_seconds', 'bad_format', { max_answer_seconds: '14' }],
    ['language', 'bad_format', { language: 'fr' }],
    ['stem', 'too_long', { stem: 'x'.repeat(2001) }],
    ['param_spec_json', 'bad_param_spec', { param_spec_json: '{}' }],
  ])('a bad %s is named with %s', (field, code, values) => {
    expect(build(values)).toEqual({ row: null, issues: [{ rowNo: 2, field, code }] });
    expect(fieldLabel(field)).not.toBe(field);
    expect(rowErrorText(code)).not.toBe('The row has a problem.');
  });

  // D5-SPEC-9: such a cell is named, never dropped without a word.
  it.each<[ItemHeader, string]>([
    ['option_a', 'Yes'],
    ['option_f', 'No'],
    ['correct', 'a'],
    ['rubric_key', 'clarity-v1'],
  ])('a voice row with a value in %s names that column', (field, value) => {
    expect(build({ [field]: value })).toEqual({
      row: null,
      issues: [{ rowNo: 2, field, code: 'bad_format' }],
    });
  });

  it('a voice row with several such cells names each column once', () => {
    const { issues } = build({ option_a: 'x', option_b: 'y', correct: 'b', rubric_key: 'k' });
    expect(issues.map((i) => i.field)).toEqual(['option_a', 'option_b', 'correct', 'rubric_key']);
  });

  it('another format names no time, and may name its language', () => {
    const written = { format: 'written', rubric_key: 'clarity-v1' };
    expect(build({ ...written, prep_seconds: '30' }).issues).toEqual([
      { rowNo: 2, field: 'prep_seconds', code: 'bad_format' },
    ]);
    expect(build({ ...written, language: 'hi' }).row).toMatchObject({ language: 'hi' });
  });

  const parse = (bytes: Uint8Array<ArrayBuffer>) =>
    parseImport(
      { file: new File([bytes], 'items.xlsx'), imagesZip: null },
      { createWorker: inProcessWorker() },
    );

  it('are read from a workbook, and a workbook without them still imports', async () => {
    const voice = itemRow({
      format: 'voice',
      skill: 'spoken_english',
      difficulty: 0.5,
      stem: '[synthetic] Greet the caller.',
      prep_seconds: 20,
      max_answer_seconds: 60,
      language: 'hi',
    });
    const full = await parse(zipBytes(xlsxEntries([voice])));
    expect(full.ok && full.parsed.rows[0]).toMatchObject({
      format: 'voice',
      prepSeconds: 20,
      maxAnswerSeconds: 60,
      language: 'hi',
    });
    // The fifteen columns of a file made before M3b.
    const headers = ITEM_HEADERS.slice(0, 15);
    const old = await parse(zipBytes(xlsxEntries([mcqRow(1).slice(0, 15)], { headers })));
    expect(old.ok && old.parsed.rows).toHaveLength(1);
  });
});

describe('pools, the section editor and the template', () => {
  it('a pool can be a voice pool, and the bank list can be filtered to voice', async () => {
    const made: unknown[] = [];
    mounted = await mountScreen(
      <NewPoolForm busy={false} failure={null} onCreate={(request) => made.push(request)} />,
      { api: fakeApi(() => undefined).api, info: info('recruiter') },
    );
    const el = mounted;
    await el.type(el.field('Pool name'), 'Synthetic voice pool');
    const radio = [...el.container.querySelectorAll('label')].find(
      (l) => l.textContent === 'Voice',
    );
    await el.click(radio?.querySelector('input') ?? el.button('missing'));
    await el.submit(el.container.querySelector('form') as Element);
    expect(made).toEqual([{ name: 'Synthetic voice pool', format: 'voice' }]);
    const filter = renderToString(
      <FilterForm
        kind="bank"
        value={EMPTY_FILTERS}
        error={null}
        onChange={noop}
        onApply={noop}
        onReset={noop}
      />,
    );
    expect(filter).toContain('<option value="voice">Voice</option>');
  });

  it('a voice section always draws from a pool and goes forward only', () => {
    const voice = setFormat(newSection('inline', 'mcq'), 'voice');
    expect([voice.format, voice.mode, voice.navigation, voice.shuffleOptions]).toEqual([
      'voice',
      'pool',
      'forward_only',
      false,
    ]);
    expect(setMode(voice, 'inline')).toBe(voice);
    expect(setNavigation(voice, 'free')).toBe(voice);
    expect(newSection('pool', 'voice').name).toBe('Voice answers');
    expect(sectionIssues({ sections: [voice] } as never).map((i) => i.code)).toContain(
      'pool_missing',
    );
  });

  // W0-13: a voice question counts twice towards the 100 questions a candidate can be served.
  it.each<[string, ['voice' | 'mcq' | 'written', string][], number, boolean]>([
    ['50 voice questions', [['voice', '50']], 100, false],
    ['51 voice questions', [['voice', '51']], 102, true],
    [
      '51 voice questions in two sections',
      [
        ['voice', '26'],
        ['voice', '25'],
      ],
      102,
      true,
    ],
    [
      '40 voice and 20 others',
      [
        ['voice', '40'],
        ['mcq', '20'],
      ],
      100,
      false,
    ],
    [
      '40 voice and 21 others',
      [
        ['voice', '40'],
        ['written', '21'],
      ],
      101,
      true,
    ],
    ['100 without a voice section', [['mcq', '100']], 100, false],
    ['a voice section with no number typed yet', [['voice', '']], 0, false],
  ])('%s: counted, and too many is an issue of the test', (_name, drawn, count, tooMany) => {
    const sections = drawn.map(([format, drawCount]) => ({
      ...newSection('pool', format),
      drawCount,
    }));
    const form = { sections } as never;
    expect(servedCount(form)).toBe(count);
    expect(sectionIssues(form).some((i) => i.code === 'served_total')).toBe(tooMany);
  });

  it('needs one more question in the pool than it draws, to publish', () => {
    expect(poolGap(2, 2, 'voice').forPublish).toBe(1);
    expect(poolGap(3, 2, 'voice').forPublish).toBe(0);
    expect(poolGap(2, 2, 'mcq').forPublish).toBe(0);
  });

  it('the section editor offers Voice and only the pool source for it', () => {
    const form = fromDraftView({
      test: {
        id: uid(1),
        workspaceId: uid(2),
        name: 'Synthetic',
        createdAt: '2026-10-01T00:00:00Z',
      },
      version: {
        id: uid(3),
        versionNo: 1,
        status: 'draft',
        durationMinutes: 30,
        qualityCutoff: 40,
        publishedAt: null,
        sections: [],
      },
    } as never);
    const section = { ...newSection('pool', 'voice'), drawCount: '1' };
    const html = renderToString(
      <SectionsEditorView
        form={{ ...form, sections: [section] }}
        pools={[]}
        readOnly={false}
        onChange={noop}
      />,
    );
    const host = document.createElement('div');
    host.innerHTML = html;
    const options = (label: string) =>
      [...host.querySelectorAll('label')]
        .filter((l) => l.querySelector('span')?.textContent === label)
        .flatMap((l) => [...l.querySelectorAll('option')].map((o) => o.textContent));
    expect(options('Question type')).toEqual(['Multiple choice', 'Written answer', 'Voice answer']);
    expect(options('Question source')).toEqual(['Draw from a pool']);
    expect(options('Navigation')).toEqual(['Forward only']);
    expect(host.textContent).not.toContain('Shuffle answer options');
    expect(host.textContent).toContain('one more approved question');
    expect(host.textContent).toContain(
      'A test has at most 50 voice questions: each counts twice towards the 100 questions a candidate can be served.',
    );
  });

  it('the BPO Voice template keeps its voice section; only typing is left out', () => {
    const html = renderToString(
      <MemoryRouter>
        <FromTemplateView
          status="ready"
          templates={[]}
          hasMore={false}
          loadingMore={false}
          selected={null}
          jobTitle=""
          jdText=""
          busy={false}
          error={null}
          created={
            {
              draft: { test: { id: uid(1), name: 'Voice associate' } },
              skippedSections: [{ title: 'Typing speed', format: 'typing' }],
            } as never
          }
          proposal={{ kind: 'none' }}
          onSelect={noop}
          onJobTitle={noop}
          onJdText={noop}
          onMore={noop}
          onPropose={noop}
          onCreate={noop}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('Typing speed (typing section)');
    expect(html).not.toContain('voice section');
  });
});
