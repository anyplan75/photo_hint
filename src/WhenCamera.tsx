import { useEffect, useRef, useState, type ReactNode } from 'react';
import { askForArOrientation } from './ar-camera';
import { drawArSky } from './sight-draw';
import { CAMERA_FOV_MM, CAMERA_SENSORS, fieldOfView, viewFocalMm, type SightOptics } from './sightline';
import { useCameraStream, useDeviceAim } from './use-device-aim';

const DEFAULT_LENS_MM = 50;

export interface WhenCameraShot {
  photo: string;
  azimuth: number;
  /** 0~90°로 자른 고도각입니다. */
  altitude: number;
  rawPitch: number;
  /** 고른 렌즈의 실제 초점거리(mm)입니다. */
  lensMm: number;
  sensorName: string;
  /** 35mm 환산 초점거리입니다. */
  focalMm: number;
  hFovDeg: number;
  vFovDeg: number;
  aimSource: 'compass' | 'manual';
}

/**
 * 경로 A: 화면 정중앙 조준점에 해·달 자리를 맞추고 촬영합니다.
 * 화각 테두리는 AR 화면(`ArView`)과 같은 센서·렌즈 목록·`drawArSky` 그리기를 씁니다.
 */
export function WhenCamera({
  picker,
  optics,
  ready,
  busy,
  onShoot,
  onClose,
}: {
  picker: ReactNode;
  optics: SightOptics | null;
  ready: boolean;
  busy: boolean;
  onShoot: (shot: WhenCameraShot) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { phase, retry } = useCameraStream(videoRef);
  const aim = useDeviceAim();
  const [manual, setManual] = useState({ heading: 0, pitch: 10 });
  const [lensMm, setLensMm] = useState<number>(DEFAULT_LENS_MM);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const drag = useRef<{ x: number; y: number; heading: number; pitch: number } | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => setSize({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const heading = normalize(aim.heading ?? manual.heading);
  const rawPitch = aim.pitch ?? manual.pitch;
  const altitude = Math.min(90, Math.max(0, rawPitch));

  // AR 화면과 같게, 미리보기 화각은 지도에서 고른 센서·가장 넓은 초점거리(기본 풀프레임 24mm)로 봅니다.
  // 센서 긴 변은 화면의 긴 쪽에 두고, 짧은 쪽은 화면 비율대로 잘라 테두리가 찌그러지지 않게 합니다.
  const sensor = optics?.sensor ?? CAMERA_SENSORS[0];
  const viewMm = viewFocalMm(optics?.frames ?? [24, 50, 200]);
  const wide = size.width >= size.height;
  const acrossMm = wide ? sensor.widthMm : sensor.heightMm;
  const upMm = wide ? sensor.heightMm : sensor.widthMm;
  const longFov = fieldOfView(viewMm, sensor.widthMm);
  const shortFov = longFov * (Math.min(size.width, size.height) / Math.max(1, size.width, size.height));
  const previewH = wide ? longFov : shortFov;
  const previewV = wide ? shortFov : longFov;
  const hFovDeg = fieldOfView(lensMm, acrossMm);
  const vFovDeg = fieldOfView(lensMm, upMm);
  const focalMm = lensMm * sensor.crop;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < 1) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(size.width * ratio));
    canvas.height = Math.max(1, Math.round(size.height * ratio));
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawArSky(ctx, size.width, size.height, {
      scene: null,
      heading,
      pitch: rawPitch,
      hFov: previewH,
      vFov: previewV,
      sensorWidthMm: acrossMm,
      sensorHeightMm: upMm,
      aimBearing: heading,
      aimAlt: rawPitch,
      skyline: null,
      showVideo: phase === 'live',
      selectedMm: lensMm,
    });
  }, [size, heading, rawPitch, previewH, previewV, acrossMm, upMm, lensMm, phase]);

  function shoot() {
    const photo = capturePhoto(videoRef.current, stageRef.current, phase === 'live');
    onShoot({
      photo,
      azimuth: heading,
      altitude,
      rawPitch,
      lensMm,
      sensorName: sensor.name,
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
    <section className="when-camera" data-when-camera data-camera={phase} data-aim={aim.oriented ? 'compass' : 'manual'} data-when-lens={lensMm} aria-label="언제야 카메라">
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
            heading: normalize(start.heading - (dx / Math.max(1, box.clientWidth)) * previewH),
            pitch: Math.min(90, Math.max(-10, start.pitch + (dy / Math.max(1, box.clientHeight)) * previewV)),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <video ref={videoRef} muted playsInline autoPlay />
        <canvas ref={canvasRef} className="when-frames" data-when-frames={CAMERA_FOV_MM.join(',')} aria-hidden="true" />
        <div className="when-reticle" aria-hidden="true">
          <span />
        </div>
        <div className="when-readout" data-when-readout>
          <span>방위 {heading.toFixed(1)}°</span>
          <span>고도 {altitude.toFixed(1)}°</span>
          <span>
            {sensor.name} {lensMm}mm · 화각 {hFovDeg.toFixed(1)}° × {vFovDeg.toFixed(1)}°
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
          <div className="when-chips when-zoom" role="group" aria-label="화각 테두리 렌즈">
            {CAMERA_FOV_MM.map((mm) => (
              <button key={mm} type="button" data-when-lens-choice={mm} className={lensMm === mm ? 'on' : ''} aria-pressed={lensMm === mm} onClick={() => setLensMm(mm)}>
                {mm}mm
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
