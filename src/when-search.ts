import { Body, Illumination, MoonPhase } from 'astronomy-engine';
import { skyPosition } from './sky';

export type WhenBody = 'sun' | 'moon';

export type MoonShapeId = 'crescent' | 'first-quarter' | 'waxing-gibbous' | 'full' | 'waning-gibbous' | 'last-quarter' | 'old-crescent';

export interface MoonShape {
  id: MoonShapeId;
  label: string;
  /** 밝은 면 비율(%)의 허용 구간입니다. */
  minLit: number;
  maxLit: number;
  /** true는 차는 달(위상각 0~180°), false는 기우는 달, null은 둘 다입니다. */
  waxing: boolean | null;
}

/** 정확히 100% 일치 대신 실제로 그 모양으로 보이는 밝기 구간을 씁니다. */
export const MOON_SHAPES: readonly MoonShape[] = [
  { id: 'crescent', label: '초승달', minLit: 3, maxLit: 20, waxing: true },
  { id: 'first-quarter', label: '상현달', minLit: 45, maxLit: 55, waxing: true },
  { id: 'waxing-gibbous', label: '차오르는 달', minLit: 55, maxLit: 95, waxing: true },
  { id: 'full', label: '보름달', minLit: 95, maxLit: 100, waxing: null },
  { id: 'waning-gibbous', label: '기우는 달', minLit: 55, maxLit: 95, waxing: false },
  { id: 'last-quarter', label: '하현달', minLit: 45, maxLit: 55, waxing: false },
  { id: 'old-crescent', label: '그믐달', minLit: 3, maxLit: 20, waxing: false },
];

export const DEFAULT_TOLERANCE_DEG = 1.5;
export const COARSE_STEP_MIN = 20;
const FINE_STEP_MIN = 1;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export interface WhenQuery {
  body: WhenBody;
  moonShape?: MoonShapeId | null;
  lat: number;
  lng: number;
  elevationM: number;
  /** 북쪽 0°, 시계 방향 0~360°입니다. */
  azimuth: number;
  /** 수평선 0°, 머리 위 90°입니다. */
  altitude: number;
  toleranceDeg?: number;
  /** 탐색 기간(년)입니다. 앱이 멈추지 않게 1년 또는 2년만 씁니다. */
  years?: 1 | 2;
  from?: Date;
  limit?: number;
}

export interface WhenCandidate {
  /** 오차가 가장 작은 1분입니다. */
  peak: Date;
  /** 허용 오차 안에 드는 첫 1분과 마지막 1분입니다. */
  start: Date;
  end: Date;
  azimuth: number;
  altitude: number;
  azimuthError: number;
  altitudeError: number;
  litPercent: number | null;
  shapeLabel: string | null;
}

export interface WhenResult {
  candidates: WhenCandidate[];
  from: Date;
  until: Date;
  toleranceDeg: number;
  tookMs: number;
}

export function moonShape(id: MoonShapeId | null | undefined): MoonShape | null {
  return MOON_SHAPES.find((shape) => shape.id === id) ?? null;
}

/** 위상각과 밝기 비율이 그 모양 구간에 드는지 봅니다. */
export function moonMatchesShape(shape: MoonShape, litPercent: number, phaseDeg: number): boolean {
  if (litPercent < shape.minLit || litPercent > shape.maxLit) return false;
  if (shape.waxing === null) return true;
  const phase = ((phaseDeg % 360) + 360) % 360;
  return shape.waxing ? phase < 180 : phase >= 180;
}

export function moonLitPercent(date: Date): number {
  return Illumination(Body.Moon, date).phase_fraction * 100;
}

/** 두 방위의 차이를 -180~180°로 돌려 줍니다. */
export function azimuthDelta(actual: number, target: number): number {
  return ((((actual - target) % 360) + 540) % 360) - 180;
}

/**
 * 해·달이 그 방위·고도에 오는 가장 가까운 미래 시각을 찾습니다.
 * 1단계는 20분 간격으로 훑고, 가까운 칸만 2단계에서 1분 간격으로 다시 봅니다.
 */
