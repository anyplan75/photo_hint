import { useEffect, useMemo, useState } from 'react';
import {
  eventKindLabel,
  lightBandsForDay,
  upcomingEvents,
  type ShootEvent,
  type ShootEventKind,
} from './events';
import { askPermission, notifyOnce, readPermission } from './notify';
import type { ShootPoint } from './shoot-points';
import { ALERT_LEAD_MS } from './time';

const ALERT_KINDS = new Set<ShootEventKind>([
  'supermoon',
  'blue-moon',
  'blood-moon',
  'lunar-eclipse',
  'solar-eclipse',
  'full-moon',
  'new-moon',
  'quarter-moon',
  'solstice',
  'equinox',
  'sunrise-extreme',
  'sunset-extreme',
  'meteor',
  'conjunction',
  'galactic-center',
]);

/** 다가올 하늘·빛 이벤트를 목록과 상세로 보여 줍니다. */
export function EventsPanel({
  now,
  saved,
  onOpenMap,
}: {
  now: Date;
  saved: ShootPoint[];
  onOpenMap: (place: { name: string; lat: number; lng: number }) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [alertNote, setAlertNote] = useState<string | null>(null);
  const events = useMemo(() => upcomingEvents(now, saved), [now, saved]);
  const selected = events.find((event) => event.id === selectedId) ?? null;
  const dayBands = useMemo(
    () => (selected ? lightBandsForDay(selected.at, saved) : []),
    [selected, saved],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (readPermission() !== 'granted') return;
      for (const event of events) {
        if (!ALERT_KINDS.has(event.kind)) continue;
        const lead = event.windowStart.getTime() - ALERT_LEAD_MS;
        if (now.getTime() < lead || now.getTime() > event.windowEnd.getTime()) continue;
        if (cancelled) return;
        await notifyOnce(
          `event-${event.id}`,
          event.name,
          `${event.whenLabel} · ${event.places[0]?.name ?? '제주'} · ${event.why}`,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [events, now]);

  async function enableAlerts() {
    const result = await askPermission();
    if (result === 'granted') setAlertNote('중요 달·해 이벤트 시작 30분 전에 알림을 보냅니다.');
    else if (result === 'denied') setAlertNote('알림이 거절되었습니다. 브라우저 설정에서 다시 켤 수 있습니다.');
    else setAlertNote('이 환경에서는 알림을 쓸 수 없습니다.');
  }

  if (selected) {
    return (
      <section className="book events-panel" data-events-detail aria-labelledby="event-detail-title">
        <button className="field-btn" type="button" onClick={() => setSelectedId(null)}>
          목록으로
        </button>
        <p className="book-kicker">{eventKindLabel(selected.kind)}</p>
        <h2 id="event-detail-title">{selected.name}</h2>
        <p className="book-spec">
          <span>시각 (Asia/Seoul)</span>
          {selected.whenLabel}
        </p>
        <p className="book-spec">
          <span>추천 시간 창</span>
          {selected.windowLabel}
        </p>
        <p className="book-lead">{selected.why}</p>
        <h3>추천 자리</h3>
        {selected.places.map((place) => (
          <article key={`${place.source}-${place.name}`} className="book-card" data-event-place={place.name}>
            <h3>{place.name}</h3>
            <p className="book-spec">
              <span>{place.source === 'saved' ? '내 자리' : '제주 OSM'}</span>
              {place.lat.toFixed(5)}, {place.lng.toFixed(5)}
            </p>
            <p className="book-lead">{place.reason}</p>
            <button className="field-btn good" type="button" onClick={() => onOpenMap(place)}>
              지도에서 보기
            </button>
          </article>
        ))}
        {dayBands.length > 0 && (
          <>
            <h3>이 날의 골든·블루아워</h3>
            {dayBands.map((band) => (
              <article key={band.id} className="book-card" data-event-band={band.kind}>
                <p className="book-kicker">{eventKindLabel(band.kind)}</p>
                <h3>{band.name}</h3>
                <p className="book-spec">
                  <span>시간 창</span>
                  {band.windowLabel}
                </p>
                <p className="book-lead">{band.why}</p>
              </article>
            ))}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="book events-panel" data-events-list aria-labelledby="events-title">
      <h2 id="events-title">이벤트</h2>
      <p className="book-lead">
        제주 기준으로 앞으로 다가올 달·해·별·유성·행성 사건입니다. 시각은 Asia/Seoul이고, 자리는 앱에 있는 제주 OSM
        목록과 계정에 저장한 자리입니다. 물때·안개는 실시간 자료가 없어 넣지 않았습니다.
      </p>
      <div className="row-actions">
        <button className="field-btn sea" type="button" onClick={() => void enableAlerts()}>
          중요 이벤트 알림
        </button>
      </div>
      {alertNote && <p className="book-lead">{alertNote}</p>}
      {events.length === 0 && <p className="book-lead">앞으로 120일 안에 올릴 사건이 없습니다.</p>}
      {events.map((event) => (
        <EventCard key={event.id} event={event} onOpen={() => setSelectedId(event.id)} />
      ))}
    </section>
  );
}

function EventCard({ event, onOpen }: { event: ShootEvent; onOpen: () => void }) {
  return (
    <article className="book-card" data-event={event.id} data-event-kind={event.kind}>
      <p className="book-kicker">{eventKindLabel(event.kind)}</p>
      <h3>{event.name}</h3>
      <p className="book-spec">
        <span>시각 (Asia/Seoul)</span>
        {event.whenLabel}
      </p>
      <p className="book-spec">
        <span>시간 창</span>
        {event.windowLabel}
      </p>
      <p className="book-lead">{event.why}</p>
      <p className="book-spec">
        <span>추천 자리</span>
        {event.places.map((place) => place.name).join(' · ')}
      </p>
      <button className="field-btn good" type="button" onClick={onOpen}>
        자세히
      </button>
    </article>
  );
}
