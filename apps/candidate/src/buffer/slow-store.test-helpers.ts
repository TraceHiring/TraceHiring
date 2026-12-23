// A browser whose IndexedDB answers late or not at all, for the buffer and recovery tests (W2-16.1).

/** `factory`, except that every open reaches it only when `gate` resolves. `opens` counts them. */
export const slowFactory = (factory: IDBFactory, gate: () => Promise<void>) => {
  const slow = {
    opens: 0,
    open(name: string, version?: number): IDBOpenDBRequest {
      slow.opens += 1;
      const mine: Partial<Record<string, unknown>> = {};
      const answer = (real: IDBOpenDBRequest, handler: 'onupgradeneeded' | 'onsuccess') => () => {
        mine['result'] = real.result;
        (mine[handler] as (() => void) | undefined)?.();
      };
      void gate().then(() => {
        const real = factory.open(name, version);
        real.onupgradeneeded = answer(real, 'onupgradeneeded');
        real.onsuccess = answer(real, 'onsuccess');
      });
      return mine as unknown as IDBOpenDBRequest;
    },
  };
  return slow;
};

export const afterMs = (ms: number) => () =>
  new Promise<void>((resolve) => void setTimeout(resolve, ms));
export const never = () => new Promise<void>(() => undefined);
