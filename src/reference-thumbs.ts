import type { WindowKind } from './places';
import type { SceneChoice } from './region-places';
import {
  canUseNativeThumbs,
  fetchLinkPreview,
  pickAlbumThumbnail,
  pickLocalImageFile,
  readThumbCache,
  saveManualThumb,
  shrinkDataUrl,
  thumbDataUrl,
} from './plugins/reference-thumb';

const DB_NAME = 'geuttae-ref-thumbs-v1';
const STORE = 'thumbs';

export type MoodTone = {
  scene: SceneChoice | null;
  window: WindowKind;
};

export type ResolvedThumb = {
  cacheKey: string;
  dataUrl: string | null;
  title: string | null;
  source: 'cache' | 'link' | 'manual' | 'none';
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB를 열지 못했습니다.'));
  });
}

export async function loadThumbRecord(cacheKey: string): Promise<{ dataUrl: string; title?: string } | null> {
  if (canUseNativeThumbs()) {
    const native = await readThumbCache(cacheKey);
    const url = native ? thumbDataUrl(native) : null;
    if (url) return { dataUrl: url, title: native?.title };
  }
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(cacheKey);
      req.onsuccess = () => {
        const value = req.result as { dataUrl?: string; title?: string } | undefined;
        resolve(value?.dataUrl ? { dataUrl: value.dataUrl, title: value.title } : null);
      };
      req.onerror = () => reject(req.error ?? new Error('썸네일을 읽지 못했습니다.'));
    });
  } catch {
    return null;
  }
}

export async function saveThumbRecord(
  cacheKey: string,
  dataUrl: string,
  title?: string,
): Promise<void> {
  const base64 = dataUrl.includes('base64,') ? dataUrl.slice(dataUrl.indexOf('base64,') + 7) : dataUrl;
  if (canUseNativeThumbs()) {
    await saveManualThumb(cacheKey, base64, 'image/jpeg', title);
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ dataUrl, title }, cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('썸네일을 저장하지 못했습니다.'));
    });
  } catch {
    // 웹 저장 실패는 화면 폴백으로 넘깁니다.
  }
}

/** 링크 메타·로컬 캐시를 합쳐 썸네일을 맞춥니다. */
export async function resolveReferenceThumb(
  url: string,
  cacheKey: string,
  preferFetch = true,
): Promise<ResolvedThumb> {
  const cached = await loadThumbRecord(cacheKey);
  if (cached?.dataUrl) {
    return { cacheKey, dataUrl: cached.dataUrl, title: cached.title ?? null, source: 'cache' };
  }
  if (!preferFetch || !canUseNativeThumbs()) {
    return { cacheKey, dataUrl: null, title: null, source: 'none' };
  }
  try {
    const preview = await fetchLinkPreview(url, cacheKey);
    const dataUrl = thumbDataUrl(preview);
    if (dataUrl) await saveThumbRecord(cacheKey, dataUrl, preview.title);
    return {
      cacheKey,
      dataUrl,
      title: preview.title ?? null,
      source: dataUrl ? 'link' : 'none',
    };
  } catch {
    return { cacheKey, dataUrl: null, title: null, source: 'none' };
  }
}

/** 앨범(네이티브 PHPicker) 또는 웹 파일 선택. */
export async function chooseManualThumbnail(cacheKey: string, title?: string): Promise<ResolvedThumb> {
  if (canUseNativeThumbs()) {
    const preview = await pickAlbumThumbnail(cacheKey, title);
    const dataUrl = thumbDataUrl(preview);
    if (dataUrl) await saveThumbRecord(cacheKey, dataUrl, preview.title ?? title);
    return {
      cacheKey,
      dataUrl,
      title: preview.title ?? title ?? null,
      source: dataUrl ? 'manual' : 'none',
    };
  }
  const file = await pickLocalImageFile();
  const shrunk = await shrinkDataUrl(file.dataUrl, 720);
  await saveThumbRecord(cacheKey, shrunk, title);
  return { cacheKey, dataUrl: shrunk, title: title ?? null, source: 'manual' };
}

export function moodClass(scene: SceneChoice | null | undefined, window: WindowKind): string {
  const sceneKey = scene ?? '들판';
  return `ref-mood scene-${sceneKey} win-${window}`;
}
