import { Capacitor } from '@capacitor/core';

export type DeviceKind = 'mobile' | 'desktop';

/**
 * 「언제야」 카메라(경로 A)를 보일 기기인지 고릅니다.
 * - 아이폰·안드로이드 브라우저: 모바일
 * - 아이패드: 사파리는 맥처럼 「Macintosh」로 보고하므로 터치 수로 구분
 * - 맥에서 도는 아이패드 앱: iOS 앱이 `__geuttaeHost`로 알려 줌(새 앱 빌드부터)
 * - 맥 셸(WKWebView)·데스크톱 브라우저: 데스크톱
 */
export function deviceKind(): DeviceKind {
  if (typeof navigator === 'undefined') return 'desktop';
  const host = (window as Window & { __geuttaeHost?: string }).__geuttaeHost;
  if (host === 'ios-on-mac') return 'desktop';
  const ua = navigator.userAgent;
  if (/iPhone|iPod|iPad|Android/i.test(ua)) return 'mobile';
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'mobile';
  if (Capacitor.getPlatform() === 'ios') return navigator.maxTouchPoints > 0 ? 'mobile' : 'desktop';
  return 'desktop';
}

/** 모바일이고 브라우저가 카메라를 열 수 있을 때만 경로 A 버튼을 보입니다. */
export function canAimCamera(): boolean {
  return deviceKind() === 'mobile' && typeof navigator.mediaDevices?.getUserMedia === 'function';
}
