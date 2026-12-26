import { Capacitor, registerPlugin } from '@capacitor/core';

export type NativeSaveResult = {
  saved: boolean;
  /** denied: 사용자가 권한을 거절함, error: 저장 실패 */
  reason?: 'denied' | 'error';
  detail?: string;
};

type WhenToolsPlugin = {
  saveEvent(options: {
    title: string;
    startMs: number;
    endMs: number;
    notes: string;
    location: string;
    lat: number;
    lng: number;
    alarmMinutes: number[];
  }): Promise<NativeSaveResult>;
  savePhoto(options: { imageBase64: string }): Promise<NativeSaveResult>;
  openIcs(options: { text: string; fileName: string }): Promise<{ opened: boolean }>;
};

const NativeWhen = registerPlugin<WhenToolsPlugin>('WhenTools');

/** 기기 달력·앨범 저장은 이 플러그인이 들어간 iOS 앱 빌드에서만 됩니다. 예전 빌드는 .ics·내려받기로 갑니다. */
export function canUseWhenTools(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('WhenTools');
}

export function nativeSaveEvent(options: Parameters<WhenToolsPlugin['saveEvent']>[0]): Promise<NativeSaveResult> {
  return NativeWhen.saveEvent(options);
}

export function nativeSavePhoto(imageBase64: string): Promise<NativeSaveResult> {
  return NativeWhen.savePhoto({ imageBase64 });
}

export function nativeOpenIcs(text: string, fileName: string): Promise<{ opened: boolean }> {
  return NativeWhen.openIcs({ text, fileName });
}
