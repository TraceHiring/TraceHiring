// The test screen on a fake clock against a small edge, for what M3b adds to it: spoken answers, the notes, the diary, help and
// the reminder. The edge acknowledges what it is sent (each batch parsed with its contract) and says what a test tells it
// to. The pause and recovery have their own, exact edge (fake-session.test-helpers.ts). Synthetic data only.
import {
  EventBatchReqV3,
  type ClientEventV3,
  type Receipt,
  type SessionView,
  type SessionViewV2,
  type SessionViewV3,
  type SuspendedSessionView,
  type VoiceView,
} from '@trace/shared/contracts/candidate';
import { act, StrictMode, useEffect, useState } from 'react';
import { vi } from 'vitest';
import type { AnyItem, ApiFailure, CandidateApi } from '../api';
import { buttonByText, click, mount, typeInto, type Mounted } from '../dom.test-helpers';
import {
  mcqItemV2,
  RECEIPT,
  ackFields,
  SESSION_TOKEN,
  voiceItem,
  writtenItemV2,
} from '../fixtures.test-helpers';
import type { Language } from '../i18n/define';
import { LanguageContext } from '../i18n/language';
import { dropConsent, proofFromConsent } from '../media/consent';
import { createSessionBuffers } from '../session-buffers';
import { fakeDevice, fakeRecover } from '../session-fakes.test-helpers';
import { fakeTakes } from '../voice/fake-voice.test-helpers';
import { Test, type TestEnd, type TestProps } from './Test';

export const refusal = (code: ApiFailure['code'], status: number): ApiFailure => ({
  ok: false,
  code,
  status,
});

interface Shown {
  props: TestProps;
  language: Language;
}
/** The app around the screen: it can give it other props. */
function Host({ first, onReady }: { first: Shown; onReady(show: (next: Shown) => void): void }) {
  const [shown, setShown] = useState(first);
  useEffect(() => onReady(setShown), [onReady]);
  return (
    <LanguageContext value={{ language: shown.language, choose: () => undefined }}>
      <Test {...shown.props} />
    </LanguageContext>
  );
}

type AView = SessionView | SessionViewV2 | SessionViewV3;

