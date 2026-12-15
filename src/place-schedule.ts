import { httpsCallable } from 'firebase/functions';
import { GEMINI_UNCONNECTED, hasGeminiKey, type AiConnection } from './ai-brief';
import { firebaseServices } from './firebase-app';
import { describeCompositionIntent } from './shoot-composition';
import { getDaySky, moonPhaseName, skyPosition } from './sky';
import { showersOn } from './sky-scene';
import { pointFromBearing } from './sightline';
import { readTerrain } from './terrain-dem';
import {
  formatClock,
  formatSeoulClock,
  seoulDateString,
  seoulParts,
} from './time';
import type { ShootPoint } from './shoot-points';

const SCHEDULE_DAYS = 14;
const CACHE_KEY = 'geuttae-place-schedules-v1';

export interface ScheduleFact {
  id: string;
  label: string;
  startIso: string;
  endIso: string;
  body: 'sun' | 'moon' | 'star' | 'meteor' | 'ridge';
  azimuth: number | null;
  altitude: number | null;
  note: string;
}

export interface ScheduleSlot {
  id: string;
  title: string;
  start: Date;
  end: Date;
  why: string;
  factId: string;
}

export interface PlaceScheduleResult {
  pointId: string;
  placeName: string;
  lat: number;
  lng: number;
  status: AiConnection;
  /** 포인트·로그인 안내. 없으면 과금 없음(미연결 무료 후보 등). */
  billingNote: string | null;
  /** true면 Gemini를 실제로 호출했고 성공해 포인트 소비를 확정해야 합니다. */
  aiCharged: boolean;
  ridgeNote: string | null;
  facts: ScheduleFact[];
  slots: ScheduleSlot[];
  builtAt: string;
}

export interface PlaceScheduleOptions {
  now?: Date;
  /**
   * 서버 AI(`analyzePlaceSchedule`)를 부를지 결정합니다.
   * - allow: 호출(서버에서 포인트 차감·환급)
   * - block: 호출하지 않고 결정론 후보만(미로그인 등)
   * 서버·로그인이 없으면 이 값과 관계없이 미연결 무료 경로입니다.
   */
  aiAccess?: { allow: true } | { allow: false; detail: string };
}

