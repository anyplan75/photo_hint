import { buildIcsCalendar, downloadTextFile, googleCalendarLink, sanitizeFile } from './ics';
import { canUseWhenTools, nativeOpenIcs, nativeSaveEvent } from './plugins/when-tools';
import { formatSeoulClock } from './time';
import type { WhenCandidate } from './when-search';
import type { WhenTips } from './when-tips';

export const ALARM_CHOICES = [
  { minutes: 1440, label: '1일 전' },
  { minutes: 120, label: '2시간 전' },
  { minutes: 30, label: '30분 전' },
] as const;

const MIN_EVENT_MS = 15 * 60 * 1000;

export interface WhenCalendarInput {
  targetLabel: string;
  candidate: WhenCandidate;
  lat: number;
  lng: number;
  azimuth: number;
  altitude: number;
  toleranceDeg: number;
  tips: WhenTips;
  alarmMinutes: number[];
}

export interface WhenCalendarEvent {
  title: string;
  start: Date;
  end: Date;
  notes: string;
  location: string;
  lat: number;
  lng: number;
  alarmMinutes: number[];
}

/** 제목은 `[촬영] 대상 구도`, 메모에는 좌표·방위·고도·팁을 넣습니다. 허용 구간이 짧으면 15분으로 늘립니다. */
export function whenCalendarEvent(input: WhenCalendarInput): WhenCalendarEvent {
  const { candidate } = input;
  let start = candidate.start;
  let end = new Date(candidate.end.getTime() + 60 * 1000);
  if (end.getTime() - start.getTime() < MIN_EVENT_MS) {
    const middle = candidate.peak.getTime();
    start = new Date(middle - MIN_EVENT_MS / 2);
    end = new Date(middle + MIN_EVENT_MS / 2);
  }
  const location = `${input.lat.toFixed(5)}, ${input.lng.toFixed(5)}`;
  const notes = [
    `위치 ${location}`,
    `방위각 ${input.azimuth.toFixed(1)}° · 고도각 ${input.altitude.toFixed(1)}° (허용 ±${input.toleranceDeg.toFixed(1)}°)`,
    `가장 잘 맞는 시각 ${formatSeoulClock(candidate.peak)} · 오차 방위 ${signed(candidate.azimuthError)} · 고도 ${signed(candidate.altitudeError)}`,
    candidate.litPercent === null ? '' : `달 밝기 ${candidate.litPercent.toFixed(0)}%${candidate.shapeLabel ? ` (${candidate.shapeLabel})` : ''}`,
    '',
    `[빛] ${input.tips.light.join(' ')}`,
    `[장비] ${input.tips.setup.join(' ')}`,
    `[현장] ${input.tips.field.join(' ')}`,
  ]
    .filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== ''))
    .join('\n');
  return {
    title: `[촬영] ${input.targetLabel} 구도`,
    start,
    end,
    notes,
    location,
    lat: input.lat,
    lng: input.lng,
    alarmMinutes: [...input.alarmMinutes].sort((a, b) => b - a),
  };
}

export function whenIcs(event: WhenCalendarEvent): string {
  return buildIcsCalendar(
    [
      {
        uid: `when-${event.start.getTime()}-${event.lat.toFixed(4)}-${event.lng.toFixed(4)}@photo-hint`,
        start: event.start,
        end: event.end,
        summary: event.title,
        description: event.notes,
        location: event.location,
        alarmMinutes: event.alarmMinutes,
      },
    ],
    'when',
  );
}

export function whenIcsFileName(event: WhenCalendarEvent): string {
  return `${sanitizeFile(event.title.replace(/[[\]]/g, ''), 'when')}.ics`;
}

export function whenGoogleLink(event: WhenCalendarEvent): string {
  return googleCalendarLink({ text: event.title, details: event.notes, location: `${event.lat},${event.lng}`, start: event.start, end: event.end });
}

export type CalendarOutcome = { kind: 'native' | 'ics'; note: string };

/** 기기 달력에 직접 넣고, 권한 거부·웹·구버전 앱이면 .ics를 열거나 내려받습니다. */
export async function saveWhenToCalendar(event: WhenCalendarEvent): Promise<CalendarOutcome> {
  if (canUseWhenTools()) {
    try {
      const result = await nativeSaveEvent({
        title: event.title,
        startMs: event.start.getTime(),
        endMs: event.end.getTime(),
        notes: event.notes,
        location: event.location,
        lat: event.lat,
        lng: event.lng,
        alarmMinutes: event.alarmMinutes,
      });
      if (result.saved) return { kind: 'native', note: '기기 달력에 저장했습니다. 알림도 함께 넣었습니다.' };
      const opened = await nativeOpenIcs(whenIcs(event), whenIcsFileName(event)).catch(() => ({ opened: false }));
      const why = result.reason === 'denied' ? '달력 권한이 없어' : '달력에 바로 넣지 못해';
      if (opened.opened) return { kind: 'ics', note: `${why} 일정 파일(.ics)을 열었습니다. 「모두 추가」를 누르세요.` };
    } catch {
      // 네이티브 호출이 실패하면 아래 .ics 내려받기로 갑니다.
    }
  }
  downloadTextFile(whenIcs(event), whenIcsFileName(event));
  return { kind: 'ics', note: '일정 파일(.ics)을 받았습니다. 파일을 열면 달력 앱에 알림과 함께 추가됩니다.' };
}

export function downloadWhenIcs(event: WhenCalendarEvent): void {
  downloadTextFile(whenIcs(event), whenIcsFileName(event));
}

function signed(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°`;
}