export function findWhen(query: WhenQuery, onProgress?: (fraction: number) => void): WhenResult {
  const started = Date.now();
  const tolerance = clamp(query.toleranceDeg ?? DEFAULT_TOLERANCE_DEG, 0.2, 10);
  const from = new Date(Math.floor((query.from ?? new Date()).getTime() / MINUTE) * MINUTE);
  const until = new Date(from.getTime() + (query.years ?? 1) * 365 * DAY);
  const limit = Math.max(1, Math.min(3, query.limit ?? 3));
  const targetAz = ((query.azimuth % 360) + 360) % 360;
  const targetAlt = clamp(query.altitude, -2, 90);
  const shape = query.body === 'moon' ? moonShape(query.moonShape) : null;
  const coarseMs = COARSE_STEP_MIN * MINUTE;
  // 20분 동안 해·달은 고도로 최대 약 5°, 방위로는 남중 근처에서 훨씬 크게 움직입니다.
  const altGate = tolerance + 6;
  const azGate = targetAlt > 60 ? 180 : tolerance + 25;
  const span = until.getTime() - from.getTime();

  const passes: Array<{ minutes: WhenCandidate[] }> = [];
  let open: { minutes: WhenCandidate[]; last: number } | null = null;
  let fineDoneUntil = from.getTime() - MINUTE;
  const shapeCache = new Map<number, boolean>();
  let step = 0;

  const shapeOk = (time: number): boolean => {
    if (!shape) return true;
    const slot = Math.floor(time / (6 * 60 * MINUTE));
    const cached = shapeCache.get(slot);
    if (cached !== undefined) return cached;
    const sample = new Date(slot * 6 * 60 * MINUTE + 3 * 60 * MINUTE);
    const ok = moonMatchesShape(shape, moonLitPercent(sample), MoonPhase(sample));
    shapeCache.set(slot, ok);
    return ok;
  };

  for (let time = from.getTime(); time <= until.getTime(); time += coarseMs) {
    step += 1;
    if (onProgress && step % 600 === 0) onProgress((time - from.getTime()) / span);
    if (open && open.last < time - coarseMs) {
      passes.push(open);
      open = null;
      if (passes.length >= limit) break;
    }
    if (!shapeOk(time)) continue;
    const coarse = skyPosition(query.body, new Date(time), query.lat, query.lng, query.elevationM);
    if (Math.abs(coarse.altitude - targetAlt) > altGate) continue;
    if (Math.abs(azimuthDelta(coarse.azimuth, targetAz)) > azGate) continue;

    const fineStart = Math.max(time - coarseMs, fineDoneUntil + MINUTE, from.getTime());
    const fineEnd = Math.min(time + coarseMs, until.getTime());
    for (let minute = fineStart; minute <= fineEnd; minute += FINE_STEP_MIN * MINUTE) {
      const at = new Date(minute);
      const pos = skyPosition(query.body, at, query.lat, query.lng, query.elevationM);
      const azErr = azimuthDelta(pos.azimuth, targetAz);
      const altErr = pos.altitude - targetAlt;
      if (Math.abs(azErr) > tolerance || Math.abs(altErr) > tolerance) continue;
      const hit: WhenCandidate = {
        peak: at,
        start: at,
        end: at,
        azimuth: pos.azimuth,
        altitude: pos.altitude,
        azimuthError: azErr,
        altitudeError: altErr,
        litPercent: query.body === 'moon' ? moonLitPercent(at) : null,
        shapeLabel: shape?.label ?? null,
      };
      if (open && minute - open.last > 10 * MINUTE) {
        passes.push(open);
        open = null;
      }
      if (!open) open = { minutes: [], last: minute };
      open.minutes.push(hit);
      open.last = minute;
    }
    fineDoneUntil = Math.max(fineDoneUntil, fineEnd);
    if (passes.length >= limit) break;
  }
  if (open && passes.length < limit) passes.push(open);
  onProgress?.(1);

  const candidates = passes.slice(0, limit).map((pass) => {
    const best = pass.minutes.reduce((keep, item) => (score(item) < score(keep) ? item : keep));
    return { ...best, start: pass.minutes[0].peak, end: pass.minutes[pass.minutes.length - 1].peak };
  });
  return { candidates, from, until, toleranceDeg: tolerance, tookMs: Date.now() - started };
}

function score(item: WhenCandidate): number {
  return Math.hypot(item.azimuthError, item.altitudeError);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
