import { aiAvailability } from './ai-brief';
import { useAiPoints } from './ai-points';
import { AccountPanel } from './AccountPanel';
import { PointsShop } from './PointsShop';
import { FALLBACK_SCENES, type SceneChoice } from './region-places';
import type { Session } from './session';
import { loadAllShootPoints } from './shoot-points';

/** 계정과 장면 선호입니다. 지도 암호는 페이지 작업 환경에 있고, 이 화면에 붙여 넣지 않습니다. */
export function SettingsScreen({
  session,
  preferScenes,
  onToggleScene,
  status,
}: {
  session: Session;
  preferScenes: SceneChoice[];
  onToggleScene: (scene: SceneChoice) => void;
  status: string;
}) {
  const points = useAiPoints(session.uid);

  function exportJson() {
    const list = loadAllShootPoints();
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `여기야여기-내자리-${dateStamp()}.json`);
  }

  function exportGpx() {
    const list = loadAllShootPoints();
    const body = list
      .map(
        (point) =>
          `  <wpt lat="${point.lat}" lon="${point.lng}"><name>${escapeXml(point.name)}</name></wpt>`,
      )
      .join('\n');
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="여기야 여기">\n${body}\n</gpx>\n`;
    downloadBlob(new Blob([gpx], { type: 'application/gpx+xml' }), `여기야여기-내자리-${dateStamp()}.gpx`);
  }

  return (
    <section className="book settings-book" data-settings aria-labelledby="settings-title">
      <header className="tab-head">
        <div>
          <h2 id="settings-title">설정</h2>
          <p className="tab-sub">촬영 지점 동기화, AI 분석 포인트 및 앱 환경 설정</p>
        </div>
      </header>

      <div className="settings-grid">
        <div className="settings-col">
          <AccountPanel session={session} includeShop={false} />
          <article className="book-card settings-card" data-settings-defaults>
            <h3>촬영 · 지도 기본값</h3>
            <p className="book-lead tight">
              {preferScenes.length === 0
                ? '비워 두면 이번 주 선정 장면을 씁니다.'
                : '고른 장면만 점수를 매깁니다.'}
            </p>
            <p className="muted-label">노리는 장면</p>
            <div className="scene-choices" role="group" aria-label="노리는 장면">
              {FALLBACK_SCENES.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  className={preferScenes.includes(scene) ? 'field-btn good' : 'field-btn'}
                  aria-pressed={preferScenes.includes(scene)}
                  onClick={() => onToggleScene(scene)}
                >
                  {scene}
                </button>
              ))}
            </div>
            <p className="book-lead tight" data-ai={aiAvailability().state}>
              {aiAvailability().detail}
            </p>
            <p className="book-lead tight">{status}</p>
          </article>
        </div>

        <div className="settings-col">
          <article className="book-card settings-card" data-settings-points>
            <h3>AI 분석 포인트</h3>
            <p className="points-badge">1회 AI 분석 = 1P (100원)</p>
            <p className="points-balance-lg" data-points-balance={points.balance ?? ''}>
              {!session.email
                ? '— P'
                : !points.ready || points.balance === null
                  ? '… P'
                  : `${points.balance} P`}
            </p>
            <PointsShop loggedIn={Boolean(session.email)} />
          </article>
          <article className="book-card settings-card" data-settings-backup>
            <h3>데이터 백업 및 내보내기</h3>
            <p className="book-lead tight">내 자리와 촬영 기록을 표준 파일로 내보내거나 이 기기에 백업합니다.</p>
            <div className="row-actions">
              <button className="field-btn gold-outline" type="button" onClick={exportGpx}>
                GPX 내보내기
              </button>
              <button className="field-btn gold-outline" type="button" onClick={exportJson}>
                저장한 자리 백업 (.json)
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function dateStamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
