import { useEffect, useState, type RefObject } from 'react';
import { askForArCamera, askForArOrientation, cameraErrorName, cameraStillHeld, currentArCameraAsk, holdArCamera } from './ar-camera';

export type CameraPhase = 'needed' | 'asking' | 'live' | 'denied';

/** 버튼을 누를 때 미리 연 뒷면 카메라를 영상에 붙입니다. 화면이 사라지면 다른 화면이 쓰지 않는 한 끕니다. */
export function useCameraStream(videoRef: RefObject<HTMLVideoElement | null>) {
  const [phase, setPhase] = useState<CameraPhase>(() => (currentArCameraAsk() ? 'asking' : 'needed'));
  const [error, setError] = useState('');
  const [askId, setAskId] = useState(() => currentArCameraAsk()?.id ?? 0);

  useEffect(() => {
    const ask = currentArCameraAsk();
    if (!ask) return;
    const release = holdArCamera(ask.id);
    let stopped = false;
    setPhase('asking');
    setError('');
    const stopIfUnused = (next: MediaStream) => {
      if (cameraStillHeld(ask.id)) return;
      next.getTracks().forEach((track) => track.stop());
    };
    ask.promise
      .then((next) => {
        const video = videoRef.current;
        if (stopped || !video) {
          stopIfUnused(next);
          return;
        }
        video.srcObject = next;
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
        void video.play().catch(() => undefined);
        setPhase('live');
      })
      .catch((reason: unknown) => {
        if (stopped) return;
        setError(cameraErrorName(reason));
        setPhase('denied');
      });
    return () => {
      stopped = true;
      release();
      const video = videoRef.current;
      const stream = video?.srcObject;
      if (video && stream instanceof MediaStream && !cameraStillHeld(ask.id)) {
        stream.getTracks().forEach((track) => track.stop());
        video.srcObject = null;
      }
    };
  }, [askId, videoRef]);

  function retry() {
    askForArOrientation();
    setAskId(askForArCamera().id);
  }

  return { phase, error, retry };
}

/**
 * 뒷면 카메라가 보는 쪽의 고도각(수평 0°, 위 +)입니다.
 * 기기 방향 값(beta·gamma)으로 카메라 축을 직접 구해서, 세로·가로 어느 쪽으로 들어도 같은 식이 맞습니다.
 */
export function cameraPitch(beta: number, gamma: number): number {
  const up = -Math.cos(toRad(beta)) * Math.cos(toRad(gamma));
  return toDeg(Math.asin(Math.min(1, Math.max(-1, up))));
}

/**
 * 절대 방향(alpha: 북 기준)일 때 뒷면 카메라가 보는 방위(북 0°, 시계 방향)입니다.
 * 카메라가 거의 하늘·땅을 똑바로 보면 방위가 정해지지 않아 null을 돌려줍니다.
 */
export function cameraHeading(alpha: number, beta: number, gamma: number): number | null {
  const a = toRad(alpha);
  const b = toRad(beta);
  const g = toRad(gamma);
  const east = -Math.sin(g) * Math.cos(a) - Math.sin(b) * Math.cos(g) * Math.sin(a);
  const north = -Math.sin(g) * Math.sin(a) + Math.sin(b) * Math.cos(g) * Math.cos(a);
  if (Math.hypot(east, north) < 0.05) return null;
  return (toDeg(Math.atan2(east, north)) + 360) % 360;
}

function toRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDeg(radians: number): number {
  return (radians * 180) / Math.PI;
}

/**
 * 기기가 향한 방위(북 0°)와 기울기(수평 0°)입니다. 세로·가로 화면 모두 뒷면 카메라 축 기준입니다.
 * 아이폰은 나침반 값(webkitCompassHeading), 안드로이드는 절대 방향 이벤트(deviceorientationabsolute)를 씁니다.
 * 아이폰 나침반 값은 기기가 준 그대로 써서, 가로로 들었을 때의 방위는 현장에서 한 번 맞춰 봐야 합니다.
 */
export function useDeviceAim() {
  const [heading, setHeading] = useState<number | null>(null);
  const [pitch, setPitch] = useState<number | null>(null);

  useEffect(() => {
    let absoluteSeen = false;
    const apply = (event: DeviceOrientationEvent, fromAbsolute: boolean) => {
      const compass = event as DeviceOrientationEvent & { webkitCompassHeading?: number };
      if (event.beta === null) return;
      if (typeof compass.webkitCompassHeading === 'number') {
        setHeading(compass.webkitCompassHeading);
      } else if (event.alpha !== null) {
        if (fromAbsolute || event.absolute) absoluteSeen = true;
        else if (absoluteSeen) return;
        const alpha = event.alpha;
        const next = cameraHeading(alpha, event.beta, event.gamma ?? 0);
        setHeading((current) => next ?? current ?? (360 - alpha) % 360);
      } else {
        return;
      }
      setPitch(cameraPitch(event.beta, event.gamma ?? 0));
    };
    const onRelative = (event: DeviceOrientationEvent) => apply(event, false);
    const onAbsolute = (event: Event) => apply(event as DeviceOrientationEvent, true);
    window.addEventListener('deviceorientation', onRelative);
    window.addEventListener('deviceorientationabsolute', onAbsolute);
    return () => {
      window.removeEventListener('deviceorientation', onRelative);
      window.removeEventListener('deviceorientationabsolute', onAbsolute);
    };
  }, []);

  return { heading, pitch, oriented: heading !== null };
}
