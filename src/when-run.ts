import { findWhen, type WhenQuery, type WhenResult } from './when-search';

export interface WhenRun {
  promise: Promise<WhenResult>;
  cancel: () => void;
}

/** 탐색을 작업자(Web Worker)에서 돌립니다. 작업자를 못 만들면 화면 스레드에서 한 번 돌립니다. */
export function runWhenSearch(query: WhenQuery, onProgress?: (fraction: number) => void): WhenRun {
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('./when-worker.ts', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
  }
  if (!worker) {
    let cancelled = false;
    const promise = new Promise<WhenResult>((resolve, reject) => {
      window.setTimeout(() => {
        if (cancelled) {
          reject(new Error('cancelled'));
          return;
        }
        resolve(findWhen(query, onProgress));
      }, 30);
    });
    return { promise, cancel: () => (cancelled = true) };
  }
  const active = worker;
  let settle: ((error: Error) => void) | null = null;
  const promise = new Promise<WhenResult>((resolve, reject) => {
    settle = reject;
    active.onmessage = (event: MessageEvent<{ type: 'progress'; fraction: number } | { type: 'done'; result: WhenResult }>) => {
      if (event.data.type === 'progress') {
        onProgress?.(event.data.fraction);
        return;
      }
      active.terminate();
      resolve(event.data.result);
    };
    active.onerror = () => {
      active.terminate();
      try {
        resolve(findWhen(query, onProgress));
      } catch (error) {
        reject(error instanceof Error ? error : new Error('탐색 실패'));
      }
    };
    active.postMessage(query);
  });
  return {
    promise,
    cancel: () => {
      active.terminate();
      settle?.(new Error('cancelled'));
    },
  };
}
