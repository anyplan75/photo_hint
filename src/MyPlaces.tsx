import { useEffect, useState } from 'react';
import { PlaceSchedule } from './PlaceSchedule';
import type { ShootPoint } from './shoot-points';

/** 계정 또는 이 브라우저에 저장한 촬영 지점입니다. */
export function MyPlaces({
  points,
  onAnalyze,
  onDelete,
  focusPointId = null,
  scheduleToken = 0,
  uid = null,
}: {
  points: ShootPoint[];
  onAnalyze: (point: ShootPoint) => void;
  onDelete: (point: ShootPoint) => void;
  /** 방금 저장·갱신한 자리이면 일정을 바로 엽니다. */
  focusPointId?: string | null;
  scheduleToken?: number;
  /** AI 일정 분석 포인트 차감에 쓰는 로그인 사용자 아이디입니다. */
  uid?: string | null;
}) {
  const [openId, setOpenId] = useState<string | null>(focusPointId);
  useEffect(() => {
    if (focusPointId) setOpenId(focusPointId);
  }, [focusPointId, scheduleToken]);
  const shownId = openId ?? focusPointId;
  const focus = points.find((point) => point.id === shownId) ?? null;

  return (
    <section className="book" data-my-places aria-labelledby="mine-title">
      <h2 id="mine-title">내 자리</h2>
      <p className="book-lead">
        내가 이름을 붙여 저장한 촬영 지점입니다. 반경 밖이어도 지도의 점수 목록에 같이 들어갑니다. 로그인한 계정으로 맥,
        아이폰, 웹사이트가 맞춰집니다. 자리를 저장하면 그 좌표의 해·달·별·능선으로 촬영 일정을 만들며, AI 분석은 1포인트(100원)입니다.
      </p>
      {points.length === 0 && (
        <p className="book-lead">아직 없습니다. 지도에서 오른쪽을 눌러 이름을 저장하거나, 자리 안내에서 내 자리로 저장을 누르세요.</p>
      )}
      {focus && <PlaceSchedule point={focus} requestToken={scheduleToken} uid={uid} />}
      {points.map((point) => (
        <article key={point.id} className="book-card" data-user-point={point.name}>
          <h3>{point.name}</h3>
          <p className="book-spec">
            <span>좌표</span>
            {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
          </p>
          {point.note && <p className="book-lead">{point.note}</p>}
          <div className="row-actions">
            <button
              className="field-btn sea"
              type="button"
              onClick={() => setOpenId(point.id)}
              data-schedule-open={point.name}
            >
              촬영 일정
            </button>
            <button className="field-btn good" type="button" onClick={() => onAnalyze(point)}>
              지도에서 보기
            </button>
            <button className="field-btn bad" type="button" onClick={() => onDelete(point)}>
              삭제
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
