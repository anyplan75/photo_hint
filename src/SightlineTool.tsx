import { Body, Illumination } from 'astronomy-engine';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { ShootComposition, SightComposeDraft } from './shoot-composition';
import {
  CAMERA_SENSORS,
  FRAME_FOCALS,
  analyzeProfile,
  angularDiameterDegrees,
  apparentAltitudeDegrees,
  assembleSkyline,
  cameraSensor,
  fieldOfView,
  formatSensorReadout,
  framePhrase,
  azimuthOffset,
  personShape,
  sightSamples,
  skyBodyCue,
  skylineProbes,
  viewFocalMm,
  type SensorId,
  type SightOptics,
  type SightPlace,
  type SkylineColumn,
  type SkylineProbe,
  type SkyRim,
} from './sightline';
import { drawLensFrame, drawProfile, drawSkyStrip, type FrameSubject } from './sight-draw';
import { skyBodies, skyMarks } from './sky-scene';
import { readTerrain, readTerrainLoose } from './terrain-dem';
import { bearingDegrees, distanceMeters } from './geo';
import { clockFromMinutes, dateFromSeoul, daysInMonth, formatSeoulClock, seoulDateString, seoulMinutes, seoulParts } from './time';

export interface SightChoice {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** 작가와 대상의 시선, 렌즈 프레임, 하늘 아이콘입니다. 조작은 지도 밖에 둡니다. */
export function SightlineTool({
  photographer,
  subject,
  choices,
  onPhotographer,
  onSubject,
  onDrop,
  onRidge,
  onRim,
  onOptics,
  onCompose,
  composeSeed = null,
  composeSeedToken = 0,
  phone = false,
  running = false,
  onRun,
  onWhen,
  frameHost = null,
}: {
  photographer: SightPlace | null;
  subject: SightPlace | null;
  choices: SightChoice[];
  onPhotographer: (place: SightPlace) => void;
  onSubject: (place: SightPlace) => void;
  /** 지도 한가운데에 해당 역할 핀을 둡니다. 이미 있어도 가운데로 다시 둡니다. */
  onDrop: (role: 'photographer' | 'subject') => void;
  onRidge: (place: SightPlace | null) => void;
  onRim?: (rim: SkyRim | null) => void;
  onOptics?: (optics: SightOptics) => void;
  /** 저장용 구도 조작 값입니다. */
  onCompose?: (draft: SightComposeDraft) => void;
  /** 저장된 구도를 인스펙터에 되돌릴 때 씁니다. */
  composeSeed?: ShootComposition | null;
  composeSeedToken?: number;
  /** 아이폰에서는 긴 안내를 접고, 실행 뒤에만 프레임을 결과 화면으로 옮깁니다. */
  phone?: boolean;
  running?: boolean;
  onRun?: () => void;
  /** 작가·피사체가 모두 있을 때만 「언제야」 버튼을 보입니다. */
  onWhen?: () => void;
  frameHost?: HTMLElement | null;
}) {
  const [kind, setKind] = useState<'person' | 'object'>('person');
  const [heightText, setHeightText] = useState('1.7');
  const [widthText, setWidthText] = useState('1');
  const [cameraText, setCameraText] = useState('1.5');
  const [frames, setFrames] = useState<number[]>([24, 50, 200]);
  const [sensorId, setSensorId] = useState<SensorId>('full');
  const [dateStr, setDateStr] = useState(() => seoulDateString(new Date()));
  const [minutes, setMinutes] = useState(() => seoulMinutes(new Date()));
  const [playing, setPlaying] = useState(false);
  const [elevations, setElevations] = useState<Array<number | null> | null>(null);
  const [terrainNote, setTerrainNote] = useState<string | null>(null);
  const [terrainState, setTerrainState] = useState<'idle' | 'loading' | 'ok' | 'fail'>('idle');
  const [probes, setProbes] = useState<SkylineProbe[]>([]);
  const [probeElevations, setProbeElevations] = useState<Array<number | null> | null>(null);
  const [skylineNote, setSkylineNote] = useState<string | null>(null);
  const [skylineState, setSkylineState] = useState<'idle' | 'loading' | 'ok' | 'gap' | 'none'>('idle');
  const [metrics, setMetrics] = useState({ subjectPx: 0, moonPx: 0, sunPx: 0, pxPerDeg: 0 });
  const frameBox = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLCanvasElement>(null);
  const stripRef = useRef<HTMLCanvasElement>(null);
  const profileRef = useRef<HTMLCanvasElement>(null);
  const onRidgeRef = useRef(onRidge);
  onRidgeRef.current = onRidge;
  const onRimRef = useRef(onRim);
  onRimRef.current = onRim;
  const onOpticsRef = useRef(onOptics);
  onOpticsRef.current = onOptics;
  const onComposeRef = useRef(onCompose);
  onComposeRef.current = onCompose;

  useEffect(() => {
    if (!composeSeed || !composeSeedToken) return;
    if (composeSeed.subjectKind) setKind(composeSeed.subjectKind);
    if (composeSeed.subjectHeightM) setHeightText(String(composeSeed.subjectHeightM));
    if (composeSeed.subjectWidthM) setWidthText(String(composeSeed.subjectWidthM));
    if (composeSeed.cameraHeightM) setCameraText(String(composeSeed.cameraHeightM));
    if (composeSeed.frames && composeSeed.frames.length > 0) setFrames([...composeSeed.frames]);
    if (composeSeed.sensorId) setSensorId(composeSeed.sensorId);
    if (composeSeed.dateStr) setDateStr(composeSeed.dateStr);
    if (typeof composeSeed.minutes === 'number') setMinutes(composeSeed.minutes);
  }, [composeSeed, composeSeedToken]);

  const heightM = positive(heightText, 1.7);
  const widthM = positive(widthText, 1);
  const cameraM = positive(cameraText, 1.5);
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : seoulDateString(new Date());
  const when = useMemo(() => dateFromSeoul(safeDate, minutes), [safeDate, minutes]);
  const shape = useMemo(() => personShape(heightM), [heightM]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setMinutes((current) => {
        const next = current + 4;
        if (next < 1440) return next;
        setDateStr((day) => seoulDateString(new Date(dateFromSeoul(day, 0).getTime() + 24 * 60 * 60 * 1000)));
        return next - 1440;
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [playing]);

  const profile = useMemo(() => {
    if (!photographer || !subject) return null;
    return analyzeProfile({
      from: photographer,
      to: subject,
      elevations,
      cameraHeightM: cameraM,
      subjectHeightM: heightM,
    });
  }, [photographer, subject, elevations, cameraM, heightM]);

  useEffect(() => {
    if (!photographer || !subject) {
      setElevations(null);
      setTerrainNote(null);
      setTerrainState('idle');
      return;
    }
    const samples = sightSamples(photographer, subject);
    const controller = new AbortController();
    setElevations(null);
    setTerrainState('loading');
    setTerrainNote('지면 높이를 읽는 중');
    void readTerrain(samples, controller.signal).then((read) => {
      if (controller.signal.aborted) return;
      setElevations(read.ok ? read.elevations : null);
      setTerrainNote(read.note);
      setTerrainState(read.ok ? 'ok' : 'fail');
    });
    return () => controller.abort();
  }, [photographer, subject]);

  const sensor = cameraSensor(sensorId);
  const viewMm = viewFocalMm(frames);
  const hFov = fieldOfView(viewMm, sensor.widthMm);
  const vFov = fieldOfView(viewMm, sensor.heightMm);
  const equivalentMm = viewMm * sensor.crop;
  const readout = formatSensorReadout(sensor, viewMm, hFov, vFov);
  const probeKey = photographer && subject ? `${photographer.lat.toFixed(5)},${photographer.lng.toFixed(5)},${subject.lat.toFixed(5)},${subject.lng.toFixed(5)}` : '';
  useEffect(() => {
    if (!photographer || !subject) {
      setProbes([]);
      setProbeElevations(null);
      setSkylineNote(null);
      setSkylineState('idle');
      return;
    }
    const bearing = bearingDegrees(photographer.lat, photographer.lng, subject.lat, subject.lng);
    const distance = distanceMeters(photographer.lat, photographer.lng, subject.lat, subject.lng);
    const nextProbes = skylineProbes(photographer, bearing, hFov, distance);
    const controller = new AbortController();
    setProbes(nextProbes);
    setProbeElevations(null);
    setSkylineState('loading');
    setSkylineNote('화면 능선을 읽는 중');
    void readTerrainLoose(nextProbes, controller.signal).then((read) => {
      if (controller.signal.aborted) return;
      setProbeElevations(read.elevations);
      setSkylineNote(read.note);
      const known = read.elevations.some((item) => item !== null);
      const missing = read.elevations.some((item) => item === null);
      setSkylineState(!known ? 'none' : missing ? 'gap' : 'ok');
    });
    return () => controller.abort();
  }, [probeKey, hFov, photographer, subject]);

  const ridgeKey = profile?.ridge ? `${profile.ridge.lat.toFixed(5)},${profile.ridge.lng.toFixed(5)}` : '';
  useEffect(() => {
    const ridge = profile?.ridge;
    onRidgeRef.current(ridge ? { lat: ridge.lat, lng: ridge.lng, name: null } : null);
  }, [ridgeKey, profile]);

  const elevation = profile?.cameraAbs !== null && profile?.cameraAbs !== undefined ? Math.max(0, profile.cameraAbs - cameraM) : 0;
  const dayStamp = useMemo(() => dateFromSeoul(safeDate, 12 * 60), [safeDate]);
  const marks = useMemo(
    () => (photographer ? skyMarks(dayStamp, photographer.lat, photographer.lng, elevation) : []),
    [dayStamp, photographer, elevation],
  );
  const scene = useMemo(
    () => (photographer ? skyBodies(when, photographer.lat, photographer.lng, elevation, marks) : null),
    [when, photographer, elevation, marks],
  );
  useEffect(() => {
    if (!scene) {
      onRimRef.current?.(null);
      return;
    }
    onRimRef.current?.({
      sun: { azimuth: scene.sun.azimuth, altitude: scene.sun.altitude },
      moon: { azimuth: scene.moon.azimuth, altitude: scene.moon.altitude },
    });
  }, [scene]);

  const subjectSize = kind === 'person' ? heightM : heightM;
  const subjectWidth = kind === 'person' ? shape.shoulderM : widthM;
  const distanceM = profile?.slantM ?? 0;
  const heightDeg = angularDiameterDegrees(subjectSize, distanceM);
  const widthDeg = angularDiameterDegrees(subjectWidth, distanceM);
  const skyline: SkylineColumn[] = useMemo(() => {
    if (!probeElevations || probes.length === 0 || !profile) return [];
    const looseCamera = probes[0]?.distanceM === 0 ? probeElevations[0] : null;
    const cameraAbs = profile.cameraAbs ?? (looseCamera === null ? null : looseCamera + cameraM);
    return assembleSkyline({
      probes,
      elevations: probeElevations,
      profileSamples: profile.samples,
      profileElevations: profile.cameraAbs === null ? null : profile.elevations,
      cameraAbs,
      subjectDistanceM: profile.groundM,
      subjectHeightDeg: heightDeg,
    });
  }, [probeElevations, probes, profile, cameraM, heightDeg]);
  const centerColumn = skyline.find((column) => Math.abs(column.offsetDeg) < 0.001) ?? null;
  const feetAlt = centerColumn?.groundAlt ?? null;
  const sightAlt =
    profile && profile.cameraAbs !== null && profile.subjectGround !== null
      ? apparentAltitudeDegrees(profile.groundM, profile.subjectGround + heightM / 2, profile.cameraAbs)
      : feetAlt === null
        ? (profile?.aimAlt ?? 0)
        : feetAlt + heightDeg / 2;
  const frameSubject: FrameSubject | null =
    profile && distanceM > 0
      ? {
          kind,
          heightDeg,
          widthDeg,
          distanceM,
          shape: kind === 'person' ? shape : null,
          hidden: profile.blocked === true,
          feetAlt,
        }
      : null;

  useEffect(() => {
    const box = frameBox.current;
    const frame = frameRef.current;
    const strip = stripRef.current;
    const profileCanvas = profileRef.current;
    if (!box || !frame) return;
    const draw = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const cssWidth = box.clientWidth;
      const cssHeight = box.clientHeight;
      if (cssWidth > 20 && cssHeight > 20) {
        paint(frame, cssWidth, cssHeight, ratio, (ctx) => {
          const next = drawLensFrame(
            ctx,
            cssWidth,
            cssHeight,
            hFov,
            vFov,
            sightAlt,
            profile?.bearing ?? 0,
            frameSubject,
            scene,
            skyline,
            frames,
            sensor.widthMm,
            sensor.heightMm,
          );
          setMetrics((current) =>
            current.subjectPx === next.subjectPx && current.moonPx === next.moonPx && current.pxPerDeg === next.pxPerDeg ? current : next,
          );
        });
      }
      const stripWidth = strip?.clientWidth || box.clientWidth;
      if (strip && profileCanvas && stripWidth > 20) {
        paint(strip, stripWidth, 64, ratio, (ctx) => drawSkyStrip(ctx, stripWidth, 64, profile?.bearing ?? 0, scene));
        paint(profileCanvas, stripWidth, 96, ratio, (ctx) => drawProfile(ctx, stripWidth, 96, profile));
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    return () => observer.disconnect();
  }, [hFov, vFov, profile, frameSubject, scene, sightAlt, skyline, frames, sensor.widthMm, sensor.heightMm, phone, running, frameHost]);

  const sunCue = scene && profile ? skyBodyCue('해', scene.sun.azimuth, scene.sun.altitude, profile.bearing, sightAlt, hFov, vFov, skyline) : null;
  const moonCue = scene && profile ? skyBodyCue('달', scene.moon.azimuth, scene.moon.altitude, profile.bearing, sightAlt, hFov, vFov, skyline) : null;
  const opticsKey = [
    sensor.id,
    [...frames].sort((a, b) => a - b).join(','),
    profile?.bearing.toFixed(2) ?? '',
    sightAlt.toFixed(2),
    (profile?.cameraAbs ?? 0).toFixed(1),
    String(profile?.blocked ?? ''),
    String(feetAlt !== null),
    skyline.map((column) => `${column.offsetDeg.toFixed(2)}:${column.altitude === null ? '' : column.altitude.toFixed(2)}`).join('|'),
  ].join('~');
  useEffect(() => {
    onOpticsRef.current?.({
      sensor,
      frames: [...frames],
      bearing: profile?.bearing ?? null,
      sightAlt,
      elevationM: profile?.cameraAbs === null || profile?.cameraAbs === undefined ? 0 : Math.max(0, profile.cameraAbs - cameraM),
      skyline,
      blocked: profile?.blocked ?? null,
      altitudeFromTerrain: Boolean(profile && profile.cameraAbs !== null && profile.subjectGround !== null) || feetAlt !== null,
    });
  }, [opticsKey]);
  useEffect(() => {
    onComposeRef.current?.({
      sensorId,
      frames: [...frames],
      subjectKind: kind,
      subjectHeightM: heightM,
      subjectWidthM: widthM,
      cameraHeightM: cameraM,
      dateStr: safeDate,
      minutes,
    });
  }, [sensorId, frames, kind, heightM, widthM, cameraM, safeDate, minutes]);
  const sunPhrase = scene && profile ? framePhrase(azimuthOffset(profile.bearing, scene.sun.azimuth), scene.sun.altitude, sightAlt, hFov, vFov) : '';
  const moonPhrase = scene && profile ? framePhrase(azimuthOffset(profile.bearing, scene.moon.azimuth), scene.moon.altitude, sightAlt, hFov, vFov) : '';
  const active = scene?.icons.filter((icon) => icon.active && icon.kind !== 'sun' && icon.kind !== 'moon' && icon.kind !== 'star').map((icon) => icon.name) ?? [];
  const activeText = unique(active).slice(0, 4).join(' · ');
  const ratioDeg = heightDeg > 0 && scene ? scene.moon.diameterDeg / heightDeg : 0;
  const ratioPx = metrics.subjectPx > 0 ? metrics.moonPx / metrics.subjectPx : 0;
  const blockText =
    profile?.blocked === true
      ? '능선에 가려 대상이 보이지 않습니다.'
      : profile?.blocked === false
        ? '시선이 열려 있습니다.'
        : terrainState === 'loading'
          ? '지면 높이를 읽는 중'
          : '';

  function applyDate(value: string) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) setDateStr(value);
  }

  function applyDay(day: number) {
    const [year, month] = safeDate.split('-').map(Number);
    const last = daysInMonth(year, month);
    const next = Math.min(last, Math.max(1, Math.round(day)));
    setDateStr(`${year}-${String(month).padStart(2, '0')}-${String(next).padStart(2, '0')}`);
  }

  function applyClock(value: string) {
    const match = /^(\d{2}):(\d{2})/.exec(value);
    if (!match) return;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return;
    setMinutes(hour * 60 + minute);
  }

  const named = [photographer?.name, subject?.name].filter(Boolean);
  const placeTitle = named.length
    ? named.join(' · ')
    : photographer && subject
      ? '시선 · 촬영'
      : '작가와 피사체를 지도에 두세요';
  const parts = seoulParts(when);
  const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date(parts.year, parts.month - 1, parts.day).getDay()];
  const dateLabel = `${parts.year}. ${String(parts.month).padStart(2, '0')}. ${String(parts.day).padStart(2, '0')}. (${weekday})`;
  const moonIllum = scene ? Math.round(Illumination(Body.Moon, when).phase_fraction * 100) : null;
  const viewfinderSpec = `${sensor.name} · ${[...frames].sort((a, b) => a - b).map((mm) => `${mm}mm`).join(' / ') || '화각 없음'} · 화각 ${hFov.toFixed(1)}° × ${vFov.toFixed(1)}° · 가상 뷰파인더`;
  const sensorChoices = CAMERA_SENSORS.filter((item) => item.id !== 'canon');
  const clockLabel = formatSeoulClock(when);

  return (
    <section
      className="sightline"
      data-sightline
      data-subject-kind={kind}
      data-subject-height={heightM}
      data-subject-width={kind === 'object' ? widthM : shape.shoulderM}
      data-camera-height={cameraM}
      data-lens-mm={viewMm}
      data-sensor={sensor.id}
      data-sensor-name={sensor.name}
      data-crop={sensor.crop.toFixed(1)}
      data-equivalent-mm={Number.isInteger(equivalentMm) ? equivalentMm : equivalentMm.toFixed(1)}
      data-sensor-readout={readout}
      data-sun-cue={sunCue?.text ?? ''}
      data-moon-cue={moonCue?.text ?? ''}
      data-sun-in={sunCue ? (sunCue.inside ? 'yes' : 'no') : ''}
      data-moon-in={moonCue ? (moonCue.inside ? 'yes' : 'no') : ''}
      data-frames={[...frames].sort((a, b) => a - b).join(',')}
      data-skyline={skylineState}
      data-ground-alt={feetAlt === null ? '' : feetAlt.toFixed(2)}
      data-ridge-alt={centerColumn?.altitude === null || centerColumn?.altitude === undefined ? '' : centerColumn.altitude.toFixed(2)}
      data-sight-alt={profile ? sightAlt.toFixed(2) : ''}
      data-hfov={hFov.toFixed(3)}
      data-vfov={vFov.toFixed(3)}
      data-distance-m={profile ? profile.groundM.toFixed(1) : ''}
      data-slant-m={distanceM ? distanceM.toFixed(1) : ''}
      data-bearing={profile ? profile.bearing.toFixed(1) : ''}
      data-subject-deg={heightDeg ? heightDeg.toFixed(5) : ''}
      data-subject-width-deg={widthDeg ? widthDeg.toFixed(5) : ''}
      data-sun-deg={scene ? scene.sun.diameterDeg.toFixed(4) : ''}
      data-sun-alt={scene ? scene.sun.altitude.toFixed(2) : ''}
      data-sun-az={scene ? scene.sun.azimuth.toFixed(2) : ''}
      data-moon-deg={scene ? scene.moon.diameterDeg.toFixed(4) : ''}
      data-moon-alt={scene ? scene.moon.altitude.toFixed(2) : ''}
      data-moon-az={scene ? scene.moon.azimuth.toFixed(2) : ''}
      data-moon-stage={scene?.moon.moonStage ?? ''}
      data-moon-shape={scene?.moon.moonShapeDeg ?? ''}
      data-blocked={profile?.blocked === null || profile?.blocked === undefined ? 'unknown' : profile.blocked ? 'yes' : 'no'}
      data-terrain={terrainState}
      data-clock={clockLabel}
      data-day={seoulParts(when).day}
      data-month={seoulParts(when).month}
      data-month-days={daysInMonth(seoulParts(when).year, seoulParts(when).month)}
      data-minutes={minutes}
      data-playing={playing ? 'yes' : 'no'}
      data-subject-px={metrics.subjectPx.toFixed(2)}
      data-moon-px={metrics.moonPx.toFixed(2)}
      data-sun-px={metrics.sunPx.toFixed(2)}
      data-px-per-deg={metrics.pxPerDeg.toFixed(4)}
      data-ratio-deg={ratioDeg ? ratioDeg.toFixed(4) : ''}
      data-ratio-px={ratioPx ? ratioPx.toFixed(4) : ''}
      aria-label="시선"
      data-sim={phone ? (running ? 'run' : 'setup') : 'wide'}
    >
      <header className="inspector-head">
        <h2>시선 &amp; 촬영 시뮬레이션</h2>
        {subject ? (
          <span className="coord-chip target-chip" data-points-subject>
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <circle cx="12" cy="12" r="7" />
              <circle cx="12" cy="12" r="2.5" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </svg>
            대상 {subject.lat.toFixed(5)}, {subject.lng.toFixed(5)}
          </span>
        ) : null}
        <p className="inspector-place">{placeTitle}</p>
      </header>

      <div className="sight-pin-bar">
        <button type="button" className="field-btn" data-place="photographer" aria-pressed={photographer !== null} onClick={() => onDrop('photographer')}>
          작가위치
        </button>
        <button type="button" className="field-btn" data-place="subject" aria-pressed={subject !== null} onClick={() => onDrop('subject')}>
          피사체위치
        </button>
        <select aria-label="작가 자리" data-pick="photographer" value="" onChange={(event) => pick(event.target.value, choices, onPhotographer)}>
          <option value="">작가 · 추천·저장</option>
          {choices.map((choice) => (
            <option key={`p-${choice.id}`} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
        <select aria-label="대상 자리" data-pick="subject" value="" onChange={(event) => pick(event.target.value, choices, onSubject)}>
          <option value="">대상 · 추천·저장</option>
          {choices.map((choice) => (
            <option key={`s-${choice.id}`} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
        {photographer && subject && onWhen ? (
          <button type="button" className="field-btn good when-open" data-when-open="map" onClick={onWhen}>
            언제야 · 이 구도에 해·달이 오는 날
          </button>
        ) : null}
      </div>

      <article className="inspector-card" data-card="camera">
        <h3>카메라 · 렌즈</h3>
        <div className="sight-row sight-sensor" role="group" aria-label="센서">
          {sensorChoices.map((item) => (
            <button
              key={item.id}
              type="button"
              className="field-btn"
              data-sensor-choice={item.id}
              aria-pressed={sensor.id === item.id}
              onClick={() => setSensorId(item.id)}
            >
              {sensorShort(item.name)}
            </button>
          ))}
        </div>
        <div className="sight-row sight-focal" role="group" aria-label="화각선">
          {FRAME_FOCALS.map((mm) => (
            <button
              key={mm}
              type="button"
              className="field-btn"
              data-focal={mm}
              aria-pressed={frames.includes(mm)}
              onClick={() =>
                setFrames((current) => (current.includes(mm) ? current.filter((item) => item !== mm) : [...current, mm].sort((a, b) => a - b)))
              }
            >
              {mm}
            </button>
          ))}
        </div>
        <div className="sight-height-row">
          <label>
            피사체 높이
            <input data-subject-height value={heightText} inputMode="decimal" onChange={(event) => setHeightText(event.target.value)} />
            m
          </label>
          {kind === 'object' ? (
            <label>
              가로
              <input data-subject-width value={widthText} inputMode="decimal" onChange={(event) => setWidthText(event.target.value)} />
              m
            </label>
          ) : null}
          <label>
            촬영 높이
            <input data-camera-height value={cameraText} inputMode="decimal" onChange={(event) => setCameraText(event.target.value)} />
            m
          </label>
          <div className="sight-kind-toggle" role="group" aria-label="피사체 종류">
            <button type="button" className="field-btn" data-subject-kind="person" aria-pressed={kind === 'person'} onClick={() => setKind('person')}>
              사람
            </button>
            <button type="button" className="field-btn" data-subject-kind="object" aria-pressed={kind === 'object'} onClick={() => setKind('object')}>
              사물
            </button>
          </div>
        </div>
        <div className="sight-meta" data-points>
          <span>작가 {placeText(photographer)}</span>
          <span>대상 {placeText(subject)}</span>
        </div>
      </article>

      <article className="inspector-card" data-card="sky">
        <h3>태양 · 달 · 시간</h3>
        <div className="sight-date-row">
          <strong data-sky-date-label>{dateLabel}</strong>
          <label className="sight-scrub sight-day-scrub" aria-label="날짜">
            <input
              data-date-scrub
              type="range"
              min={1}
              max={daysInMonth(seoulParts(when).year, seoulParts(when).month)}
              value={seoulParts(when).day}
              onChange={(event) => applyDay(Number(event.target.value))}
            />
          </label>
          <input
            className="sr"
            data-sky-date
            type="date"
            value={dateStr}
            onChange={(event) => applyDate(event.target.value)}
            tabIndex={-1}
            aria-hidden="true"
          />
        </div>
        <div className="sight-time-row">
          <label className="sight-clock">
            <span>{clockLabel}</span>
            <input data-sky-time type="time" value={clockFromMinutes(minutes)} onChange={(event) => applyClock(event.target.value)} />
          </label>
          <label className="sight-scrub" aria-label="시간">
            <input data-time-scrub type="range" min={0} max={1439} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} />
          </label>
          <button type="button" className="field-btn play" data-time-play aria-pressed={playing} onClick={() => setPlaying((current) => !current)}>
            {playing ? '멈춤' : '재생'}
          </button>
        </div>
        <dl className="sky-table" data-sight-readout>
          <dt>거리 · 방위</dt>
          <dd>{profile ? `${formatKm(profile.groundM)} · ${profile.bearing.toFixed(0)}°` : '—'}</dd>
          <dt className="sky-sun">태양</dt>
          <dd className="sky-sun">
            {scene
              ? `고도 ${signedDeg(scene.sun.altitude)} · 방위 ${scene.sun.azimuth.toFixed(0)}° · 지름 ${scene.sun.diameterDeg.toFixed(2)}°`
              : '—'}
          </dd>
          <dt className="sky-moon">달</dt>
          <dd className="sky-moon">
            {scene
              ? `고도 ${signedDeg(scene.moon.altitude)} · 방위 ${scene.moon.azimuth.toFixed(0)}° · 지름 ${scene.moon.diameterDeg.toFixed(2)}°${
                  moonIllum === null ? '' : ` · ${moonIllum}%`
                }`
              : '—'}
          </dd>
        </dl>
        {profile?.blocked === true ? <p className="ridge-banner">능선 가림 — {blockText}</p> : null}
        {profile?.blocked !== true && blockText ? <p className="sight-meta">{blockText}</p> : null}
        {terrainNote ? <p className="sight-meta quiet-note">{terrainNote}</p> : null}
        {skylineNote && skylineNote !== terrainNote ? <p className="sight-meta quiet-note">{skylineNote}</p> : null}
        {activeText ? <p className="sight-meta quiet-note">지금 {activeText}</p> : null}
        {sunPhrase || moonPhrase ? (
          <p className="sight-meta quiet-note">
            {sunPhrase ? `해 ${sunPhrase}` : ''}
            {sunPhrase && moonPhrase ? ' · ' : ''}
            {moonPhrase ? `달 ${moonPhrase}` : ''}
          </p>
        ) : null}
      </article>

      {phone ? (
        <button type="button" className="field-btn good" data-sim-run disabled={!photographer || !subject} onClick={() => onRun?.()}>
          시뮬레이션 실행
        </button>
      ) : null}

      <article className="inspector-card" data-card="viewfinder">
        <h3>가상 뷰파인더 (VR 시뮬레이션)</h3>
        {frameNode(phone, running, frameHost, frameBox, frameRef, viewfinderSpec, hFov, vFov)}
        {phone ? null : <canvas ref={stripRef} className="sight-strip" data-sight-strip />}
        {phone ? null : <canvas ref={profileRef} className="sight-profile" data-sight-profile />}
      </article>
    </section>
  );
}

function sensorShort(name: string): string {
  if (name === '마이크로포서드') return 'MFT';
  if (name === '캐논 APS-C') return '캐논';
  return name;
}

function signedDeg(value: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}°`;
}

function frameNode(
  phone: boolean,
  running: boolean,
  frameHost: HTMLElement | null,
  frameBox: RefObject<HTMLDivElement | null>,
  frameRef: RefObject<HTMLCanvasElement | null>,
  readout: string,
  hFov: number,
  vFov: number,
): ReactNode {
  if (phone && !running) return null;
  const frame = (
    <div
      className="sight-frame-box"
      ref={frameBox}
      style={phone ? undefined : { aspectRatio: `${hFov} / ${vFov}`, minHeight: 180 }}
    >
      <canvas ref={frameRef} data-sight-frame />
      <p className="sensor-readout">{readout}</p>
    </div>
  );
  if (phone && running && frameHost) return createPortal(frame, frameHost);
  if (phone) return null;
  return frame;
}

function paint(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  ratio: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  canvas.width = Math.max(1, Math.round(cssWidth * ratio));
  canvas.height = Math.max(1, Math.round(cssHeight * ratio));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw(ctx);
}

function pick(id: string, choices: SightChoice[], setPlace: (place: SightPlace) => void): void {
  const found = choices.find((choice) => choice.id === id);
  if (!found) return;
  setPlace({ lat: found.lat, lng: found.lng, name: found.name });
}

function placeText(place: SightPlace | null): string {
  if (!place) return '아직 없음';
  const name = place.name ? `${place.name} · ` : '';
  return `${name}${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`;
}

function positive(value: string, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 500) return fallback;
  return number;
}

function formatKm(meters: number): string {
  if (meters < 950) return `${Math.round(meters)}m`;
  return `${(meters / 1000).toFixed(2)}km`;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
