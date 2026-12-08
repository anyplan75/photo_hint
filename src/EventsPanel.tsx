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
import { getDaySky } from './sky';
import { ALERT_LEAD_MS, formatClock, seoulDateString, seoulParts } from './time';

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

type EventFilter = '전체' | '골든·블루아워' | '달·은하수' | '유성우';

const FILTER_KINDS: Record<Exclude<EventFilter, '전체'>, Set<ShootEventKind>> = {
  '골든·블루아워': new Set(['golden-hour', 'blue-hour', 'sunrise-extreme', 'sunset-extreme']),
  '달·은하수': new Set([
    'supermoon',
    'blue-moon',
    'blood-moon',
    'lunar-eclipse',
    'solar-eclipse',
    'full-moon',
    'new-moon',
    'quarter-moon',
    'galactic-center',
    'conjunction',
    'star-rise',
  ]),
  유성우: new Set(['meteor']),
};

/** 다가올 하늘·빛 이벤트를 타임라인과 그리드로 보여 줍니다. */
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
  const [alertOn, setAlertOn] = useState(() => readPermission() === 'granted');
  const [filter, setFilter] = useState<EventFilter>('전체');
  const events = useMemo(() => upcomingEvents(now, saved), [now, saved]);
  const selected = events.find((event) => event.id === selectedId) ?? null;
  const dayBands = useMemo(
    () => (selected ? lightBandsForDay(selected.at, saved) : lightBandsForDay(now, saved)),
    [selected, saved, now],
  );
  const sky = useMemo(() => getDaySky(33.390542, 126.556513, 50, 0, now), [now]);
  const filtered = useMemo(() => {
    if (filter === '전체') return events;
    const kinds = FILTER_KINDS[filter];
    return events.filter((event) => kinds.has(event.kind));
  }, [events, filter]);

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
    if (result === 'granted') {
      setAlertOn(true);
      setAlertNote('중요 달·해 이벤트 시작 30분 전에 알림을 보냅니다.');
    } else if (result === 'denied') {
      setAlertOn(false);
      setAlertNote('알림이 거절되었습니다. 브라우저 설정에서 다시 켤 수 있습니다.');
    } else {
      setAlertOn(false);
      setAlertNote('이 환경에서는 알림을 쓸 수 없습니다.');
    }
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

  const dateLabel = formatTimelineDate(now);

  return (
    <section className="book events-panel" data-events-list aria-labelledby="events-title">
      <header className="tab-head">
        <div>
          <h2 id="events-title">천문·빛 이벤트</h2>
          <p className="tab-sub">제주 기준 · Asia/Seoul</p>
        </div>
        <div className="tab-head-tools">
          <div className="filter-chips" role="group" aria-label="이벤트 필터">
            {(['전체', '골든·블루아워', '달·은하수', '유성우'] as EventFilter[]).map((item) => (
              <button
                key={item}
                type="button"
                className={filter === item ? 'chip on' : 'chip'}
                aria-pressed={filter === item}
                onClick={() => setFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <label className="alert-toggle">
            <span>중요 이벤트 알림</span>
            <button
              type="button"
              className={alertOn ? 'toggle on' : 'toggle'}
              aria-pressed={alertOn}
              onClick={() => void enableAlerts()}
            >
              <span className="toggle-knob" />
            </button>
          </label>
        </div>
      </header>
      {alertNote && <p className="book-lead">{alertNote}</p>}

      <article className="light-timeline" data-light-timeline={seoulDateString(now)}>
        <div className="light-timeline-head">
          <h3>오늘의 빛 타임라인 (24h)</h3>
          <span>{dateLabel}</span>
        </div>
        <div className="timeline-track" aria-hidden="true">
          <div className="timeline-arc" />
          {sky.sunrise && (
            <span className="tl-mark sun" style={{ left: pctOfDay(sky.sunrise, sky.dayStart) }}>
              일출 {formatClock(sky.sunrise)}
            </span>
          )}
          {sky.goldenEveningStart && sky.sunset && (
            <span
              className="tl-band golden"
              style={{
                left: pctOfDay(sky.goldenEveningStart, sky.dayStart),
                width: bandWidth(sky.goldenEveningStart, sky.sunset, sky.dayStart),
              }}
            >
              골든아워
            </span>
          )}
          {sky.sunset && sky.blueEveningEnd && (
            <span
              className="tl-band blue"
              style={{
                left: pctOfDay(sky.sunset, sky.dayStart),
                width: bandWidth(sky.sunset, sky.blueEveningEnd, sky.dayStart),
              }}
            >
              블루아워
            </span>
          )}
          {sky.sunset && (
            <span className="tl-mark dusk" style={{ left: pctOfDay(sky.sunset, sky.dayStart) }}>
              일몰 {formatClock(sky.sunset)}
            </span>
          )}
        </div>
        <div className="timeline-hours">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
      </article>

      {filtered.length === 0 && <p className="book-lead">앞으로 120일 안에 올릴 사건이 없습니다.</p>}
      <div className="events-grid">
        {filtered.map((event) => (
          <EventCard key={event.id} event={event} onOpen={() => setSelectedId(event.id)} onOpenMap={onOpenMap} />
        ))}
      </div>
    </section>
  );
}

function EventCard({
  event,
  onOpen,
  onOpenMap,
}: {
  event: ShootEvent;
  onOpen: () => void;
  onOpenMap: (place: { name: string; lat: number; lng: number }) => void;
}) {
  const first = event.places[0];
  return (
    <article className="event-card book-card" data-event={event.id} data-event-kind={event.kind}>
      <div className="event-card-top">
        <h3>{event.name}</h3>
        <span className="event-badge">{eventKindLabel(event.kind)}</span>
      </div>
      <p className="book-spec">
        <span>시간</span>
        {event.windowLabel}
      </p>
      <p className="book-lead tight">{event.why}</p>
      <div className="tag-row">
        {event.places.slice(0, 3).map((place) => (
          <button key={place.name} type="button" className="tag buttonish" onClick={() => onOpenMap(place)}>
            {place.name}
          </button>
        ))}
      </div>
      <div className="row-actions end">
        <button className="field-btn" type="button" onClick={onOpen}>
          자세히
        </button>
        {first && (
          <button className="field-btn gold-outline" type="button" onClick={() => onOpenMap(first)}>
            지도에서 보기
          </button>
        )}
      </div>
    </article>
  );
}

function pctOfDay(at: Date, dayStart: Date): string {
  const ms = at.getTime() - dayStart.getTime();
  const pct = Math.min(100, Math.max(0, (ms / (24 * 60 * 60 * 1000)) * 100));
  return `${pct}%`;
}

function bandWidth(start: Date, end: Date, dayStart: Date): string {
  const a = start.getTime() - dayStart.getTime();
  const b = end.getTime() - dayStart.getTime();
  const pct = Math.min(100, Math.max(1, ((b - a) / (24 * 60 * 60 * 1000)) * 100));
  return `${pct}%`;
}

function formatTimelineDate(now: Date): string {
  const parts = seoulParts(now);
  const weekday = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short' }).format(now);
  return `${parts.year}.${String(parts.month).padStart(2, '0')}.${String(parts.day).padStart(2, '0')} (${weekday})`;
}
