import { useEffect, useMemo, useState } from 'react';
import { PlaceSchedule } from './PlaceSchedule';
import type { ShootPoint } from './shoot-points';

/** 계정 또는 이 브라우저에 저장한 촬영 지점입니다. */
export function MyPlaces({
  points,
  onAnalyze,
  onDelete,
  onSaveCurrent,
  focusPointId = null,
  scheduleToken = 0,
  uid = null,
}: {
  points: ShootPoint[];
  onAnalyze: (point: ShootPoint) => void;
  onDelete: (point: ShootPoint) => void;
  /** 지금 지도 중심 좌표를 내 자리로 저장합니다. */
  onSaveCurrent: () => void;
  focusPointId?: string | null;
  scheduleToken?: number;
  uid?: string | null;
}) {
  const [openId, setOpenId] = useState<string | null>(focusPointId);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  useEffect(() => {
    if (focusPointId) setOpenId(focusPointId);
  }, [focusPointId, scheduleToken]);
  const shownId = openId ?? focusPointId;
  const focus = points.find((point) => point.id === shownId) ?? null;

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? points.filter(
          (point) =>
            point.name.toLowerCase().includes(q) ||
            `${point.lat},${point.lng}`.includes(q) ||
            (point.note ?? '').toLowerCase().includes(q),
        )
      : points;
    const copy = [...filtered];
    if (sort === 'name') copy.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    else copy.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    return copy;
  }, [points, query, sort]);

  return (
    <section className="book mine-book" data-my-places aria-labelledby="mine-title">
      <header className="tab-head">
        <div>
          <h2 id="mine-title">내 자리 ({points.length})</h2>
          <p className="tab-sub">좌표와 함께 저장한 구도(작가·피사체·센서·초점)를 복원하고, AI가 의도·시간대·노하우를 안내합니다</p>
        </div>
        <div className="tab-head-tools mine-tools">
          <button className="field-btn good" type="button" onClick={onSaveCurrent}>
            현재 지도 좌표 저장
          </button>
          <input
            className="mine-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="장소 검색..."
            aria-label="장소 검색"
          />
          <select
            className="mine-sort"
            value={sort}
            onChange={(event) => setSort(event.target.value as 'recent' | 'name')}
            aria-label="정렬"
          >
            <option value="recent">최근 저장순</option>
            <option value="name">이름순</option>
          </select>
        </div>
      </header>

      <div className="mine-layout">
        <div className="mine-grid-wrap">
          {points.length === 0 && (
            <p className="book-lead empty-hint">
              아직 없습니다. 오른쪽 샘플을 보거나, 위 「현재 지도 좌표 저장」으로 자리를 만드세요.
            </p>
          )}
          <div className="mine-grid">
            {listed.map((point) => (
              <article
                key={point.id}
                className={focus?.id === point.id ? 'place-card selected' : 'place-card'}
                data-user-point={point.name}
              >
                <div className="place-thumb" aria-hidden="true">
                  <span>
                    {point.lat.toFixed(3)} · {point.lng.toFixed(3)}
                  </span>
                </div>
                <div className="place-card-body">
                  <h3>{point.name}</h3>
                  <p className="book-spec coords">
                    {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
                  </p>
                  {point.composition?.photographer || point.composition?.subject ? (
                    <p className="book-lead tight" data-has-composition="yes">
                      구도 저장됨
                      {point.composition.frames?.length
                        ? ` · ${[...point.composition.frames].sort((a, b) => a - b).join('/')}mm`
                        : ''}
                    </p>
                  ) : null}
                  {point.note && <p className="book-lead tight">{point.note}</p>}
                  <div className="row-actions">
                    <button className="field-btn" type="button" onClick={() => onAnalyze(point)}>
                      지도 열기
                    </button>
                    <button
                      className="field-btn good"
                      type="button"
                      onClick={() => setOpenId(point.id)}
                      data-schedule-open={point.name}
                    >
                      AI 일정 분석 (1P)
                    </button>
                    <button className="field-btn bad" type="button" onClick={() => onDelete(point)}>
                      삭제
                    </button>
                  </div>
                </div>
              </article>
            ))}
            <button className="place-card add-card" type="button" onClick={onSaveCurrent}>
              <span className="add-plus">+</span>
              <span>새 촬영 지점 추가</span>
            </button>
          </div>
        </div>

        <aside className="mine-brief">
          {focus ? (
            <PlaceSchedule point={focus} requestToken={scheduleToken} uid={uid} />
          ) : (
            <div className="book-card sample-brief" data-sample-brief>
              <p className="book-kicker">AI 촬영 일정 브리핑</p>
              <h3>샘플 · 좌표를 저장하면 여기에 뜹니다</h3>
              <p className="book-lead">
                저장된 자리·구도의 해·달·별·능선으로 일정을 만듭니다. AI 분석은 1포인트(100원)입니다.
              </p>
              <ul className="sample-rows">
                <li>
                  <span>최적 촬영</span>
                  <strong>일출 직후 골든아워</strong>
                </li>
                <li>
                  <span>추천 렌즈</span>
                  <strong>망원 또는 표준</strong>
                </li>
                <li>
                  <span>천체</span>
                  <strong>좌표 저장 후 계산</strong>
                </li>
              </ul>
              <button className="field-btn good wide" type="button" onClick={onSaveCurrent}>
                현재 지도 좌표 저장
              </button>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
