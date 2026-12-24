// A Postgres server of a few lines behind the injected `connect` of openApiDb and openCandidateDb: enough of the wire protocol
// (version 3.0) for postgres.js to run real transactions against it, without a network. It records every statement with
// the values that came beside it, and answers what the test says. Synthetic data only.
import type { ConnectFn } from '@trace/workers-http/pg-socket';

export interface Statement {
  text: string;
  params: (string | null)[];
}
/** What one statement answers: rows (text values), how many it wrote, or an error with its SQLSTATE. */
export type Answer =
  { rows: Record<string, string | null>[] } | { wrote: number } | { code: string; message: string };

const utf8 = new TextEncoder();
const text = new TextDecoder();
const int = (value: number, bytes: number): number[] =>
  Array.from({ length: bytes }, (_, i) => (value >> (8 * (bytes - 1 - i))) & 0xff);
const cstr = (value: string): number[] => [...utf8.encode(value), 0];
const message = (type: string, body: readonly number[]): number[] => [
  type.charCodeAt(0),
  ...int(body.length + 4, 4),
  ...body,
];

export const pgBackend = (answer: (statement: Statement) => Answer | undefined) => {
  const statements: Statement[] = [];
  let closed = 0;
  const connect: ConnectFn = () => {
    let send: ReadableStreamDefaultController<Uint8Array> | undefined;
    let end: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    const reply = (...parts: number[][]) => send?.enqueue(new Uint8Array(parts.flat()));
    let state = 'I';
    let failed = false;
    let parsed = '';
    let params: Statement['params'] = [];

    const run = (statement: Statement): Answer => {
      statements.push(statement);
      const word = statement.text.trim().toLowerCase();
      if (word.startsWith('begin')) state = 'T';
      if (word === 'commit' || word === 'rollback') state = 'I';
      if (word.startsWith('rollback to')) state = 'T';
      return answer(statement) ?? { wrote: 0 };
    };
    const described = (rows: Record<string, string | null>[]): number[] => {
      const names = Object.keys(rows[0] ?? {});
      if (names.length === 0) return message('n', []);
      const fields = names.flatMap((name) => [
        ...cstr(name),
        ...[...int(0, 4), ...int(0, 2), ...int(25, 4), ...int(-1, 2), ...int(-1, 4), ...int(0, 2)],
      ]);
      return message('T', [...int(names.length, 2), ...fields]);
    };
    const results = (out: Answer): number[][] => {
      if ('code' in out) {
        failed = true;
        if (state === 'T') state = 'E';
        const fields = ['SERROR', `C${out.code}`, `M${out.message}`].flatMap(cstr);
        return [message('E', [...fields, 0])];
      }
      if ('wrote' in out) return [message('C', cstr(`INSERT 0 ${String(out.wrote)}`))];
      const rows = out.rows.map((row) => {
        const values = Object.values(row).flatMap((v) =>
          v === null ? int(-1, 4) : [...int(utf8.encode(v).length, 4), ...utf8.encode(v)],
        );
        return message('D', [...int(Object.keys(row).length, 2), ...values]);
      });
      return [...rows, message('C', cstr(`SELECT ${String(rows.length)}`))];
    };
    const ready = () => message('Z', [state.charCodeAt(0)]);

    const on = (type: string, body: Uint8Array): void => {
      const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
      const string = (at: number): [string, number] => {
        const to = body.indexOf(0, at);
        return [text.decode(body.subarray(at, to)), to + 1];
      };
      if (type === 'Q') {
        const out = run({ text: string(0)[0], params: [] });
        const parts = results(out);
        failed = false;
        reply(...('rows' in out ? [described(out.rows)] : []), ...parts, ready());
      } else if (type === 'S') {
        failed = false;
        reply(ready());
      } else if (failed) return;
      else if (type === 'P') {
        const [, at] = string(0);
        [parsed] = string(at);
        reply(message('1', []));
      } else if (type === 'D') {
        const n = Math.max(0, ...[...parsed.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
        const types = Array.from({ length: n }, () => int(25, 4)).flat();
        const out = answer({ text: parsed, params: [] });
        const rows = out !== undefined && 'rows' in out ? out.rows : [];
        reply(message('t', [...int(n, 2), ...types]), described(rows));
      } else if (type === 'B') {
        let [, at] = string(string(0)[1]);
        at += 2 + 2 * view.getInt16(at);
        const count = view.getInt16(at);
        at += 2;
        params = [];
        for (let i = 0; i < count; i += 1) {
          const length = view.getInt32(at);
          at += 4;
          params.push(length < 0 ? null : text.decode(body.subarray(at, at + length)));
          at += Math.max(0, length);
        }
        reply(message('2', []));
      } else if (type === 'E') reply(...results(run({ text: parsed, params })));
    };

    let pending = new Uint8Array();
    let started = false;
    return {
      opened: Promise.resolve(),
      closed: done,
      readable: new ReadableStream<Uint8Array>({
        start: (controller) => {
          send = controller;
        },
      }),
      writable: new WritableStream<Uint8Array>({
        write: (chunk) => {
          pending = new Uint8Array([...pending, ...chunk]);
          for (;;) {
            const head = started ? 1 : 0;
            if (pending.length < head + 4) return;
            const size = new DataView(pending.buffer).getInt32(head);
            if (pending.length < head + size) return;
            const type = started ? String.fromCharCode(pending[0] ?? 0) : '';
            const body = pending.slice(head + 4, head + size);
            pending = pending.slice(head + size);
            if (started) on(type, body);
            else {
              started = true;
              reply(message('R', int(0, 4)), ready());
            }
          }
        },
      }),
      close: async () => {
        closed += 1;
        end();
      },
    };
  };
  return {
    connect,
    statements,
    /** The statements' texts, in order. */
    texts: () => statements.map((s) => s.text.trim()),
    closed: () => closed,
  };
};
