// @vitest-environment happy-dom
// AT-M3b-29 (specs/m3b-candidate-experience.md B-25, B-31): "Candidate information and support" at /settings/candidate-info. Staff
// read it; owners and admins change it. The fields are checked with OrgPoliciesUpdateReq and each error stands at its
// field; empty text is null; the version goes back as read, and a 409 keeps what was typed. Synthetic data only.
import type { OrgPoliciesRes } from '@trace/shared/contracts/m3b';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiContext, OrgInfoContext } from '../../api/runtime';
import { failure, fakeApi, info, type Handler } from '../../bank/testing/api.test-helpers';
import { mountScreen, type Mounted } from '../../bank/testing/dom.test-helpers';
import { buildRoutes } from '../../routes';
import { NO_ACCESS_TEXT, navFor } from '../../shell/nav';
import { MISSING_CONTACT_TEXT, NoticeSettingsRoute } from './NoticeSettingsPage';

const STORED: OrgPoliciesRes = {
  extraTimeAutoMaxPct: 25,
  fiduciaryName: 'Synthetic Staffing',
  grievanceContact: 'grievance@example.test',
  supportEmail: 'help@example.test',
  supportWhatsapp: null,
  version: 4,
};

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function mount(handler: Handler, ...roles: string[]) {
  const { api, calls } = fakeApi(handler);
  mounted = await mountScreen(<NoticeSettingsRoute />, {
    api,
    info: info(...(roles.length === 0 ? ['admin'] : roles)),
  });
  return { el: mounted, calls };
}

const stored =
  (patch: Partial<OrgPoliciesRes> = {}): Handler =>
  (call) =>
    call.method === 'GET' ? { body: { ...STORED, ...patch } } : undefined;

const LABELS = {
  pct: 'Automatic extra time (percent, 0 to 25)',
  name: 'Legal name of the organisation',
  grievance: 'Grievance contact email',
  email: 'Support email (optional)',
  whatsapp: 'Support WhatsApp number (optional)',
};

const save = (el: Mounted) => el.submit(el.button('Save settings').closest('form') as Element);

/** The text of the error a field points at, or null. */
const errorOf = (el: Mounted, label: string): string | null => {
  const field = el.field(label);
  if (field.getAttribute('aria-invalid') !== 'true') return null;
  const ids = (field.getAttribute('aria-describedby') ?? '').split(' ');
  return ids
    .map((id) => el.container.querySelector(`[id="${id}"][role="alert"]`)?.textContent ?? '')
    .join('');
};

