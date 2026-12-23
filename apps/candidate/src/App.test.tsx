// The candidate shell renders on the server too (no browser API in render): the product name, the build version, a
// main landmark, exactly one h1 per step, and no inline style (CSP style-src 'self', spec m0-foundations §10.3).
// It fails closed: without a usable edge origin, or without a link, it shows "unavailable" and calls nothing.
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Boot } from './boot';
import { PRODUCT_NAME } from './Shell';
import { APP_VERSION } from './version';
import { lobbyCopy } from './lobby/copy';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const boot = (over: Partial<Boot> = {}): Boot => ({
  linkToken: null,
  badLink: false,
  stored: null,
  origin: ORIGIN,
  ...over,
});
const h1s = (html: string) => [...html.matchAll(/<h1[^>]*>([^<]*)<\/h1>/g)].map((m) => m[1]);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('candidate App shell', () => {
  it('renders the product name and the version', () => {
    const html = renderToString(<App />);
    expect(PRODUCT_NAME).toBe('Trace');
    expect(html).toContain('>Trace</p>');
    expect(APP_VERSION).toMatch(/^[0-9a-f]{7,40}$|^dev$/);
    expect(html).toContain(`Version ${APP_VERSION}`);
  });

  it('has header, main and footer landmarks, one h1 and no inline style', () => {
    const html = renderToString(<App />);
    expect(html).toMatch(/<header[ >]/);
    expect(html).toMatch(/<main[ >]/);
    expect(html).toMatch(/<footer[ >]/);
    expect(h1s(html)).toHaveLength(1);
    expect(html).not.toMatch(/\sstyle=/);
  });

  it('fails closed without an edge origin, and makes no request', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const html = renderToString(<App boot={boot({ origin: null, linkToken: 'x'.repeat(43) })} />);
    expect(h1s(html)).toEqual([lobbyCopy['unavailable.title'].en]);
    expect(html).toContain(lobbyCopy['unavailable.config'].en);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks for the invitation link when there is none, and says a bad fragment is invalid', () => {
    expect(renderToString(<App boot={boot()} />)).toContain(lobbyCopy['unavailable.no_link'].en);
    expect(renderToString(<App boot={boot({ badLink: true })} />)).toContain(
      lobbyCopy['unavailable.invalid'].en,
    );
  });

  it('starts at "resolving" with a link or a stored session', () => {
    const html = renderToString(<App boot={boot({ linkToken: 'A'.repeat(43) })} />);
    expect(h1s(html)).toEqual([lobbyCopy['resolving.title'].en]);
  });
});