/** 자리 좌표의 해·달·별·능선 사실만 모아 짧은 촬영 일정을 만듭니다. 새 장소 이름은 만들지 않습니다. */
export async function buildPlaceSchedule(
  point: ShootPoint,
  signal: AbortSignal,
  options: PlaceScheduleOptions = {},
): Promise<PlaceScheduleResult> {
  const now = options.now ?? new Date();
  const ridge = await probeRidge(point.lat, point.lng, now, signal);
  if (signal.aborted) {
    return emptyResult(point, { state: 'missing', detail: GEMINI_UNCONNECTED }, ridge.note, null);
  }
  const facts = collectFacts(point.lat, point.lng, now, ridge);
  const intentNote = describeCompositionIntent(point);
  if (!hasGeminiKey()) {
    // 미연결: 포인트 차감 없이 계산된 후보만 무료로 둡니다.
    const fallback = facts.slice(0, 5).map((fact) =>
      slotFromFact(fact, point.name, intentNote ? `${fact.note} · 구도: ${intentNote}` : fact.note),
    );
    const result: PlaceScheduleResult = {
      pointId: point.id,
      placeName: point.name,
      lat: point.lat,
      lng: point.lng,
      status: { state: 'missing', detail: GEMINI_UNCONNECTED },
      billingNote: '오프라인·미연결 폴백 · 포인트 차감 없음(천문·좌표로 계산한 후보만)',
      aiCharged: false,
      ridgeNote: ridge.note,
      facts,
      slots: fallback,
      builtAt: new Date().toISOString(),
    };
    rememberSchedule(result);
    return result;
  }

  if (options.aiAccess && !options.aiAccess.allow) {
    const fallback = facts.slice(0, 5).map((fact) =>
      slotFromFact(fact, point.name, intentNote ? `${fact.note} · 구도: ${intentNote}` : fact.note),
    );
    const result: PlaceScheduleResult = {
      pointId: point.id,
      placeName: point.name,
      lat: point.lat,
      lng: point.lng,
      status: { state: 'rejected', detail: '포인트 부족 또는 로그인 필요 · AI 분석 생략' },
      billingNote: options.aiAccess.detail,
      aiCharged: false,
      ridgeNote: ridge.note,
      facts,
      slots: fallback,
      builtAt: new Date().toISOString(),
    };
    rememberSchedule(result);
    return result;
  }

  const intent = describeCompositionIntent(point);
  const services = firebaseServices();
  if (!services?.functions) {
    return emptyResult(point, { state: 'missing', detail: GEMINI_UNCONNECTED }, ridge.note, null);
  }

  try {
    const call = httpsCallable<
      {
        placeName: string;
        lat: number;
        lng: number;
        ridgeNote: string | null;
        intent: string | null;
        facts: ScheduleFact[];
      },
      {
        picks: { factId: string; title: string; why: string }[];
        detail: string;
        charged: boolean;
        balance: number;
        billingNote: string;
      }
    >(services.functions, 'analyzePlaceSchedule');
    const response = await call({
      placeName: point.name,
      lat: point.lat,
      lng: point.lng,
      ridgeNote: ridge.note,
      intent,
      facts,
    });
    if (signal.aborted) {
      return emptyResult(point, { state: 'missing', detail: GEMINI_UNCONNECTED }, ridge.note, null);
    }

    const byId = new Map(facts.map((fact) => [fact.id, fact]));
    const slots = slotsFromPicks(response.data?.picks ?? [], byId, point.name);
    const aiCharged = Boolean(response.data?.charged && slots.length > 0);
    const result: PlaceScheduleResult = {
      pointId: point.id,
      placeName: point.name,
      lat: point.lat,
      lng: point.lng,
      status:
        aiCharged
          ? { state: 'connected', detail: response.data?.detail || '인공지능이 연결되었습니다.' }
          : {
              state: 'empty',
              detail: response.data?.detail || '인공지능 답에서 유효한 일정을 고르지 못했습니다.',
            },
      billingNote: response.data?.billingNote ?? (aiCharged ? 'AI 분석 1회 · 1포인트 차감' : 'AI 분석 실패 · 포인트 환급'),
      aiCharged,
      ridgeNote: ridge.note,
      facts,
      slots:
        slots.length > 0
          ? slots
          : facts.slice(0, 4).map((fact) => slotFromFact(fact, point.name, fact.note)),
      builtAt: new Date().toISOString(),
    };
    rememberSchedule(result);
    return result;
  } catch (error) {
    if (signal.aborted) {
      return emptyResult(point, { state: 'missing', detail: GEMINI_UNCONNECTED }, ridge.note, null);
    }
    const detail = scheduleErrorDetail(error);
    const fallback = facts.slice(0, 4).map((fact) => slotFromFact(fact, point.name, fact.note));
    const result: PlaceScheduleResult = {
      pointId: point.id,
      placeName: point.name,
      lat: point.lat,
      lng: point.lng,
      status: { state: 'rejected', detail },
      billingNote: detail,
      aiCharged: false,
      ridgeNote: ridge.note,
      facts,
      slots: fallback,
      builtAt: new Date().toISOString(),
    };
    rememberSchedule(result);
    return result;
  }
}

function scheduleErrorDetail(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  if (code.includes('resource-exhausted')) {
    return error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string'
      ? (error as { message: string }).message
      : '포인트가 부족합니다.';
  }
  if (code.includes('unauthenticated')) return 'AI 일정 분석은 로그인이 필요합니다.';
  if (code.includes('failed-precondition')) return GEMINI_UNCONNECTED;
  return '인공지능 서버에 연결하지 못했습니다. 계산된 후보만 둡니다.';
}

function slotsFromPicks(
  picks: { factId: string; title: string; why: string }[],
  byId: Map<string, ScheduleFact>,
  placeName: string,
): ScheduleSlot[] {
  const slots: ScheduleSlot[] = [];
  for (const pick of picks) {
    const fact = byId.get(pick.factId);
    if (!fact || fact.id === 'ridge-context') continue;
    slots.push({
      id: fact.id,
      title: (pick.title.trim() || `${placeName} · ${fact.label}`).slice(0, 80),
      start: new Date(fact.startIso),
      end: new Date(fact.endIso),
      why: (pick.why.trim() || fact.note).slice(0, 240),
      factId: fact.id,
    });
    if (slots.length >= 5) break;
  }
  return slots;
}

