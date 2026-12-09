import { bearingDegrees, distanceMeters } from './geo';
import type { SensorId } from './sightline';
import type { ShootPoint } from './shoot-points';

/** 내 자리에 같이 남기는 촬영 구도입니다. 좌표만 아니라 핀·센서·초점·높이를 복원합니다. */
export interface ShootPin {
  lat: number;
  lng: number;
  name?: string | null;
}

export interface ShootComposition {
  photographer?: ShootPin | null;
  subject?: ShootPin | null;
  ridge?: ShootPin | null;
  sensorId?: SensorId;
  frames?: number[];
  subjectKind?: 'person' | 'object';
  subjectHeightM?: number;
  subjectWidthM?: number;
  cameraHeightM?: number;
  dateStr?: string;
  minutes?: number;
}

/** 인스펙터에서 올라오는 구도 조작 값입니다. 핀 좌표는 App이 붙입니다. */
export interface SightComposeDraft {
  sensorId: SensorId;
  frames: number[];
  subjectKind: 'person' | 'object';
  subjectHeightM: number;
  subjectWidthM: number;
  cameraHeightM: number;
  dateStr: string;
  minutes: number;
}

const SENSOR_IDS: ReadonlySet<string> = new Set(['full', 'apsc', 'canon', 'm43', 'inch']);

export function parseComposition(value: unknown): ShootComposition | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const composition: ShootComposition = {};
  const photographer = parsePin(raw.photographer);
  const subject = parsePin(raw.subject);
  const ridge = parsePin(raw.ridge);
  if (photographer !== undefined) composition.photographer = photographer;
  if (subject !== undefined) composition.subject = subject;
  if (ridge !== undefined) composition.ridge = ridge;
  if (typeof raw.sensorId === 'string' && SENSOR_IDS.has(raw.sensorId)) {
    composition.sensorId = raw.sensorId as SensorId;
  }
  if (Array.isArray(raw.frames)) {
    const frames = raw.frames.filter((item): item is number => typeof item === 'number' && Number.isFinite(item) && item > 0);
    if (frames.length > 0) composition.frames = frames;
  }
  if (raw.subjectKind === 'person' || raw.subjectKind === 'object') composition.subjectKind = raw.subjectKind;
  const height = positiveNumber(raw.subjectHeightM);
  if (height !== undefined) composition.subjectHeightM = height;
  const width = positiveNumber(raw.subjectWidthM);
  if (width !== undefined) composition.subjectWidthM = width;
  const camera = positiveNumber(raw.cameraHeightM);
  if (camera !== undefined) composition.cameraHeightM = camera;
  if (typeof raw.dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateStr)) composition.dateStr = raw.dateStr;
  if (typeof raw.minutes === 'number' && Number.isFinite(raw.minutes) && raw.minutes >= 0 && raw.minutes < 1440) {
    composition.minutes = Math.round(raw.minutes);
  }
  return Object.keys(composition).length > 0 ? composition : undefined;
}

/** AI·화면용으로 구도 의도를 한글로 짧게 적습니다. */
export function describeCompositionIntent(point: ShootPoint): string | null {
  const composition = point.composition;
  if (!composition) return null;
  const lines: string[] = [];
  const photographer = composition.photographer;
  const subject = composition.subject;
  if (photographer && subject) {
    const meters = distanceMeters(photographer.lat, photographer.lng, subject.lat, subject.lng);
    const bearing = bearingDegrees(photographer.lat, photographer.lng, subject.lat, subject.lng);
    const distance = meters < 950 ? `${Math.round(meters)}m` : `${(meters / 1000).toFixed(2)}km`;
    lines.push(`작가→피사체 거리 ${distance}, 시선 방위 약 ${bearing.toFixed(0)}°.`);
    if (meters < 25) lines.push('가까운 인물·디테일 구도로 보입니다.');
    else if (meters < 120) lines.push('중거리 인물·풍경 혼합 구도로 보입니다.');
    else if (meters < 800) lines.push('풍경·피사체 정렬 구도로 보입니다.');
    else lines.push('먼 거리 망원·랜드마크 구도로 보입니다.');
  } else if (photographer) {
    lines.push('작가 핀만 잡혀 있습니다. 시선 방향은 아직 없습니다.');
  } else if (subject) {
    lines.push('피사체 핀만 잡혀 있습니다. 촬영 자리는 아직 없습니다.');
  }
  if (composition.sensorId) {
    lines.push(`센서 ${sensorLabel(composition.sensorId)}.`);
  }
  if (composition.frames && composition.frames.length > 0) {
    const sorted = [...composition.frames].sort((a, b) => a - b);
    lines.push(`초점 ${sorted.join('/')}mm.`);
    const widest = sorted[0];
    if (widest <= 28) lines.push('넓은 화각으로 환경·하늘 비중을 크게 잡은 의도로 보입니다.');
    else if (widest >= 135) lines.push('망원으로 피사체를 압축·분리하려는 의도로 보입니다.');
    else lines.push('표준~준망원으로 피사체 중심으로 잡은 의도로 보입니다.');
  }
  if (composition.subjectKind === 'person') {
    lines.push(`사람 피사체(키 ${composition.subjectHeightM ?? 1.7}m).`);
  } else if (composition.subjectKind === 'object') {
    lines.push(
      `사물 피사체(높이 ${composition.subjectHeightM ?? 1}m` +
        (composition.subjectWidthM ? ` · 가로 ${composition.subjectWidthM}m` : '') +
        ').',
    );
  }
  if (composition.cameraHeightM) lines.push(`촬영 높이 ${composition.cameraHeightM}m.`);
  return lines.length > 0 ? lines.join(' ') : null;
}

function parsePin(value: unknown): ShootPin | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const pin = value as Record<string, unknown>;
  const lat = Number(pin.lat);
  const lng = Number(pin.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  const next: ShootPin = { lat, lng };
  if (typeof pin.name === 'string') next.name = pin.name;
  else if (pin.name === null) next.name = null;
  return next;
}

function positiveNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 500) return undefined;
  return value;
}

function sensorLabel(id: SensorId): string {
  switch (id) {
    case 'full':
      return '풀프레임';
    case 'apsc':
      return 'APS-C';
    case 'canon':
      return '캐논 APS-C';
    case 'm43':
      return '마이크로포서드';
    case 'inch':
      return '1인치';
    default:
      return id;
  }
}
