import { Capacitor, registerPlugin } from '@capacitor/core';

export type ThumbPreview = {
  cacheKey: string;
  ok: boolean;
  title?: string;
  hasImage?: boolean;
  imageBase64?: string;
  mimeType?: string;
  detail?: string;
};

type ReferenceThumbPlugin = {
  fetchPreview(options: { url: string; cacheKey?: string }): Promise<ThumbPreview>;
  readCache(options: { cacheKey: string }): Promise<ThumbPreview>;
  pickThumbnail(options?: { cacheKey?: string; title?: string }): Promise<ThumbPreview>;
  saveManual(options: {
    cacheKey: string;
    imageBase64: string;
    mimeType?: string;
    title?: string;
  }): Promise<ThumbPreview>;
};

const NativeThumb = registerPlugin<ReferenceThumbPlugin>('ReferenceThumb');

/** iOS Capacitor 셸에서만 LinkPresentation·앨범 픽커를 씁니다. */
export function canUseNativeThumbs(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

export function thumbDataUrl(preview: ThumbPreview): string | null {
  if (!preview.hasImage || !preview.imageBase64) return null;
  const mime = preview.mimeType ?? 'image/jpeg';
  return `data:${mime};base64,${preview.imageBase64}`;
}

export async function fetchLinkPreview(url: string, cacheKey: string): Promise<ThumbPreview> {
  if (!canUseNativeThumbs()) {
    return { cacheKey, ok: false, detail: '웹에서는 링크 미리보기를 쓰지 않습니다.' };
  }
  return NativeThumb.fetchPreview({ url, cacheKey });
}

export async function readThumbCache(cacheKey: string): Promise<ThumbPreview | null> {
  if (!canUseNativeThumbs()) return null;
  const preview = await NativeThumb.readCache({ cacheKey });
  return preview.ok ? preview : null;
}

export async function pickAlbumThumbnail(cacheKey: string, title?: string): Promise<ThumbPreview> {
  if (!canUseNativeThumbs()) {
    throw new Error('앨범 선택은 아이폰·아이패드 앱에서만 됩니다.');
  }
  return NativeThumb.pickThumbnail({ cacheKey, title });
}

export async function saveManualThumb(
  cacheKey: string,
  imageBase64: string,
  mimeType = 'image/jpeg',
  title?: string,
): Promise<ThumbPreview> {
  if (!canUseNativeThumbs()) {
    return { cacheKey, ok: true, hasImage: true, imageBase64, mimeType, title };
  }
  return NativeThumb.saveManual({ cacheKey, imageBase64, mimeType, title });
}

/** 웹·맥: 파일 선택으로 썸네일 data URL을 고릅니다. */
export function pickLocalImageFile(): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        reject(new Error('파일을 고르지 않았습니다.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result ?? '');
        void shrinkDataUrl(dataUrl, 720).then((shrunk) => {
          resolve({ dataUrl: shrunk, mimeType: file.type || 'image/jpeg' });
        });
      };
      reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

export async function shrinkDataUrl(dataUrl: string, maxSide: number): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const longest = Math.max(image.width, image.height);
      const scale = longest > maxSide ? maxSide / longest : 1;
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}
