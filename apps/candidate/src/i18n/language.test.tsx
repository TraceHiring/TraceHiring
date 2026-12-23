// @vitest-environment happy-dom
// AT-M3b-24, B-5: the language switch. One choice for every screen, on <html>, kept for a reload in the tab's storage.
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { EMPTY_BOOT } from '../boot';
import { buttonByText, click, mount, type Mounted } from '../dom.test-helpers';
import { LANGUAGE_KEY, clearSession, loadLanguage } from '../session-store';
import { ErrorSummary } from '../ui';
import { defineCopy } from './define';
import { useCopy, useDurations, useLanguage } from './language';
import { LanguageProvider } from './LanguageProvider';

const area = defineCopy({
  'x.plain': { en: 'Plain', hi: 'सादा', review: 'pending' },
  'x.named': { en: 'Hello {name}', hi: '{name} नमस्ते', review: 'pending' },
});
function Probe() {
  const t = useCopy(area);
  const { minutes, seconds } = useDurations();
  const { language } = useLanguage();
  return (
    <p>
      {[
        language,
        t('x.plain'),
        t('x.named', { name: 'A' }),
        minutes(1),
        minutes(2),
        seconds(1),
      ].join('|')}
    </p>
  );
}

let app: Mounted | undefined;
const text = () => app?.container.querySelector('p')?.textContent;
const button = (label: string) => buttonByText(app?.container as HTMLElement, label) as HTMLElement;

beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  document.documentElement.lang = 'en';
  vi.restoreAllMocks();
});

describe('the language of the page', () => {
  it('is English until somebody chooses, and an unknown stored value is English', async () => {
    expect(loadLanguage()).toBe('en');
    sessionStorage.setItem(LANGUAGE_KEY, 'constructor');
    app = await mount(<LanguageProvider>{<Probe />}</LanguageProvider>);
    expect(text()).toBe('en|Plain|Hello A|1 minute|2 minutes|1 second');
    expect(document.documentElement.lang).toBe('en');
  });

  it('a component outside the provider reads English and does not fall over', async () => {
    app = await mount(<Probe />);
    expect(text()).toMatch(/^en\|Plain/);
  });

  it('is chosen in the header: every text, <html lang>, and the pressed state change at once', async () => {
    app = await mount(
      <StrictMode>
        <App boot={EMPTY_BOOT} />
      </StrictMode>,
    );
    const group = app.container.querySelector('header [role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Language');
    const pressed = () =>
      [...(group?.querySelectorAll('button') ?? [])].map((b) => [
        b.lang,
        b.textContent,
        b.getAttribute('aria-pressed'),
      ]);
    expect(pressed()).toEqual([
      ['en', 'English', 'true'],
      ['hi', 'हिन्दी', 'false'],
    ]);
    await click(button('हिन्दी'));
    expect(pressed().map((p) => p[2])).toEqual(['false', 'true']);
    expect(group?.getAttribute('aria-label')).toBe('भाषा');
    expect(document.documentElement.lang).toBe('hi');
    expect(app.container.querySelector('footer')?.textContent).toContain('संस्करण');
    await click(button('English'));
    expect(document.documentElement.lang).toBe('en');
  });

  it('survives a reload, and a session that ends', async () => {
    app = await mount(<App boot={EMPTY_BOOT} />);
    await click(button('हिन्दी'));
    expect(sessionStorage.getItem('lang')).toBe('hi');
    clearSession();
    await app.unmount();
    document.documentElement.lang = 'en';
    app = await mount(<App boot={EMPTY_BOOT} />);
    expect(document.documentElement.lang).toBe('hi');
    expect(app.container.querySelector('footer')?.textContent).toContain('संस्करण');
  });

  it('still switches where the browser refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('refused');
    });
    app = await mount(<App boot={EMPTY_BOOT} />);
    await click(button('हिन्दी'));
    expect(document.documentElement.lang).toBe('hi');
  });

  it('is the language of the shared building blocks too', async () => {
    sessionStorage.setItem(LANGUAGE_KEY, 'hi');
    app = await mount(
      <LanguageProvider>
        <ErrorSummary message="x" />
      </LanguageProvider>,
    );
    expect(app.container.querySelector('[role="alert"]')?.textContent).toBe('एक समस्या हैx');
    await act(async () => undefined);
  });
});

describe('the compiler checks the names in a text', () => {
  it('a missing, an extra or a needless value does not compile', () => {
    // Never rendered: only the types are of interest.
    function Never() {
      const t = useCopy(area);
      t('x.plain');
      t('x.named', { name: 1 });
      // @ts-expect-error a value is missing
      t('x.named');
      // @ts-expect-error another name
      t('x.named', { nam: 1 });
      // @ts-expect-error nothing to fill
      t('x.plain', { name: 1 });
      // @ts-expect-error no such key
      t('x.other');
      return null;
    }
    expect(Never).toBeTypeOf('function');
  });
});