function collectFacts(lat: number, lng: number, now: Date, ridge: RidgeProbe): ScheduleFact[] {
  const facts: ScheduleFact[] = [];
  for (let day = 0; day < SCHEDULE_DAYS; day += 1) {
    const sky = getDaySky(lat, lng, 0, day, now);
    const dateKey = seoulDateString(sky.dayStart);
    if (sky.sunrise && sky.goldenMorningEnd) {
      const sun = skyPosition('sun', sky.sunrise, lat, lng, 0);
      facts.push({
        id: `golden-am-${dateKey}`,
        label: '아침 골든아워',
        startIso: sky.sunrise.toISOString(),
        endIso: sky.goldenMorningEnd.toISOString(),
        body: 'sun',
        azimuth: Math.round(sun.azimuth),
        altitude: Math.round(sun.altitude * 10) / 10,
        note: `일출 ${formatClock(sky.sunrise)} 직후. 해 방위 ${Math.round(sun.azimuth)}°.${ridge.sunriseBlock ? ` ${ridge.sunriseBlock}` : ''}`,
      });
    }
    if (sky.blueMorningStart && sky.sunrise) {
      facts.push({
        id: `blue-am-${dateKey}`,
        label: '아침 블루아워',
        startIso: sky.blueMorningStart.toISOString(),
        endIso: sky.sunrise.toISOString(),
        body: 'sun',
        azimuth: null,
        altitude: null,
        note: `일출 전 파란 하늘. ${formatClock(sky.blueMorningStart)}–${formatClock(sky.sunrise)}.`,
      });
    }
    if (sky.goldenEveningStart && sky.sunset) {
      const sun = skyPosition('sun', sky.sunset, lat, lng, 0);
      facts.push({
        id: `golden-pm-${dateKey}`,
        label: '저녁 골든아워',
        startIso: sky.goldenEveningStart.toISOString(),
        endIso: sky.sunset.toISOString(),
        body: 'sun',
        azimuth: Math.round(sun.azimuth),
        altitude: Math.round(sun.altitude * 10) / 10,
        note: `일몰 ${formatClock(sky.sunset)} 직전. 해 방위 ${Math.round(sun.azimuth)}°.${ridge.sunsetBlock ? ` ${ridge.sunsetBlock}` : ''}`,
      });
    }
    if (sky.sunset && sky.blueEveningEnd) {
      facts.push({
        id: `blue-pm-${dateKey}`,
        label: '저녁 블루아워',
        startIso: sky.sunset.toISOString(),
        endIso: sky.blueEveningEnd.toISOString(),
        body: 'sun',
        azimuth: null,
        altitude: null,
        note: `일몰 후 파란 하늘. ${formatClock(sky.sunset)}–${formatClock(sky.blueEveningEnd)}.`,
      });
    }
    if (sky.moonrise) {
      const phase = moonPhaseName(sky.moonPhaseDegrees);
      if (phase === '보름' || phase === '상현' || phase === '하현' || phase === '초승' || phase === '그믐') {
        const moon = skyPosition('moon', sky.moonrise, lat, lng, 0);
        const end = new Date(sky.moonrise.getTime() + 40 * 60 * 1000);
        facts.push({
          id: `moonrise-${dateKey}`,
          label: `월출 · ${phase}`,
          startIso: sky.moonrise.toISOString(),
          endIso: end.toISOString(),
          body: 'moon',
          azimuth: Math.round(moon.azimuth),
          altitude: Math.round(moon.altitude * 10) / 10,
          note: `${phase}, 밝기 ${Math.round(sky.moonLitFraction * 100)}%. 월출 ${formatClock(sky.moonrise)}, 방위 ${Math.round(moon.azimuth)}°.`,
        });
      }
    }
    const noon = new Date(sky.dayStart.getTime() + 12 * 60 * 60 * 1000);
    const showers = showersOn(noon);
    if (showers.length > 0 && sky.blueEveningEnd) {
      const start = sky.blueEveningEnd;
      const end = sky.blueMorningStart
        ? new Date(sky.blueMorningStart.getTime() + 24 * 60 * 60 * 1000)
        : new Date(start.getTime() + 5 * 60 * 60 * 1000);
      facts.push({
        id: `meteor-${dateKey}-${showers[0].name}`,
        label: showers[0].name,
        startIso: start.toISOString(),
        endIso: end.toISOString(),
        body: 'meteor',
        azimuth: null,
        altitude: null,
        note: `${showers.map((item) => item.name).join('·')} 활동 기간. 달이 어두울수록 유리.`,
      });
    }
  }
  if (ridge.note) {
    facts.push({
      id: 'ridge-context',
      label: '능선·지형',
      startIso: now.toISOString(),
      endIso: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      body: 'ridge',
      azimuth: ridge.bearing,
      altitude: ridge.altitudeDeg,
      note: ridge.note,
    });
  }
  return facts.filter((fact) => new Date(fact.endIso).getTime() >= now.getTime());
}

