import { useEffect, useState } from 'react';
import { GEMINI_UNCONNECTED } from './ai-brief';
import {
  buildPlaceSchedule,
  downloadIcs,
  formatSlotWhen,
  googleCalendarUrl,
  loadSchedule,
  type PlaceScheduleResult,
} from './place-schedule';
import type { ShootPoint } from './shoot-points';

/** 내 자리 저장·갱신 뒤 촬영 일정과 캘린더 추가 버튼을 보여 줍니다. */
export function PlaceSchedule({
  point,
  requestToken,
}: {
  point: ShootPoint | null;
  /** 저장할 때마다 올려서 다시 분석합니다. */
  requestToken: number;
}) {
  const [schedule, setSchedule] = useState<PlaceScheduleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [calendarNote, setCalendarNote] = useState<string | null>(null);

  useEffect(() => {
    if (!point) {
      setSchedule(null);
      return;
    }
    const cached = loadSchedule(point.id);
    if (cached && requestToken === 0) {
      setSchedule(cached);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    setCalendarNote(null);
    void buildPlaceSchedule(point, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setSchedule(result);
      setBusy(false);
    });
    return () => controller.abort();
  }, [point, requestToken]);

  if (!point) return null;

  function addToCalendar() {
    if (!schedule || schedule.slots.length === 0) return;
    downloadIcs(schedule);
    setCalendarNote('일정 파일(.ics)을 받았습니다. 아이폰·아이패드·맥·구글 캘린더에서 열면 추가됩니다.');
  }

  return (
    <section className="book-card place-schedule" data-place-schedule={point.id} aria-labelledby="place-schedule-title">
      <p className="book-kicker">촬영 일정</p>
      <h3 id="place-schedule-title">{point.name}</h3>
      {busy && <p className="book-lead">해·달·별·능선을 이 좌표로 분석하는 중…</p>}
      {schedule && (
        <>
          <p className="book-spec" data-schedule-ai={schedule.status.state}>
            <span>인공지능</span>
            {schedule.status.state === 'missing' ? GEMINI_UNCONNECTED : schedule.status.detail}
          </p>
          {schedule.ridgeNote && (
            <p className="book-lead" data-ridge-note>
              {schedule.ridgeNote}
            </p>
          )}
          {schedule.slots.length === 0 && !busy && (
            <p className="book-lead">앞으로 2주 안에 고를 후보가 없습니다.</p>
          )}
          <ul className="schedule-slots">
            {schedule.slots.map((slot) => (
              <li key={slot.id} data-schedule-slot={slot.id}>
                <strong>{slot.title}</strong>
                <span className="book-spec">
                  <span>Asia/Seoul</span>
                  {formatSlotWhen(slot)}
                </span>
                <p className="book-lead">{slot.why}</p>
                <a
                  className="book-link"
                  href={googleCalendarUrl(schedule, slot)}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-calendar-google={slot.id}
                >
                  구글 캘린더에 이 일정만
                </a>
              </li>
            ))}
          </ul>
          {schedule.slots.length > 0 && (
            <div className="row-actions" data-calendar-actions>
              <button className="field-btn good" type="button" onClick={addToCalendar} data-calendar-ics>
                캘린더에 추가 (.ics)
              </button>
            </div>
          )}
          {calendarNote && (
            <p className="book-lead" data-calendar-note>
              {calendarNote}
            </p>
          )}
        </>
      )}
    </section>
  );
}
