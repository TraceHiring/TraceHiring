// @vitest-environment happy-dom
// M2 self-reschedule against a fake edge (specs/m2-scheduling-invites.md §6.6, R5-19, R5-24, E10, E11, E25; lead
// decision g; candidate side of AT-M2-07, AT-M2-21, AT-M2-34). "Can't make this time?" asks for a code with purpose
// `manage`, the portal token from the verify answer is sent as Bearer on the two portal routes only and never stored
// (memory only), the slot list shows times and an available/not-available mark (never a count, rule 5), and each
// api refusal (`reschedule_used`, `too_late_to_reschedule`, `slot_full`, an ended portal token) has its own copy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Boot } from '../boot';
import {
  buttonByText,
  h1Text,
  mockFetch,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
  type Route,
} from '../dom.test-helpers';
import { json, LINK_TOKEN, LOBBY_TOKEN } from '../fixtures.test-helpers';
import { describedBy, pressFocused as click } from '../steps/screens.test-helpers';
import {
  driveResolve,
  PORTAL_TOKEN,
  scheduled,
  SLOT_A,
  SLOT_B,
  SLOT_B_STARTS,
  SLOT_C,
  SLOTS,
} from '../schedule/fixtures.test-helpers';

const SLOT_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SLOT_D_STARTS = '2026-12-04T05:00:00.000Z';
import { istTime } from '../schedule/time';
import { commonCopy } from '../i18n/common';
import { lobbyCopy } from '../lobby/copy';
import { scheduleCopy } from '../schedule/copy';
import { say } from '../i18n/define';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const boot: Boot = { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN };
const OTP_SENT = { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' };
const PORTAL = { portalToken: PORTAL_TOKEN, expiresAt: '2026-11-30T10:30:00.000Z' };

/** Seat counts or other people (rule 5), or outcome words (rule 2). */
const COUNT_OR_OUTCOME =
  /\b\d+\s*(?:seats?|places?|spots?|left|remaining|booked|candidates?)\b|\b(?:seats?|capacity|reject(?:ed)?)\b/i;

let app: Mounted | undefined;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A fake edge for a drive invitation in `phase`; `routes` override the defaults. */
const edgeFor = (phase: Parameters<typeof scheduled>[0], routes: Record<string, Route> = {}) =>
  mockFetch({
    'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled(phase))),
    'POST /v1/otp/request': () => json(200, OTP_SENT),
    'POST /v1/otp/verify': () => json(200, PORTAL),
    'GET /v1/portal/slots': () => json(200, SLOTS),
    'POST /v1/portal/reschedule': () => json(200, { ok: true, slotStartsAt: SLOT_B_STARTS }),
    ...routes,
  });

const radioFor = (root: ParentNode, slotId: string) =>
  root.querySelector<HTMLInputElement>(`input[type="radio"][value="${slotId}"]`);

/** From the first screen to the slot list: the manage entry, a code, the portal token. */
const toSlots = async (container: HTMLElement, entry: string) => {
  await click(await waitForButton(container, entry));
  await waitFor(() => h1Text(container) === scheduleCopy['manage.title'].en, 'manage screen');
  await click(await waitForButton(container, lobbyCopy['otp.send'].en));
  const input = await waitFor(
    () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code input',
  );
  await typeInto(input, '654321');
  await click(await waitForButton(container, commonCopy['common.continue'].en));
  await waitFor(() => h1Text(container) === scheduleCopy['manage.slotsTitle'].en, 'slot list');
};

describe('self-reschedule', () => {
  it('reschedule_offer: manage code → portal token → slots (booleans only) → the new time', async () => {
    const edge = edgeFor('reschedule_offer');
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(
      () => h1Text(container) === scheduleCopy['schedule.missedTitle'].en,
      'offer screen',
    );
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await waitFor(() => h1Text(container) === scheduleCopy['manage.title'].en, 'manage screen');
    expect(document.activeElement).toBe(container.querySelector('h1'));
    expect(container.textContent).toContain(
      say(scheduleCopy['manage.current'], 'en', { when: istTime(SLOTS.slots[0]!.startsAt) }),
    );

    await click(await waitForButton(container, lobbyCopy['otp.send'].en));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    await typeInto(input, '654321');
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(() => radioFor(container, SLOT_B), 'slot radios');
    expect(h1Text(container)).toBe(scheduleCopy['manage.slotsTitle'].en);
    expect(document.activeElement).toBe(container.querySelector('h1'));

    // Purpose manage at request; the code at verify; the portal token only on the portal routes.
    const request = edge.calls.find((c) => c.path === '/v1/otp/request');
    expect(request?.body).toEqual({ token: LINK_TOKEN, purpose: 'manage' });
    expect(edge.calls.find((c) => c.path === '/v1/otp/verify')?.body).toEqual({
      token: LINK_TOKEN,
      code: '654321',
    });
    const slotsCall = edge.calls.find((c) => c.path === '/v1/portal/slots');
    expect(slotsCall?.method).toBe('GET');
    expect(slotsCall?.headers['authorization']).toBe(`Bearer ${PORTAL_TOKEN}`);

    // The current slot and a full one cannot be chosen; the list says so in words, never with a count (rule 5).
    expect(radioFor(container, SLOT_A)?.disabled).toBe(true);
    expect(radioFor(container, SLOT_B)?.disabled).toBe(false);
    expect(radioFor(container, SLOT_C)?.disabled).toBe(true);
    const text = container.textContent ?? '';
    expect(text).toContain(scheduleCopy['manage.currentSlot'].en);
    expect(text).toContain(scheduleCopy['manage.notAvailable'].en);
    expect(text).toContain(istTime(SLOT_B_STARTS));
    expect(text).not.toMatch(COUNT_OR_OUTCOME);
    expect(container.querySelector('fieldset legend')?.textContent).toBe(
      scheduleCopy['manage.slotsLegend'].en,
    );
    const label = container.querySelector(`label[for="${radioFor(container, SLOT_B)?.id}"]`);
    expect(label?.textContent).toBe(istTime(SLOT_B_STARTS));

    // Confirm without a choice: a message, no request.
    await click(await waitForButton(container, scheduleCopy['manage.confirm'].en));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      scheduleCopy['manage.mustChoose'].en,
    );
    expect(describedBy(container, container.querySelector('fieldset'))).toContain(
      scheduleCopy['manage.mustChoose'].en,
    );
    expect(edge.calls.filter((c) => c.path === '/v1/portal/reschedule')).toHaveLength(0);

    await click(radioFor(container, SLOT_B) as HTMLElement);
    await click(await waitForButton(container, scheduleCopy['manage.confirm'].en));
    await waitFor(() => h1Text(container) === scheduleCopy['manage.doneTitle'].en, 'done screen');
    expect(document.activeElement).toBe(container.querySelector('h1'));
    expect(container.textContent).toContain(
      say(scheduleCopy['manage.done'], 'en', { when: istTime(SLOT_B_STARTS) }),
    );
    expect(container.textContent).toContain(scheduleCopy['manage.newLink'].en);
    expect(container.querySelectorAll('main button')).toHaveLength(0);

    const post = edge.calls.find((c) => c.path === '/v1/portal/reschedule');
    expect(post?.method).toBe('POST');
    expect(post?.headers['authorization']).toBe(`Bearer ${PORTAL_TOKEN}`);
    expect(post?.body).toEqual({ toSlotId: SLOT_B });

    // The portal token stays in memory: never in storage, never on a non-portal route, never in the URL.
    const stored = JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage });
    expect(stored).not.toContain(PORTAL_TOKEN);
    expect(location.href).not.toContain(PORTAL_TOKEN);
    for (const call of edge.calls.filter((c) => !c.path.startsWith('/v1/portal/')))
      expect(JSON.stringify(call)).not.toContain(PORTAL_TOKEN);
  });

  it('the manage entry works from the wait screen and from the lobby OTP step, and Back resolves again', async () => {
    const edge = edgeFor('wait_lobby');
    app = await mount(<App boot={boot} />);
    let { container } = app;
    await waitFor(() => h1Text(container) === scheduleCopy['schedule.waitTitle'].en, 'wait screen');
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await waitFor(() => h1Text(container) === scheduleCopy['manage.title'].en, 'manage screen');
    await click(await waitForButton(container, commonCopy['common.back'].en));
    await waitFor(
      () => h1Text(container) === scheduleCopy['schedule.waitTitle'].en,
      'wait screen again',
    );
    expect(edge.paths()).toEqual(['POST /v1/invite/resolve', 'POST /v1/invite/resolve']);
    await app.unmount();

    edgeFor('lobby_open');
    app = await mount(<App boot={boot} />);
    container = app.container;
    await waitFor(() => h1Text(container) === lobbyCopy['otp.title'].en, 'otp step');
    await toSlots(container, scheduleCopy['manage.entry'].en);
    expect(radioFor(container, SLOT_B)?.disabled).toBe(false);
  });

  // SEC-B6-1: the edge keeps one code per invitation and one shared budget (R5-19), so a change code replaces a code
  // already sent to start the test. The manage screen says so before the candidate asks for one.
  it('the manage screen warns that a change code replaces a code sent to start the test', async () => {
    edgeFor('lobby_open');
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, lobbyCopy['otp.send'].en));
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await waitFor(() => h1Text(container) === scheduleCopy['manage.title'].en, 'manage screen');
    const intro = [...container.querySelectorAll('p')].find((p) =>
      p.textContent?.includes('change the time of this test once'),
    );
    expect(intro?.textContent).toMatch(/code to start the test/);
    expect(intro?.textContent).toMatch(/stop(?:s)? working/);
    // Shown before any change code is asked for.
    expect(buttonByText(container, lobbyCopy['otp.send'].en)).toBeDefined();
  });

  it('409 reschedule_used: its own copy, no slot list (E10)', async () => {
    edgeFor('window_missed', {
      'POST /v1/portal/reschedule': () => json(409, { error: 'reschedule_used' }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await toSlots(container, scheduleCopy['manage.entry'].en);
    await click(radioFor(container, SLOT_B) as HTMLElement);
    await click(await waitForButton(container, scheduleCopy['manage.confirm'].en));
    await waitFor(
      () =>
        container
          .querySelector('[role="alert"]')
          ?.textContent?.includes(scheduleCopy['manage.used'].en),
      'used message',
    );
    expect(radioFor(container, SLOT_B)).toBeNull();
    expect(buttonByText(container, scheduleCopy['manage.confirm'].en)).toBeUndefined();
    expect(buttonByText(container, commonCopy['common.back'].en)).toBeDefined();
    expect(document.activeElement).toBe(container.querySelector('h1'));
  });

  it('409 too_late_to_reschedule (also refused at the code): its own copy (E11)', async () => {
    edgeFor('lobby_open', {
      'POST /v1/otp/verify': () => json(409, { error: 'too_late_to_reschedule' }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await click(await waitForButton(container, lobbyCopy['otp.send'].en));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    await typeInto(input, '654321');
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(
      () =>
        container
          .querySelector('[role="alert"]')
          ?.textContent?.includes(scheduleCopy['manage.tooLate'].en),
      'too-late message',
    );
    expect(container.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('h1'));
  });

  it('409 slot_full: its own copy, the list is loaded again and the choice cleared', async () => {
    let full = false;
    const edge = edgeFor('reschedule_offer', {
      'POST /v1/portal/reschedule': () => {
        full = true;
        return json(409, { error: 'slot_full' });
      },
      'GET /v1/portal/slots': () =>
        json(200, {
          slots: SLOTS.slots.map((s) =>
            full && s.slotId === SLOT_B ? { ...s, available: false } : s,
          ),
        }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await toSlots(container, scheduleCopy['manage.entry'].en);
    await click(radioFor(container, SLOT_B) as HTMLElement);
    await click(await waitForButton(container, scheduleCopy['manage.confirm'].en));
    await waitFor(
      () =>
        container
          .querySelector('[role="alert"]')
          ?.textContent?.includes(scheduleCopy['manage.slotFull'].en),
      'slot full message',
    );
    // B was the only other open time: the list is loaded again and says no other time can be chosen.
    await waitFor(
      () => container.textContent?.includes(scheduleCopy['manage.noSlots'].en),
      'no other time',
    );
    expect(edge.calls.filter((c) => c.path === '/v1/portal/slots')).toHaveLength(2);
    expect(radioFor(container, SLOT_B)).toBeNull();
    expect(buttonByText(container, scheduleCopy['manage.confirm'].en)).toBeUndefined();
    expect(buttonByText(container, commonCopy['common.back'].en)).toBeDefined();
  });

  it('409 slot_full with another open time: the list comes back with the choice cleared', async () => {
    let full = false;
    const four = {
      slots: [...SLOTS.slots, { slotId: SLOT_D, startsAt: SLOT_D_STARTS, available: true }],
    };
    edgeFor('reschedule_offer', {
      'POST /v1/portal/reschedule': () => {
        full = true;
        return json(409, { error: 'slot_full' });
      },
      'GET /v1/portal/slots': () =>
        json(200, {
          slots: four.slots.map((s) =>
            full && s.slotId === SLOT_B ? { ...s, available: false } : s,
          ),
        }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await toSlots(container, scheduleCopy['manage.entry'].en);
    await click(radioFor(container, SLOT_B) as HTMLElement);
    expect(radioFor(container, SLOT_B)?.checked).toBe(true);
    await click(await waitForButton(container, scheduleCopy['manage.confirm'].en));
    await waitFor(() => radioFor(container, SLOT_B)?.disabled === true, 'B no longer choosable');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      scheduleCopy['manage.slotFull'].en,
    );
    expect(radioFor(container, SLOT_B)?.checked).toBe(false);
    expect(radioFor(container, SLOT_D)?.disabled).toBe(false);
    // The button went with the list that was loaded again; the focus did not go with it (D6-SPEC-6).
    expect(document.activeElement).toBe(container.querySelector('h1'));
    expect(container.querySelectorAll('input[type="radio"]:checked')).toHaveLength(0);
  });

  it('an ended portal token goes back to the code with its own copy', async () => {
    edgeFor('reschedule_offer', {
      'GET /v1/portal/slots': () => json(401, { error: 'token_expired' }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await click(await waitForButton(container, lobbyCopy['otp.send'].en));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    await typeInto(input, '654321');
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(
      () =>
        container
          .querySelector('[role="alert"]')
          ?.textContent?.includes(scheduleCopy['manage.portalExpired'].en),
      'portal expired message',
    );
    expect(h1Text(container)).toBe(scheduleCopy['manage.title'].en);
    expect(buttonByText(container, lobbyCopy['otp.send'].en)).toBeDefined();
  });

  // B6-1: a slot list that fails to load (429 from the portal_slots bucket, R5-24; no answer; a 503) while the portal
  // token still works offers "Try again" with the same token, never a second code (R5-19 shares the code budget).
  for (const [name, fail] of [
    ['429 rate_limited', () => json(429, { error: 'rate_limited' })],
    [
      'a network failure',
      () => {
        throw new TypeError('offline');
      },
    ],
    ['503 unavailable', () => json(503, { error: 'unavailable' })],
  ] as [string, Route][]) {
    it(`a slot list that fails to load (${name}) can be loaded again with the same portal token`, async () => {
      let failing = true;
      const edge = edgeFor('reschedule_offer', {
        'GET /v1/portal/slots': (req) => (failing ? fail(req) : json(200, SLOTS)),
      });
      app = await mount(<App boot={boot} />);
      const { container } = app;
      await toSlots(container, scheduleCopy['manage.entry'].en);
      await waitFor(() => container.querySelector('[role="alert"]')?.textContent, 'load error');
      // Not stuck on "Loading": the status is cleared and a retry is offered, with Back.
      expect(container.textContent).not.toContain(scheduleCopy['manage.loadingSlots'].en);
      expect(buttonByText(container, scheduleCopy['manage.confirm'].en)).toBeUndefined();
      expect(buttonByText(container, commonCopy['common.back'].en)).toBeDefined();

      failing = false;
      await click(await waitForButton(container, commonCopy['common.retry'].en));
      await waitFor(() => radioFor(container, SLOT_B), 'slot radios after retry');
      expect(document.activeElement).toBe(container.querySelector('h1'));
      expect(radioFor(container, SLOT_B)?.disabled).toBe(false);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(buttonByText(container, commonCopy['common.retry'].en)).toBeUndefined();
      const slotCalls = edge.calls.filter((c) => c.path === '/v1/portal/slots');
      expect(slotCalls).toHaveLength(2);
      for (const call of slotCalls)
        expect(call.headers['authorization']).toBe(`Bearer ${PORTAL_TOKEN}`);
      expect(edge.calls.filter((c) => c.path === '/v1/otp/request')).toHaveLength(1);
      expect(edge.calls.filter((c) => c.path === '/v1/otp/verify')).toHaveLength(1);
    });
  }

  it('a lobby answer to a manage code is refused; a wrong code and a dead link behave as in D1', async () => {
    let verify: Route = () =>
      json(200, { lobbyToken: LOBBY_TOKEN, expiresAt: '2026-11-30T10:30:00.000Z', next: 'age' });
    const edge = edgeFor('reschedule_offer', {
      'POST /v1/otp/verify': (req) => verify(req),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, scheduleCopy['manage.entry'].en));
    await click(await waitForButton(container, lobbyCopy['otp.send'].en));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    await typeInto(input, '654321');
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(
      () =>
        container
          .querySelector('[role="alert"]')
          ?.textContent?.includes(commonCopy['common.problem.generic'].en),
      'generic message',
    );
    expect(edge.calls.filter((c) => c.path.startsWith('/v1/portal/'))).toHaveLength(0);
    expect(h1Text(container)).toBe(scheduleCopy['manage.title'].en);

    verify = () => json(401, { error: 'otp_wrong' });
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(
      () =>
        container.querySelector('[role="alert"]')?.textContent?.includes(lobbyCopy['otp.wrong'].en),
      'wrong code message',
    );

    verify = () => json(410, { error: 'link_revoked' });
    await click(await waitForButton(container, commonCopy['common.continue'].en));
    await waitFor(() => h1Text(container) === lobbyCopy['unavailable.title'].en, 'revoked screen');
    expect(container.textContent).toContain(lobbyCopy['unavailable.revoked'].en);
    await settle(10);
  });
});
