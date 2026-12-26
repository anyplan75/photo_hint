import { findWhen, type WhenQuery } from './when-search';

/** 1~2년치 천문 탐색을 화면 밖에서 돌려 앱이 멈추지 않게 합니다. */
self.onmessage = (event: MessageEvent<WhenQuery>) => {
  const result = findWhen(event.data, (fraction) => self.postMessage({ type: 'progress', fraction }));
  self.postMessage({ type: 'done', result });
};
