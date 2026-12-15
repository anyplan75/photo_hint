import { useEffect, useState } from 'react';
import { GEMINI_UNCONNECTED, hasGeminiKey } from './ai-brief';
import { ANALYSIS_POINT_COST, PRICE_LABEL, useAiPoints } from './ai-points';
import {
  buildPlaceSchedule,
  downloadIcs,
  formatSlotWhen,
  googleCalendarUrl,
  loadSchedule,
  type PlaceScheduleResult,
} from './place-schedule';
import { describeCompositionIntent } from './shoot-composition';
import type { ShootPoint } from './shoot-points';

/** 내 자리 저장·갱신 뒤 촬영 일정과 캘린더 추가 버튼을 보여 줍니다. */
export function PlaceSchedule({
  point,
  requestToken,
  uid = null,
}: {
  point: ShootPoint | null;
  /** 저장할 때마다 올려서 다시 분석합니다. */
  requestToken: number;
  /** 로그인 사용자 아이디. 없으면 AI 분석(유료)을 막습니다. */
  uid?: string | null;
}) {
  const [schedule, setSchedule] = useState<PlaceScheduleResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const intent = point ? describeCompositionIntent(point) : null;
  const points = useAiPoints(uid);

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

    void (async () => {
      try {
        let aiAccess: { allow: true } | { allow: false; detail: string } | undefined;
        if (!hasGeminiKey()) {
          aiAccess = undefined;
        } else if (!uid) {
          aiAccess = {
            allow: false,
            detail: `AI 일정 분석은 로그인과 포인트가 필요합니다. ${PRICE_LABEL}.`,
          };
        } else {
          // 포인트 차감·환급은 서버 analyzePlaceSchedule이 원자적으로 처리합니다.
          aiAccess = { allow: true };
        }

        const result = await buildPlaceSchedule(point, controller.signal, { aiAccess });
        if (controller.signal.aborted) return;
        setSchedule(result);
        setBusy(false);
      } catch {
        if (!controller.signal.aborted) {
          setBusy(false);
        }
      }
    })();

    return () => controller.abort();
  }, [point, requestToken, uid]);

  if (!point) return null;

  function addToCalendar() {
    if (!schedule || schedule.slots.length === 0) return;
    downloadIcs(schedule);
    setCalendarNote('일정 파일(.ics)을 받았습니다. 아이폰·아이패드·맥·구글 캘린더에서 열면 추가됩니다.');
  }

  return (
    <section className="book-card place-schedule" data-place-schedule={point.id} aria-labelledby="place-schedule-title">
      <p className="book-kicker">AI 촬영 일정 브리핑</p>
      <h3 id="place-schedule-title">{point.name}</h3>
      {intent && (
        <p className="book-lead" data-composition-intent>
          구도 의도 · {intent}
        </p>
      )}
      <p className="book-spec" data-points-price>
        <span>분석 요금</span>
        {PRICE_LABEL}
      </p>
      {uid && points.balance !== null && (
        <p className="book-spec" data-points-balance={points.balance}>
          <span>내 포인트</span>
          {points.ready ? `${points.balance}포인트` : '확인 중…'}
        </p>
      )}
      {busy && <p className="book-lead">해·달·별·능선을 이 좌표로 분석하는 중…</p>}
      {schedule && (
        <>
          <p className="book-spec" data-schedule-ai={schedule.status.state}>
            <span>인공지능</span>
            {schedule.status.state === 'missing' ? GEMINI_UNCONNECTED : schedule.status.detail}
          </p>
          {schedule.billingNote && (
            <p className="book-lead" data-schedule-billing>
              {schedule.billingNote}
              {schedule.aiCharged ? ` (−${ANALYSIS_POINT_COST})` : ''}
            </p>
          )}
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