interface RidgeProbe {
  note: string | null;
  bearing: number | null;
  altitudeDeg: number | null;
  sunriseBlock: string | null;
  sunsetBlock: string | null;
}

async function probeRidge(lat: number, lng: number, now: Date, signal: AbortSignal): Promise<RidgeProbe> {
  const sky = getDaySky(lat, lng, 0, 0, now);
  const sunRise = sky.sunrise ? skyPosition('sun', sky.sunrise, lat, lng, 0) : null;
  const sunSet = sky.sunset ? skyPosition('sun', sky.sunset, lat, lng, 0) : null;
  const bearings = [sunRise?.azimuth, sunSet?.azimuth, 0, 90, 180, 270].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  );
  const samples: { lat: number; lng: number; distanceM: number; bearing: number }[] = [];
  samples.push({ lat, lng, distanceM: 0, bearing: 0 });
  for (const bearing of bearings) {
    for (const distanceM of [400, 900, 1600, 2500]) {
      const point = pointFromBearing(lat, lng, bearing, distanceM);
      samples.push({ ...point, distanceM, bearing });
    }
  }
  const terrain = await readTerrain(samples, signal);
  if (!terrain.ok || terrain.elevations.every((item) => item === null)) {
    return {
      note: terrain.note,
      bearing: null,
      altitudeDeg: null,
      sunriseBlock: null,
      sunsetBlock: null,
    };
  }
  const camera = terrain.elevations[0];
  if (camera === null) {
    return { note: terrain.note, bearing: null, altitudeDeg: null, sunriseBlock: null, sunsetBlock: null };
  }
  let best: { bearing: number; distanceM: number; elevationM: number; alt: number } | null = null;
  for (let index = 1; index < samples.length; index += 1) {
    const elevation = terrain.elevations[index];
    if (elevation === null) continue;
    const sample = samples[index];
    const alt = Math.atan2(elevation - camera, sample.distanceM) * (180 / Math.PI);
    if (!best || alt > best.alt) {
      best = { bearing: sample.bearing, distanceM: sample.distanceM, elevationM: elevation, alt };
    }
  }
  if (!best || best.alt < 1.5) {
    return {
      note: '맵박스 지형상 일출·일몰 방향에 뚜렷한 높은 능선은 확인되지 않았습니다.',
      bearing: best?.bearing ?? null,
      altitudeDeg: best ? Math.round(best.alt * 10) / 10 : null,
      sunriseBlock: null,
      sunsetBlock: null,
    };
  }
  const note = `맵박스 지형: 방위 ${Math.round(best.bearing)}° 약 ${Math.round(best.distanceM)}m 앞에 지면이 카메라보다 높아 보입니다(고도각 약 ${best.alt.toFixed(1)}°).`;
  const sunriseBlock =
    sunRise && angleNear(best.bearing, sunRise.azimuth, 25)
      ? `일출 방위 쪽에 높은 지면(고도각 ${best.alt.toFixed(1)}°)이 있어 해가 늦게 보일 수 있습니다.`
      : null;
  const sunsetBlock =
    sunSet && angleNear(best.bearing, sunSet.azimuth, 25)
      ? `일몰 방위 쪽에 높은 지면(고도각 ${best.alt.toFixed(1)}°)이 있어 해가 일찍 가려질 수 있습니다.`
      : null;
  return {
    note,
    bearing: Math.round(best.bearing),
    altitudeDeg: Math.round(best.alt * 10) / 10,
    sunriseBlock,
    sunsetBlock,
  };
}