describe('owners and admins', () => {
  it.each(['org_owner', 'admin'])('%s: the stored values in named fields', async (role) => {
    const { el, calls } = await mount(stored(), role);
    expect(calls.map((c) => [c.method, c.path])).toEqual([['GET', '/policies']]);
    expect(Object.values(LABELS).map((label) => el.field(label).value)).toEqual([
      '25',
      'Synthetic Staffing',
      'grievance@example.test',
      'help@example.test',
      '',
    ]);
    expect(el.button('Save settings').type).toBe('submit');
    expect(el.text()).not.toContain(MISSING_CONTACT_TEXT);
  });

  it('sends the fields with the version as read; empty text is null, spaces are trimmed', async () => {
    const { el, calls } = await mount((call) =>
      call.method === 'PUT' ? { body: { ...(call.body as object), version: 5 } } : stored()(call),
    );
    await el.type(el.field(LABELS.email), '   ');
    await el.type(el.field(LABELS.name), '  Synthetic Staffing Two ');
    await el.type(el.field(LABELS.pct), '10');
    await save(el);
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: '/policies' });
    expect(calls.at(-1)?.body).toEqual({
      extraTimeAutoMaxPct: 10,
      fiduciaryName: 'Synthetic Staffing Two',
      grievanceContact: 'grievance@example.test',
      supportEmail: null,
      supportWhatsapp: null,
      version: 4,
    });
    expect(el.container.querySelector('[role="status"]')?.textContent).toBe('Saved.');
    // The next save goes with the version the answer carried.
    await save(el);
    expect(calls.at(-1)?.body).toMatchObject({ version: 5 });
  });

  it.each<[keyof typeof LABELS, string]>([
    ['pct', '26'],
    ['pct', ''],
    ['pct', '2.5'],
    ['name', '   '],
    ['name', 'x'.repeat(201)],
    ['grievance', 'not an address'],
    ['email', 'a?b@example.test'],
    ['whatsapp', '98765'],
  ])('%s = "%s" is an error at its field and nothing is sent', async (key, value) => {
    const { el, calls } = await mount(stored());
    await el.type(el.field(LABELS[key]), value);
    await save(el);
    expect(errorOf(el, LABELS[key])).toMatch(/\w/);
    for (const other of Object.values(LABELS).filter((l) => l !== LABELS[key])) {
      expect(errorOf(el, other)).toBeNull();
    }
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(document.activeElement).toBe(el.field(LABELS[key]));
  });

  it('409 keeps what was typed, says so, and reloads only when asked', async () => {
    let reads = 0;
    const { el, calls } = await mount((call) => {
      if (call.method === 'PUT') return failure(409, 'conflict');
      reads += 1;
      return { body: reads === 1 ? STORED : { ...STORED, fiduciaryName: 'Changed', version: 6 } };
    });
    await el.type(el.field(LABELS.name), 'Typed name');
    await save(el);
    expect(el.container.querySelector('[role="alert"]')?.textContent).toContain(
      'Somebody else changed these settings',
    );
    expect(el.field(LABELS.name).value).toBe('Typed name');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    await el.click(el.button('Reload the current settings'));
    expect(el.field(LABELS.name).value).toBe('Changed');
    expect(el.maybeButton('Reload the current settings')).toBeNull();
    await save(el);
    expect(calls.at(-1)?.body).toMatchObject({ version: 6 });
  });

  it('what is typed while a save runs stays, and the page says that it is not saved yet', async () => {
    let answer: () => void = () => undefined;
    const { el, calls } = await mount((call) =>
      call.method === 'PUT'
        ? {
            body: { ...(call.body as object), version: 5 },
            after: new Promise<void>((resolve) => {
              answer = resolve;
            }),
          }
        : stored()(call),
    );
    await el.type(el.field(LABELS.name), '  First name ');
    await save(el);
    await el.type(el.field(LABELS.email), 'later@example.test');
    answer();
    await el.settle();
    // The answer of the server for what was sent, and the words that came after it.
    expect(el.field(LABELS.name).value).toBe('First name');
    expect(el.field(LABELS.email).value).toBe('later@example.test');
    expect(el.container.querySelector('[role="status"]')?.textContent).toBe(
      'Saved. What you typed after that is not saved yet.',
    );
    await save(el);
    answer();
    await el.settle();
    expect(calls.at(-1)?.body).toMatchObject({
      fiduciaryName: 'First name',
      supportEmail: 'later@example.test',
      version: 5,
    });
    expect(el.container.querySelector('[role="status"]')?.textContent).toBe('Saved.');
  });

  it('a field typed again while its own save runs keeps the newer words', async () => {
    let answer: () => void = () => undefined;
    const { el } = await mount((call) =>
      call.method === 'PUT'
        ? {
            body: { ...(call.body as object), version: 5 },
            after: new Promise<void>((resolve) => {
              answer = resolve;
            }),
          }
        : stored()(call),
    );
    await el.type(el.field(LABELS.name), 'First name');
    await save(el);
    await el.type(el.field(LABELS.name), 'Second name');
    answer();
    await el.settle();
    expect(el.field(LABELS.name).value).toBe('Second name');
    expect(el.container.querySelector('[role="status"]')?.textContent).toContain('not saved yet');
  });

  it('another failure shows the fixed text and keeps the typed values', async () => {
    const { el } = await mount((call) =>
      call.method === 'PUT' ? failure(503, 'unavailable') : stored()(call),
    );
    await el.type(el.field(LABELS.name), 'Typed name');
    await save(el);
    expect(el.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.field(LABELS.name).value).toBe('Typed name');
  });

  it('says what a missing grievance contact means', async () => {
    const { el } = await mount(stored({ grievanceContact: null }));
    expect(el.text()).toContain(MISSING_CONTACT_TEXT);
    expect(MISSING_CONTACT_TEXT).toMatch(/cannot be published/);
    expect(MISSING_CONTACT_TEXT).toMatch(/cannot give consent/);
  });
});

describe('a recruiter', () => {
  it('reads the values and has nothing to change them with', async () => {
    const { el, calls } = await mount(stored({ grievanceContact: null }), 'recruiter');
    expect(calls).toHaveLength(1);
    expect(el.text()).toContain('Synthetic Staffing');
    expect(el.text()).toContain('help@example.test');
    expect(el.text()).toContain('Not set');
    expect(el.text()).toContain('Only an owner or admin can change these.');
    expect(el.text()).toContain(MISSING_CONTACT_TEXT);
    expect(el.container.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
  });
});

describe('who sees it', () => {
  it('is a staff page in the route table and the nav', () => {
    const gate = buildRoutes(null)[0]?.children?.find((c) => c.path === undefined && !c.index);
    const route = gate?.children?.find((c) => c.path === 'settings/candidate-info');
    for (const role of ['org_owner', 'admin', 'recruiter', 'reviewer', 'hiring_manager']) {
      const html = renderToString(
        <MemoryRouter>
          <OrgInfoContext value={info(role)}>
            <ApiContext value={null}>{route?.element}</ApiContext>
          </OrgInfoContext>
        </MemoryRouter>,
      );
      const staff = ['org_owner', 'admin', 'recruiter'].includes(role);
      expect(html.includes(NO_ACCESS_TEXT), role).toBe(!staff);
      expect(
        navFor([role], null).some((i) => i.to === '/settings/candidate-info'),
        role,
      ).toBe(staff);
    }
    expect(navFor(['admin'], null)).toContainEqual({
      to: '/settings/candidate-info',
      label: 'Candidate information and support',
    });
  });
});
