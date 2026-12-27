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

  const [view, setView] = useState<PreviewSize>({ stageW: 0, stageH: 0, videoW: 0, videoH: 0, streamZoom: 1 });

  useEffect(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage || !video) return;
    const measure = () => {
      const settings = currentTrack(video)?.getSettings() as (MediaTrackSettings & { zoom?: number }) | undefined;
      setView({
        stageW: stage.clientWidth,
        stageH: stage.clientHeight,
        videoW: video.videoWidth,
        videoH: video.videoHeight,
        streamZoom: settings?.zoom && settings.zoom > 0 ? settings.zoom : 1,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    video.addEventListener('loadedmetadata', measure);
    video.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      video.removeEventListener('loadedmetadata', measure);
      video.removeEventListener('resize', measure);
    };
  }, [phase]);

  const heading = normalize(aim.heading ?? manual.heading);
  const rawPitch = aim.pitch ?? manual.pitch;
  const altitude = Math.min(90, Math.max(0, rawPitch));
  const focalMm = MAIN_CAMERA_MM * zoom;
  // 센서 짧은 변(24mm)이 세로 화면에서는 가로, 가로 화면에서는 세로입니다.
  const hFovDeg = fieldOfView(focalMm, landscape ? 36 : 24);
  const vFovDeg = fieldOfView(focalMm, landscape ? 24 : 36);
  const geometry = previewGeometry(view);
  const frame = fovFrame(geometry, view, zoom);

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
          if (!start) return;
          // 미리보기는 확대하지 않으므로, 끈 거리는 미리보기(1× 렌즈) 기준 각도로 바꿉니다.
          const toDeg = (px: number) => (Math.atan(px / geometry.focalPx) * 180) / Math.PI;
          setManual({
            heading: normalize(start.heading - toDeg(event.clientX - start.x)),
            pitch: Math.min(90, Math.max(-10, start.pitch + toDeg(event.clientY - start.y))),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <video ref={videoRef} muted playsInline autoPlay />
        {frame.fits ? (
          <div className="when-frame" data-when-frame={zoom} style={{ width: frame.width, height: frame.height }} aria-hidden="true">
            <span>
              {zoom}× · 약 {Math.round(focalMm)}mm
            </span>
          </div>
        ) : (
          <p className="when-frame-wide" data-when-frame={zoom}>
            {zoom < view.streamZoom ? `${zoom}× 화각은 미리보기보다 넓습니다. 화면 밖까지 함께 찍힙니다.` : `${zoom}× 화각은 미리보기 화면 전체입니다.`}
          </p>
        )}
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
      {notes.length > 0 ? <p className="ar-note when-note">{notes.join(' ')}</p> : null}
      <div className="when-camera-controls">
        <div className="when-camera-tools">
          {picker}
          <div className="when-chips when-zoom" role="group" aria-label="화각 테두리(렌즈 배율)">
            {ZOOM_CHOICES.map((value) => (
              <button key={value} type="button" className={zoom === value ? 'on' : ''} aria-pressed={zoom === value} onClick={() => setZoom(value)}>
                {value}×
              </button>
            ))}
          </div>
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

/**
 * 폰 카메라는 4:3 센서의 대각선을 35mm 필름 대각선(43.3mm)에 맞춰 「26mm」라고 부릅니다.
 * 그래서 1× 영상의 긴 변은 35mm 환산 34.6mm 폭에 해당합니다(16:9 영상도 긴 변은 같음).
 */
const PREVIEW_LONG_MM = 34.6;

type PreviewSize = { stageW: number; stageH: number; videoW: number; videoH: number; streamZoom: number };

/** 화면에 보이는 미리보기에서 렌즈 초점거리를 픽셀로 잰 값입니다(object-fit: cover로 잘린 크기 기준). */
function previewGeometry(view: PreviewSize): { focalPx: number; longPx: number } {
  const portrait = view.stageH > view.stageW;
  const videoW = view.videoW || (portrait ? 720 : 1280);
  const videoH = view.videoH || (portrait ? 1280 : 720);
  const scale = Math.max(view.stageW / videoW, view.stageH / videoH) || 1;
  const longPx = Math.max(videoW, videoH) * scale;
  return { longPx, focalPx: Math.max(1, (longPx * MAIN_CAMERA_MM * view.streamZoom) / PREVIEW_LONG_MM) };
}

/** 고른 배율(35mm 환산 3:2 프레임)이 미리보기 위에서 차지하는 테두리 크기입니다. 긴 변은 화면의 긴 쪽을 따릅니다. */
function fovFrame(geometry: { focalPx: number }, view: PreviewSize, zoom: number): { width: number; height: number; fits: boolean } {
  const long = (36 * geometry.focalPx) / (MAIN_CAMERA_MM * zoom);
  const short = (24 * geometry.focalPx) / (MAIN_CAMERA_MM * zoom);
  const portrait = view.stageH > view.stageW;
  const width = portrait ? short : long;
  const height = portrait ? long : short;
  const fits = zoom > view.streamZoom && (width < view.stageW || height < view.stageH);
  return { width, height, fits };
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