export const createScreen = () => {
  const screen = {
    app: undefined as Mounted | undefined,
    /** Every event that reached the edge, in order. */
    sent: [] as ClientEventV3[],
    /** The requests, in order. */
    calls: [] as string[],
    /** The line is there. */
    up: true,
    /** How long an answer to a batch travels. */
    slowMs: 0,
    /** An outage has retired this stream (M3a W2-6). */
    retired: null as string | null,
    /** What every batch is refused with, as after the end of the session for this page. */
    over: null as ApiFailure | null,
    /** What every ack says of the voice attempts; null: nothing. */
    voice: null as VoiceView[] | null,
    /** Kinds that the edge acknowledges and refuses. */
    refuses: [] as ClientEventV3['kind'][],
    /** The questions, where they are not the standard ones. */
    items: new Map<number, AnyItem>(),
    /** What `?retake=1` answers. A served retake ends the offer in every ack from then on. */
    retake: undefined as AnyItem | ApiFailure | undefined,
    /** The edge serves the next retake, and its answer is lost on the way. */
    losesRetake: false,
    /** The answer to a retake waits for this. */
    retakeWaits: null as Promise<void> | null,
    /** What was carried from an older stream, a part of `sent`. */
    carried: [] as ClientEventV3[],
    /** How far the edge's clock is ahead of this page's, as every ack says. */
    aheadMs: 0,
    /** Answers for the pictures of the questions; null: there are none. */
    media: null as CandidateApi['media'] | null,
    /** What an attach answers. */
    next: undefined as AView | SuspendedSessionView | undefined,
    receipts: [] as Receipt[],
    lost: [] as number[],
    ends: [] as TestEnd[],
    takes: fakeTakes(),
    get c(): HTMLElement {
      if (screen.app === undefined) throw new Error('no screen');
      return screen.app.container;
    },
  };
  let shown: Shown | null = null;
  let show: (next: Shown) => void = () => undefined;
  const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  const line = <T,>(name: string, answer: () => T): T | ApiFailure => {
    screen.calls.push(name);
    return screen.up ? answer() : refusal('network', 0);
  };
  /** By stream, the highest number the edge has. */
  const high = new Map<string, number>();
  const unused = async () => refusal('unexpected', 0);
  const apiOf = (view: AView): CandidateApi => ({
    ...{ resolve: unused, otpRequest: unused, otpVerify: unused, age: unused, notice: unused },
    ...{ consent: unused, photo: unused, start: unused, bufferKey: unused },
    media: async (...of) => (screen.media === null ? unused() : screen.media(...of)),
    attach: async () =>
      line('attach', () =>
        screen.next === undefined
          ? refusal('unavailable', 503)
          : ({
              ok: true,
              value: { view: { ...screen.next, serverNow: new Date().toISOString() } },
            } as const),
      ),
    async item(_token, position, _afterSeq, retake) {
      if (retake === true) await screen.retakeWaits;
      return line(retake === true ? `retake ${position}` : `item ${position}`, () => {
        const answer = retake === true ? screen.retake : screen.items.get(position);
        if (answer !== undefined && 'ok' in answer) return answer;
        if (retake === true && answer !== undefined && 'attempt' in answer) {
          screen.voice &&= screen.voice.map((v) =>
            v.position === position && v.attempt < answer.attempt
              ? { ...v, state: v.state === 'open' ? 'incomplete' : v.state, retakeOffered: false }
              : v,
          );
          if (screen.losesRetake) {
            screen.losesRetake = false;
            return refusal('network', 0);
          }
        }
        const meta = view.items.find((i) => i.position === position);
        const standard =
          meta?.kind === 'mcq'
            ? mcqItemV2(position, meta.sectionId)
            : meta?.kind === 'written'
              ? writtenItemV2(position, meta.sectionId)
              : voiceItem(position, { servedAt: new Date().toISOString() });
        return { ok: true, value: answer ?? standard } as const;
      });
    },
    events: async (_token, batch) => {
      if (screen.slowMs > 0) await new Promise((resolve) => setTimeout(resolve, screen.slowMs));
      return line('events', () => {
        const { events, streamId, origin } = EventBatchReqV3.parse(batch);
        if (screen.over !== null) return screen.over;
        const from = origin?.streamId ?? streamId;
        const have = high.get(from) ?? 0;
        if (streamId === screen.retired)
          return { ...refusal('stream_closed', 409), ackSeq: have, streamId };
        // As the edge: what it has already is acknowledged and not taken again.
        const taken = events.filter((e) => e.seq > have);
        screen.sent.push(...taken);
        if (origin !== undefined) screen.carried.push(...taken);
        high.set(from, Math.max(have, events.at(-1)?.seq ?? 0));
        const refusedSeqs = events.filter((e) => screen.refuses.includes(e.kind)).map((e) => e.seq);
        return {
          ok: true,
          value: {
            ackSeq: events.at(-1)?.seq ?? 0,
            ...ackFields(from),
            serverNow: new Date(Date.now() + screen.aheadMs).toISOString(),
            deadlineAt: view.deadlineAt,
            state: 'in_progress',
            ...(refusedSeqs.length === 0 ? {} : { refusedSeqs }),
            ...(screen.voice === null ? {} : { voice: screen.voice }),
          },
        } as const;
      });
    },
    submit: async () => line('submit', () => ({ ok: true, value: RECEIPT }) as const),
  });

  return Object.assign(screen, {
    /** Shows a view; `over` changes the props the screen gets. */
    async open(view: AView, over: Partial<TestProps> = {}, inLanguage: Language = 'en') {
      const api = apiOf(view);
      const { takes } = screen.takes;
      const open = async () => ({
        ...{ sessionId: view.sessionId, takes },
        ...{ upload: () => ({ kind: 'none' }) as const, onUpload: () => () => undefined },
        ...{ wipe: async () => undefined, close: () => undefined },
      });
      const props: TestProps = {
        api,
        ...{ sessionToken: SESSION_TOKEN, view, offsetMs: 0, sentAtMono: performance.now() },
        buffers: createSessionBuffers(fakeDevice().openBuffer, api),
        recover: fakeRecover,
        consent: proofFromConsent({ ok: true }),
        voices: {
          ...{ open, openAtLast: open, known: () => undefined, startRefused: () => undefined },
          ...{ upload: () => ({ kind: 'none' }) as const, subscribe: () => () => undefined },
          ...{ wipe: async () => undefined, close: () => undefined },
        },
        helpOpen: false,
        onReceipt(receipt, refused) {
          screen.receipts.push(receipt);
          screen.lost.push(refused);
        },
        onSuspended: () => undefined,
        onEnd: (why) => void screen.ends.push(why),
        ...over,
      };
      shown = { props, language: inLanguage };
      screen.app = await mount(
        <StrictMode>
          <Host first={shown} onReady={(set) => void (show = set)} />
        </StrictMode>,
      );
      await tick();
    },
    /** The app gives other props, or the candidate chooses another language. */
    async change(next: Partial<TestProps>, language?: Language) {
      if (shown === null) throw new Error('no screen');
      const now = { props: { ...shown.props, ...next }, language: language ?? shown.language };
      shown = now;
      await act(async () => show(now));
      await tick();
    },
    /** Moves the clock and runs what is due. */
    tick,
    async close() {
      await screen.app?.unmount();
      screen.app = undefined;
      dropConsent();
    },
    button: (label: string) => buttonByText(screen.c, label),
    async press(label: string) {
      const button = buttonByText(screen.c, label);
      if (button === undefined || button.disabled) throw new Error(`no enabled button "${label}"`);
      await click(button);
      await tick();
    },
    async type(selector: string, value: string) {
      const field = screen.c.querySelector<HTMLTextAreaElement>(selector);
      if (field === null) throw new Error(`no field ${selector}`);
      await typeInto(field, value);
    },
    /** The events of these kinds that reached the edge, without number and time. */
    events: (...kinds: ClientEventV3['kind'][]) =>
      screen.sent
        .filter((e) => kinds.includes(e.kind))
        .map(
          (e) =>
            Object.fromEntries(
              Object.entries(e).filter(([key]) => key !== 'seq' && key !== 't'),
            ) as Omit<ClientEventV3, 'seq' | 't'>,
        ),
  });
};
export type Screen = ReturnType<typeof createScreen>;

let startsAt = Date.now();
/** Each test starts a day after the one before: clock.ts keeps the last time it read, which must never be ahead. */
export const fakeClock = () => {
  startsAt += 86_400_000;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
};
