import { useEffect, useMemo, useRef, useState } from 'react';
import { bearingDegrees, distanceMeters, formatDistance } from './geo';
import { canUseWhenTools, nativeSavePhoto } from './plugins/when-tools';
import type { SightOptics, SightPlace } from './sightline';
import { SEOUL, formatClock } from './time';
import { WhenCamera, type WhenCameraShot } from './WhenCamera';
import { ALARM_CHOICES, saveWhenToCalendar, whenCalendarEvent, whenGoogleLink, downloadWhenIcs } from './when-calendar';
import { locateForWhen, locationSourceText, type WhenLocation } from './when-location';
import { runWhenSearch, type WhenRun } from './when-run';
import { DEFAULT_TOLERANCE_DEG, MOON_SHAPES, moonShape, type MoonShapeId, type WhenBody, type WhenCandidate, type WhenQuery, type WhenResult } from './when-search';
import { whenTips } from './when-tips';

export type WhenMode = 'camera' | 'map';

export interface WhenMapInput {
  photographer: SightPlace;
  subject: SightPlace;
  optics: SightOptics | null;
}

type SearchState = { phase: 'idle' } | { phase: 'running'; progress: number } | { phase: 'done'; result: WhenResult } | { phase: 'error' };

/** 「언제야」 화면입니다. 경로 A는 카메라 조준, 경로 B는 지도 작가→피사체 구도로 같은 역산을 돌립니다. */
export function WhenPanel({
  mode,
  mapInput,
  mapCenter,
  optics,
  onClose,
}: {
  mode: WhenMode;
  mapInput: WhenMapInput | null;
  mapCenter: { lat: number; lng: number };
  /** 지도에서 고른 센서·초점거리입니다. 카메라 화각 테두리가 AR 화면과 같은 값을 씁니다. */
  optics: SightOptics | null;
  onClose: () => void;
}) {
  const [body, setBody] = useState<WhenBody | null>(null);
  const [shape, setShape] = useState<MoonShapeId | null>(null);
  const [tolerance, setTolerance] = useState(DEFAULT_TOLERANCE_DEG);
  const [years, setYears] = useState<1 | 2>(1);
  const [alarms, setAlarms] = useState<number[]>([120]);
  const [shot, setShot] = useState<WhenCameraShot | null>(null);
  const [location, setLocation] = useState<WhenLocation | null>(null);
  const [photoNote, setPhotoNote] = useState('');
  const [search, setSearch] = useState<SearchState>({ phase: 'idle' });
  const [calendarNote, setCalendarNote] = useState<Record<number, string>>({});
  /** 가로 화면에서 결과 패널을 접어 카메라를 다 보이게 할지입니다. 세로 화면에서는 쓰지 않습니다. */
  const [folded, setFolded] = useState(false);
  const terrainAlt = mapInput?.optics?.altitudeFromTerrain ? clampAlt(mapInput.optics.sightAlt) : null;
  const [mapAlt, setMapAlt] = useState(() => terrainAlt ?? 0);
  const [mapAltLive, setMapAltLive] = useState(mapAlt);
  const run = useRef<WhenRun | null>(null);

  const ready = body === 'sun' || (body === 'moon' && shape !== null);
  const targetLabel = body === 'sun' ? '해' : (moonShape(shape)?.label ?? '달');

  useEffect(() => {
    const timer = window.setTimeout(() => setMapAlt(mapAltLive), 250);
    return () => window.clearTimeout(timer);
  }, [mapAltLive]);

  const base = useMemo(() => {
    if (mode === 'map' && mapInput) {
      const { photographer, subject, optics } = mapInput;
      return {
        lat: photographer.lat,
        lng: photographer.lng,
        elevationM: optics?.elevationM ?? 0,
        azimuth: bearingDegrees(photographer.lat, photographer.lng, subject.lat, subject.lng),
        altitude: mapAlt,
      };
    }
    if (mode === 'camera' && shot && location) {
      return {
        lat: location.lat,
        lng: location.lng,
        elevationM: Math.max(0, location.altitudeM ?? 0),
        azimuth: shot.azimuth,
        altitude: shot.altitude,
      };
    }
    return null;
  }, [mode, mapInput, mapAlt, shot, location]);

  const query: WhenQuery | null = useMemo(
    () => (base && ready && body ? { ...base, body, moonShape: body === 'moon' ? shape : null, toleranceDeg: tolerance, years } : null),
    [base, ready, body, shape, tolerance, years],
  );
  const queryKey = query ? JSON.stringify(query) : '';

  useEffect(() => {
    if (!query) {
      setSearch({ phase: 'idle' });
      return;
    }
    run.current?.cancel();
    setSearch({ phase: 'running', progress: 0 });
    setCalendarNote({});
    const next = runWhenSearch(query, (progress) => setSearch({ phase: 'running', progress }));
    run.current = next;
    next.promise
      .then((result) => {
        if (run.current === next) setSearch({ phase: 'done', result });
      })
      .catch((error: unknown) => {
        if (run.current === next && !(error instanceof Error && error.message === 'cancelled')) setSearch({ phase: 'error' });
      });
    return () => next.cancel();
    // queryKey가 같은 값이면 다시 돌리지 않습니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey]);

  async function onShoot(next: WhenCameraShot) {
    setShot(next);
    setFolded(false);
    setLocation(await locateForWhen(mapCenter));
    setPhotoNote(await savePhoto(next.photo));
  }

  async function saveCalendar(index: number, candidate: WhenCandidate) {
    if (!base) return;
    const event = whenCalendarEvent({
      targetLabel,
      candidate,
      lat: base.lat,
      lng: base.lng,
      azimuth: base.azimuth,
      altitude: base.altitude,
      toleranceDeg: tolerance,
      tips: tipsFor(candidate),
      alarmMinutes: alarms,
    });
    const outcome = await saveWhenToCalendar(event);
    setCalendarNote((notes) => ({ ...notes, [index]: outcome.note }));
  }

  function tipsFor(candidate: WhenCandidate) {
    const distance = mapInput ? distanceMeters(mapInput.photographer.lat, mapInput.photographer.lng, mapInput.subject.lat, mapInput.subject.lng) : null;
    return whenTips({
      body: body ?? 'sun',
      candidate,
      lat: base?.lat ?? mapCenter.lat,
      lng: base?.lng ?? mapCenter.lng,
      elevationM: base?.elevationM ?? 0,
      distanceM: mode === 'map' ? distance : null,
      focalMm: mode === 'camera' ? (shot?.focalMm ?? null) : null,
      blocked: mode === 'map' ? (mapInput?.optics?.blocked ?? null) : null,
    });
  }

  const picker = (
    <TargetPicker
      body={body}
      shape={shape}
      onBody={(next) => {
        setBody(next);
        if (next === 'sun') setShape(null);
      }}
      onShape={setShape}
    />
  );

  const mapSummary = mode === 'map' && mapInput ? summarizeMap(mapInput) : null;

  const content = (
    <>
      <header className="when-head">
        <div>
          <p className="when-kicker">{mode === 'camera' ? '언제야 · 현장 카메라' : '언제야 · 지도 구도'}</p>
          <h2>언제 {body ? withSubject(targetLabel) : '해·달이'} 이 자리에 올까요?</h2>
        </div>
        <div className="when-head-actions">
          {mode === 'camera' ? (
            <button type="button" className="map-info-close when-fold" data-when-fold onClick={() => setFolded(true)}>
              접기
            </button>
          ) : null}
          <button type="button" className="map-info-close" onClick={onClose}>
            닫기
          </button>
        </div>
      </header>

      {mode === 'camera' && shot ? (
        <section className="when-card when-shot" data-when-shot>
          <img src={shot.photo} alt="방금 찍은 사진" />
          <dl className="sky-table">
            <dt>위치</dt>
            <dd>{location ? `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)} · ${locationSourceText(location)}` : '위치를 읽는 중'}</dd>
            <dt>방위각</dt>
            <dd>
              {shot.azimuth.toFixed(1)}° {shot.aimSource === 'manual' ? '(손으로 맞춤)' : '(나침반)'}
            </dd>
            <dt>고도각</dt>
            <dd>{shot.altitude.toFixed(1)}°</dd>
            <dt>화각</dt>
            <dd>
              {shot.sensorName} {shot.lensMm}mm{shot.focalMm === shot.lensMm ? '' : ` (환산 ${Math.round(shot.focalMm)}mm)`} · 가로 {shot.hFovDeg.toFixed(1)}° × 세로 {shot.vFovDeg.toFixed(1)}°
            </dd>
          </dl>
          {photoNote ? <p className="sight-meta quiet-note">{photoNote}</p> : null}
          <button
            type="button"
            className="field-btn sea"
            onClick={() => {
              setShot(null);
              setLocation(null);
              setPhotoNote('');
            }}
          >
            다시 찍기
          </button>
        </section>
      ) : null}

      {mapSummary ? (
        <section className="when-card" data-when-map-summary>
          <dl className="sky-table">
            <dt>작가</dt>
            <dd>{mapSummary.photographer}</dd>
            <dt>피사체</dt>
            <dd>{mapSummary.subject}</dd>
            <dt>거리 · 방위</dt>
            <dd>
              {mapSummary.distance} · {mapSummary.bearing.toFixed(1)}°
            </dd>
          </dl>
          <label className="when-slider" data-when-alt>
            <span>
              고도각 <strong>{mapAltLive.toFixed(1)}°</strong>
            </span>
            <input type="range" min={0} max={90} step={0.1} value={mapAltLive} onChange={(event) => setMapAltLive(Number(event.target.value))} aria-label="고도각" />
          </label>
          <p className="sight-meta quiet-note">
            {terrainAlt === null
              ? '지형 고도각을 아직 못 읽어 0°로 둡니다. 막대로 올리고 내리세요.'
              : `지형 높이로 구한 피사체 고도각 ${terrainAlt.toFixed(1)}°에서 시작합니다. 산 위·하늘 높이로 올리려면 막대를 움직이세요.`}
          </p>
        </section>
      ) : null}

      {mode === 'map' ? <section className="when-card">{picker}</section> : null}

      <section className="when-card when-settings">
        <label className="when-slider">
          <span>
            허용 오차 <strong>±{tolerance.toFixed(1)}°</strong>
          </span>
          <input type="range" min={0.5} max={5} step={0.5} value={tolerance} onChange={(event) => setTolerance(Number(event.target.value))} aria-label="허용 오차" />
        </label>
        <div className="when-chips" role="group" aria-label="탐색 기간">
          {([1, 2] as const).map((value) => (
            <button key={value} type="button" className={years === value ? 'on' : ''} aria-pressed={years === value} onClick={() => setYears(value)}>
              {value}년 안
            </button>
          ))}
        </div>
      </section>

      <WhenResults
        state={search}
        ready={ready}
        targetLabel={targetLabel}
        base={base}
        alarms={alarms}
        onAlarms={setAlarms}
        tipsFor={tipsFor}
        calendarNote={calendarNote}
        onCalendar={(index, candidate) => void saveCalendar(index, candidate)}
        eventFor={(candidate) =>
          base
            ? whenCalendarEvent({
                targetLabel,
                candidate,
                lat: base.lat,
                lng: base.lng,
                azimuth: base.azimuth,
                altitude: base.altitude,
                toleranceDeg: tolerance,
                tips: tipsFor(candidate),
                alarmMinutes: alarms,
              })
            : null
        }
      />
    </>
  );

  if (mode === 'camera') {
    const found = search.phase === 'done' ? search.result.candidates.length : null;
    return (
      <div className="when-sheet when-sheet-camera" data-when="camera" data-when-review={shot ? (folded ? 'folded' : 'open') : undefined}>
        <WhenCamera picker={picker} optics={optics} ready={ready} busy={false} onShoot={(next) => void onShoot(next)} onClose={onClose} />
        {shot ? (
          <div className="when-review" data-when-search={search.phase}>
            {content}
          </div>
        ) : null}
        {shot && folded ? (
          <button type="button" className="when-review-open" data-when-unfold onClick={() => setFolded(false)}>
            {found === null ? '결과 보기' : found === 0 ? '결과 보기 · 후보 없음' : `후보 ${found}개 보기`}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="when-sheet" data-when={mode} data-when-search={search.phase}>
      {content}
    </div>
  );
}

export function TargetPicker({
  body,
  shape,
  onBody,
  onShape,
}: {
  body: WhenBody | null;
  shape: MoonShapeId | null;
  onBody: (body: WhenBody) => void;
  onShape: (shape: MoonShapeId) => void;
}) {
  return (
    <div className="when-picker" data-when-picker>
      <div className="when-chips when-body" role="group" aria-label="해 또는 달">
        <button type="button" data-when-body="sun" className={body === 'sun' ? 'on sun' : 'sun'} aria-pressed={body === 'sun'} onClick={() => onBody('sun')}>
          해
        </button>
        <button type="button" data-when-body="moon" className={body === 'moon' ? 'on moon' : 'moon'} aria-pressed={body === 'moon'} onClick={() => onBody('moon')}>
          달
        </button>
      </div>
      {body === 'moon' ? (
        <div className="when-chips when-shapes" role="group" aria-label="달 모양">
          {MOON_SHAPES.map((item) => (
            <button key={item.id} type="button" data-when-shape={item.id} className={shape === item.id ? 'on' : ''} aria-pressed={shape === item.id} onClick={() => onShape(item.id)}>
              <MoonGlyph id={item.id} />
              {item.label}
              <small>
                {item.minLit}~{item.maxLit}%
              </small>
            </button>
          ))}
        </div>
      ) : null}
      {body === 'moon' && shape === null ? <p className="sight-meta quiet-note">달 모양을 고르세요.</p> : null}
    </div>
  );
}

function WhenResults({
  state,
  ready,
  targetLabel,
  base,
  alarms,
  onAlarms,
  tipsFor,
  calendarNote,
  onCalendar,
  eventFor,
}: {
  state: SearchState;
  ready: boolean;
  targetLabel: string;
  base: { lat: number; lng: number; azimuth: number; altitude: number } | null;
  alarms: number[];
  onAlarms: (alarms: number[]) => void;
  tipsFor: (candidate: WhenCandidate) => ReturnType<typeof whenTips>;
  calendarNote: Record<number, string>;
  onCalendar: (index: number, candidate: WhenCandidate) => void;
  eventFor: (candidate: WhenCandidate) => ReturnType<typeof whenCalendarEvent> | null;
}) {
  if (!ready) return <p className="when-hint">{base ? '[해 / 달]을 고르면 바로 계산합니다.' : '위치를 읽는 중입니다.'}</p>;
  if (state.phase === 'running')
    return (
      <div className="when-progress" data-when-progress>
        <span style={{ width: `${Math.round(state.progress * 100)}%` }} />
        <p>앞으로 1~2년의 {targetLabel} 자리를 훑는 중 · {Math.round(state.progress * 100)}%</p>
      </div>
    );
  if (state.phase === 'error') return <p className="when-hint">계산하지 못했습니다. 다시 열어 주세요.</p>;
  if (state.phase !== 'done') return null;
  const { result } = state;
  if (result.candidates.length === 0) {
    return (
      <p className="when-hint" data-when-empty>
        {formatDate(result.until)}까지 ±{result.toleranceDeg.toFixed(1)}° 안에 {withSubject(targetLabel)} 오는 때가 없습니다. 허용 오차를 넓히거나 2년으로 늘려 보세요.
      </p>
    );
  }
  return (
    <section className="when-results" data-when-results={result.candidates.length}>
      <div className="when-results-head">
        <h3>가장 가까운 후보 {result.candidates.length}개</h3>
        <span className="sight-meta quiet-note">
          ±{result.toleranceDeg.toFixed(1)}° · {formatDate(result.until)}까지 · {(result.tookMs / 1000).toFixed(1)}초
        </span>
      </div>
      <div className="when-chips when-alarms" role="group" aria-label="알림">
        <span>알림</span>
        {ALARM_CHOICES.map((choice) => {
          const on = alarms.includes(choice.minutes);
          return (
            <button
              key={choice.minutes}
              type="button"
              className={on ? 'on' : ''}
              aria-pressed={on}
              onClick={() => onAlarms(on ? alarms.filter((item) => item !== choice.minutes) : [...alarms, choice.minutes])}
            >
              {choice.label}
            </button>
          );
        })}
      </div>
      {result.candidates.map((candidate, index) => {
        const tips = tipsFor(candidate);
        const event = eventFor(candidate);
        return (
          <article key={candidate.peak.toISOString()} className="when-cand" data-when-candidate={index}>
            <header>
              <span className="when-rank">{index + 1}</span>
              <div>
                <h4>{formatDate(candidate.peak)}</h4>
                <p>
                  {daysFromNow(candidate.peak)} · 맞는 시간 {formatClock(candidate.start)}–{formatClock(candidate.end)} · {tips.lightLabel}
                </p>
              </div>
            </header>
            <dl className="sky-table">
              <dt className={targetLabel === '해' ? 'sky-sun' : 'sky-moon'}>{targetLabel}</dt>
              <dd className={targetLabel === '해' ? 'sky-sun' : 'sky-moon'}>
                방위 {candidate.azimuth.toFixed(1)}° · 고도 {candidate.altitude.toFixed(1)}°
                {candidate.litPercent === null ? '' : ` · 밝기 ${candidate.litPercent.toFixed(0)}%`}
              </dd>
              <dt>오차</dt>
              <dd>
                방위 {signed(candidate.azimuthError)} · 고도 {signed(candidate.altitudeError)} (허용 ±{result.toleranceDeg.toFixed(1)}°)
              </dd>
            </dl>
            <TipList title="빛" items={tips.light} />
            <TipList title="장비" items={tips.setup} />
            <TipList title="현장" items={tips.field} />
            <div className="row-actions">
              <button type="button" className="field-btn good" data-when-calendar={index} onClick={() => onCalendar(index, candidate)}>
                달력에 저장
              </button>
              {event ? (
                <>
                  <button type="button" className="field-btn sea" onClick={() => downloadWhenIcs(event)}>
                    .ics 받기
                  </button>
                  <a className="field-btn sea when-link" href={whenGoogleLink(event)} target="_blank" rel="noopener noreferrer">
                    구글 캘린더
                  </a>
                </>
              ) : null}
            </div>
            {calendarNote[index] ? <p className="sight-meta">{calendarNote[index]}</p> : null}
          </article>
        );
      })}
    </section>
  );
}

function TipList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="when-tips">
      <strong>{title}</strong>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** 밝은 쪽을 흰색, 어두운 쪽을 회색으로 그린 달 모양 아이콘입니다. */
function MoonGlyph({ id }: { id: MoonShapeId }) {
  const lit: Record<MoonShapeId, { side: 1 | -1; bulge: number }> = {
    crescent: { side: 1, bulge: -0.7 },
    'first-quarter': { side: 1, bulge: 0 },
    'waxing-gibbous': { side: 1, bulge: 0.6 },
    full: { side: 1, bulge: 1 },
    'waning-gibbous': { side: -1, bulge: 0.6 },
    'last-quarter': { side: -1, bulge: 0 },
    'old-crescent': { side: -1, bulge: -0.7 },
  };
  const { side, bulge } = lit[id];
  const r = 7;
  const rx = Math.abs(bulge) * r;
  const sweepOuter = side === 1 ? 1 : 0;
  const sweepInner = bulge >= 0 ? sweepOuter : 1 - sweepOuter;
  const path = `M 8 1 A ${r} ${r} 0 0 ${sweepOuter} 8 15 A ${rx} ${r} 0 0 ${sweepInner} 8 1 Z`;
  return (
    <svg className="when-moon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="#334155" />
      {id === 'full' ? <circle cx="8" cy="8" r="7" fill="#E2E8F0" /> : <path d={path} fill="#E2E8F0" />}
    </svg>
  );
}

function summarizeMap(input: WhenMapInput) {
  const { photographer, subject } = input;
  const place = (item: SightPlace) => `${item.name ? `${item.name} · ` : ''}${item.lat.toFixed(5)}, ${item.lng.toFixed(5)}`;
  return {
    photographer: place(photographer),
    subject: place(subject),
    distance: formatDistance(distanceMeters(photographer.lat, photographer.lng, subject.lat, subject.lng)),
    bearing: bearingDegrees(photographer.lat, photographer.lng, subject.lat, subject.lng),
  };
}

async function savePhoto(dataUrl: string): Promise<string> {
  if (!dataUrl) return '';
  const base64 = dataUrl.split(',')[1] ?? '';
  if (canUseWhenTools()) {
    try {
      const result = await nativeSavePhoto(base64);
      if (result.saved) return '사진을 앨범에 저장했습니다.';
      if (result.reason === 'denied') return '사진 앨범 권한이 없어 저장하지 못했습니다. 사진을 길게 눌러 저장할 수 있습니다.';
    } catch {
      // 아래 내려받기로 갑니다.
    }
  }
  const anchor = document.createElement('a');
  anchor.href = dataUrl;
  anchor.download = `언제야-${Date.now()}.jpg`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return '사진을 내려받았습니다. 받지 못했다면 사진을 길게 눌러 저장하세요.';
}

function clampAlt(value: number): number {
  return Math.min(90, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** 받침이 있으면 「이」, 없으면 「가」를 붙입니다. */
function withSubject(label: string): string {
  const code = label.charCodeAt(label.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return `${label}이(가)`;
  return `${label}${code % 28 === 0 ? '가' : '이'}`;
}

function signed(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°`;
}

const DATE_FORMAT = new Intl.DateTimeFormat('ko-KR', {
  timeZone: SEOUL,
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatDate(date: Date): string {
  return DATE_FORMAT.format(date);
}

function daysFromNow(date: Date): string {
  const days = Math.round((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  if (days <= 0) return '오늘';
  if (days === 1) return '내일';
  return `${days}일 뒤`;
}