function angleNear(a: number, b: number, limit: number): boolean {
  const d = Math.abs(((a - b + 540) % 360) - 180);
  return d <= limit;
}

function slotFromFact(fact: ScheduleFact, placeName: string, why: string): ScheduleSlot {
  return {
    id: fact.id,
    title: `${placeName} · ${fact.label}`,
    start: new Date(fact.startIso),
    end: new Date(fact.endIso),
    why,
    factId: fact.id,
  };
}

function emptyResult(
  point: ShootPoint,
  status: AiConnection,
  ridgeNote: string | null,
  billingNote: string | null,
): PlaceScheduleResult {
  return {
    pointId: point.id,
    placeName: point.name,
    lat: point.lat,
    lng: point.lng,
    status,
    billingNote,
    aiCharged: false,
    ridgeNote,
    facts: [],
    slots: [],
    builtAt: new Date().toISOString(),
  };
}

/** .ics 한 파일(여러 일정)입니다. Asia/Seoul 로컬 시각으로 적습니다. */
export function buildIcs(schedule: PlaceScheduleResult): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//여기야여기//place-schedule//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const slot of schedule.slots) {
    const stamp = icsStamp(new Date(schedule.builtAt));
    lines.push(
      'BEGIN:VEVENT',
      `UID:${slot.id}-${schedule.pointId}@photo-hint`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Seoul:${icsLocal(slot.start)}`,
      `DTEND;TZID=Asia/Seoul:${icsLocal(slot.end)}`,
      `SUMMARY:${escapeIcs(`${schedule.placeName} · ${slot.title}`)}`,
      `DESCRIPTION:${escapeIcs(`${slot.why}\\n좌표 ${schedule.lat.toFixed(5)}, ${schedule.lng.toFixed(5)}`)}`,
      `LOCATION:${escapeIcs(`${schedule.lat.toFixed(5)}, ${schedule.lng.toFixed(5)}`)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/** 첫 일정용 구글 캘린더 템플릿 링크입니다. */
export function googleCalendarUrl(schedule: PlaceScheduleResult, slot: ScheduleSlot): string {
  const text = encodeURIComponent(`${schedule.placeName} · ${slot.title}`);
  const details = encodeURIComponent(`${slot.why}\n좌표 ${schedule.lat.toFixed(5)}, ${schedule.lng.toFixed(5)}`);
  const location = encodeURIComponent(`${schedule.lat},${schedule.lng}`);
  const dates = `${icsLocal(slot.start)}/${icsLocal(slot.end)}`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${text}&dates=${dates}&details=${details}&location=${location}&ctz=Asia%2FSeoul`;
}

/** 브라우저에서 .ics를 받아 캘린더 앱이 열리게 합니다. */
export function downloadIcs(schedule: PlaceScheduleResult): void {
  const blob = new Blob([buildIcs(schedule)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${sanitizeFile(schedule.placeName)}-촬영일정.ics`;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function rememberSchedule(schedule: PlaceScheduleResult): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    map[schedule.pointId] = {
      ...schedule,
      slots: schedule.slots.map((slot) => ({
        ...slot,
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
      })),
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    // 저장 실패해도 일정 화면은 그대로 둡니다.
  }
}

export function loadSchedule(pointId: string): PlaceScheduleResult | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, unknown>;
    const row = map[pointId];
    if (!row || typeof row !== 'object') return null;
    const parsed = row as PlaceScheduleResult & { slots: Array<ScheduleSlot & { start: string | Date; end: string | Date }> };
    return {
      ...parsed,
      slots: (parsed.slots ?? []).map((slot) => ({
        ...slot,
        start: new Date(slot.start),
        end: new Date(slot.end),
      })),
    };
  } catch {
    return null;
  }
}

export function formatSlotWhen(slot: ScheduleSlot): string {
  return `${formatSeoulClock(slot.start)}–${formatClock(slot.end)}`;
}

function icsLocal(date: Date): string {
  const parts = seoulParts(date);
  return `${parts.year}${pad(parts.month)}${pad(parts.day)}T${pad(parts.hour)}${pad(parts.minute)}00`;
}

function icsStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcs(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function sanitizeFile(value: string): string {
  return value.replace(/[^\w가-힣-]+/g, '_').slice(0, 40) || 'place';
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
