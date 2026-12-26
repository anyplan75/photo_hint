import { seoulParts } from './time';

/** 일정 파일(.ics) 한 건입니다. 시각은 Asia/Seoul 로컬로 적습니다. */
export interface IcsEvent {
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  description: string;
  location: string;
  /** 시작 몇 분 전에 알릴지입니다. 비우면 알림이 없습니다. */
  alarmMinutes?: number[];
}

export function buildIcsCalendar(events: IcsEvent[], prodId: string, stampAt = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//여기야여기//${prodId}//KO`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const stamp = icsStamp(stampAt);
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Seoul:${icsLocal(event.start)}`,
      `DTEND;TZID=Asia/Seoul:${icsLocal(event.end)}`,
      `SUMMARY:${escapeIcs(event.summary)}`,
      `DESCRIPTION:${escapeIcs(event.description)}`,
      `LOCATION:${escapeIcs(event.location)}`,
    );
    for (const minutes of event.alarmMinutes ?? []) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcs(event.summary)}`, `TRIGGER:${alarmTrigger(minutes)}`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/** 브라우저에서 .ics를 내려받아 달력 앱이 열리게 합니다. */
export function downloadTextFile(text: string, fileName: string, mime = 'text/calendar;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 구글 캘린더 템플릿 링크입니다. 알림 시점은 링크로 넘길 수 없습니다. */
export function googleCalendarLink(args: { text: string; details: string; location: string; start: Date; end: Date }): string {
  const text = encodeURIComponent(args.text);
  const details = encodeURIComponent(args.details);
  const location = encodeURIComponent(args.location);
  const dates = `${icsLocal(args.start)}/${icsLocal(args.end)}`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${text}&dates=${dates}&details=${details}&location=${location}&ctz=Asia%2FSeoul`;
}

export function alarmTrigger(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total > 0 && total % 1440 === 0) return `-P${total / 1440}D`;
  if (total > 0 && total % 60 === 0) return `-PT${total / 60}H`;
  return `-PT${total}M`;
}

export function icsLocal(date: Date): string {
  const parts = seoulParts(date);
  return `${parts.year}${pad(parts.month)}${pad(parts.day)}T${pad(parts.hour)}${pad(parts.minute)}00`;
}

export function icsStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function escapeIcs(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

export function sanitizeFile(value: string, fallback = 'place'): string {
  return value.replace(/[^\w가-힣-]+/g, '_').slice(0, 40) || fallback;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
