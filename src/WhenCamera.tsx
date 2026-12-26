import { useEffect, useRef, useState, type ReactNode } from 'react';
import { askForArOrientation } from './ar-camera';
import { fieldOfView } from './sightline';
import { useCameraStream, useDeviceAim } from './use-device-aim';

/** 아이폰 메인(1×) 카메라의 35mm 환산 초점거리입니다. 기기마다 24~26mm라 화각은 「추정」으로 적습니다. */
const MAIN_CAMERA_MM = 26;
const ZOOM_CHOICES = [0.5, 1, 2, 3, 5] as const;

export interface WhenCameraShot {
  photo: string;
  azimuth: number;
  /** 0~90°로 자른 고도각입니다. */
  altitude: number;
  rawPitch: number;
  zoom: number;
  focalMm: number;
  hFovDeg: number;
  vFovDeg: number;
  aimSource: 'compass' | 'manual';
}

/** 경로 A: 화면 정중앙 조준점에 해·달 자리를 맞추고 촬영합니다. */
export function WhenCamera({
  picker,
  ready,
  busy,
  onShoot,
  onClose,
}: {
  picker: ReactNode;
  ready: boolean;
  busy: boolean;
  onShoot: (shot: WhenCameraShot) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const { phase, retry } = useCameraStream(videoRef);
  const aim = useDeviceAim();
  const [manual, setManual] = useState({ heading: 0, pitch: 10 });
  const [zoom, setZoom] = useState(1);
  const [landscape, setLandscape] = useState(() => window.matchMedia('(orientation: landscape)').matches);
  const drag = useRef<{ x: number; y: number; heading: number; pitch: number } | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(orientation: landscape)');
    const apply = () => setLandscape(media.matches);
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    if (phase !== 'live') return;
    const track = currentTrack(videoRef.current);
    const settings = track?.getSettings() as (MediaTrackSettings & { zoom?: number }) | undefined;
    if (settings?.zoom && settings.zoom > 0) setZoom(settings.zoom);
  }, [phase]);

  const heading = normalize(aim.heading ?? manual.heading);
  const rawPitch = aim.pitch ?? manual.pitch;
  const altitude = Math.min(90, Math.max(0, rawPitch));
  const focalMm = MAIN_CAMERA_MM * zoom;
  const hFovDeg = fieldOfView(focalMm, 24);
  const vFovDeg = fieldOfView(focalMm, 36);

  function changeZoom(next: number) {
    setZoom(next);
    const track = currentTrack(videoRef.current);
    const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { zoom?: { min: number; max: number } }) | undefined;
    if (track && caps?.zoom && next >= caps.zoom.min && next <= caps.zoom.max) {
      void track.applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] }).catch(() => undefined);
    }
  }

  function shoot() {
    const photo = capturePhoto(videoRef.current, stageRef.current, phase === 'live');
    onShoot({
      photo,
      azimuth: heading,
      altitude,
      rawPitch,
      zoom,
      focalMm,
      hFovDeg,
      vFovDeg,
      aimSource: aim.oriented ? 'compass' : 'manual',
    });
  }

  const notes = [
    phase === 'denied' || phase === 'needed' ? '카메라를 받지 못했습니다. 어두운 화면에서도 방향은 잴 수 있습니다.' : '',
    aim.oriented ? '' : '기기 방향을 받지 못했습니다. 화면을 끌어 방위·고도를 맞추세요.',
    landscape ? '세로로 들고 찍으세요. 고도각은 세로 화면 기준입니다.' : '',
    rawPitch < 0 ? '수평선 아래를 보고 있어 고도각 0°로 계산합니다.' : '',
  ].filter(Boolean);

  return (
    <section className="when-camera" data-when-camera data-camera={phase} data-aim={aim.oriented ? 'compass' : 'manual'} aria-label="언제야 카메라">
      <div
        className="when-stage"
        ref={stageRef}
        onPointerDown={(event) => {
          if (aim.oriented) return;
          drag.current = { x: event.clientX, y: event.clientY, heading: manual.heading, pitch: manual.pitch };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          const box = stageRef.current;
          if (!start || !box) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          setManual({
            heading: normalize(start.heading - (dx / Math.max(1, box.clientWidth)) * hFovDeg),
            pitch: Math.min(90, Math.max(-10, start.pitch + (dy / Math.max(1, box.clientHeight)) * vFovDeg)),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <video ref={videoRef} muted playsInline autoPlay />
        <div className="when-reticle" aria-hidden="true">
          <span />
        </div>
        <div className="when-readout" data-when-readout>
          <span>방위 {heading.toFixed(1)}°</span>
          <span>고도 {altitude.toFixed(1)}°</span>
          <span>
            {zoom}× · 약 {Math.round(focalMm)}mm · 화각 {hFovDeg.toFixed(0)}°
          </span>
        </div>
        <button type="button" className="when-close" onClick={onClose}>
          닫기
        </button>
      </div>
      {notes.length > 0 ? <p className="ar-note">{notes.join(' ')}</p> : null}
      <div className="when-camera-controls">
        {picker}
        <div className="when-chips" role="group" aria-label="배율">
          {ZOOM_CHOICES.map((value) => (
            <button key={value} type="button" className={zoom === value ? 'on' : ''} aria-pressed={zoom === value} onClick={() => changeZoom(value)}>
              {value}×
            </button>
          ))}
        </div>
        <div className="when-shoot-row">
          {phase === 'denied' || phase === 'needed' ? (
            <button type="button" className="field-btn sea" onClick={retry}>
              카메라 다시 요청
            </button>
          ) : null}
          {!aim.oriented ? (
            <button type="button" className="field-btn sea" onClick={() => askForArOrientation()}>
              방향 허용
            </button>
          ) : null}
          <button type="button" className="when-shutter" data-when-shoot disabled={!ready || busy} onClick={shoot} aria-label="촬영하고 계산">
            <span />
          </button>
        </div>
      </div>
    </section>
  );
}

function currentTrack(video: HTMLVideoElement | null): MediaStreamTrack | null {
  const stream = video?.srcObject;
  return stream instanceof MediaStream ? (stream.getVideoTracks()[0] ?? null) : null;
}

/** 지금 영상 한 장을 JPEG로 뜹니다. 카메라가 없으면 어두운 하늘 판을 남깁니다. */
function capturePhoto(video: HTMLVideoElement | null, stage: HTMLElement | null, live: boolean): string {
  const width = live && video?.videoWidth ? video.videoWidth : Math.max(320, Math.round((stage?.clientWidth ?? 360) * 2));
  const height = live && video?.videoHeight ? video.videoHeight : Math.max(480, Math.round((stage?.clientHeight ?? 640) * 2));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  if (live && video) {
    ctx.drawImage(video, 0, 0, width, height);
  } else {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#0d1424');
    sky.addColorStop(1, '#131B2E');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL('image/jpeg', 0.86);
}

function normalize(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}
