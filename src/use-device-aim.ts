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
 * 기기가 향한 방위(북 0°)와 기울기(수평 0°)입니다. 세로로 든 화면 기준입니다.
 * 아이폰은 나침반 값(webkitCompassHeading), 안드로이드는 절대 방향 이벤트(deviceorientationabsolute)를 씁니다.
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
        setHeading((360 - event.alpha) % 360);
      } else {
        return;
      }
      setPitch(event.beta - 90);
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
