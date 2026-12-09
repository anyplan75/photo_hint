import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ReferenceBrief, WeeklyPick } from './catalog';
import { windowName } from './recommend';
import { chooseManualThumbnail, moodClass, resolveReferenceThumb } from './reference-thumbs';
import { SOURCE_NAME } from './sources';
import type { StoredReference } from './storage';
import { FALLBACK_SCENES, type SceneChoice } from './region-places';
import { formatSelection } from './week';
import type { WindowKind } from './places';

type Filter = '전체' | SceneChoice;

/**
 * 참고 도감입니다. 출처와 장면을 그리드로 보여 주고, 썸네일은 로컬 캐시·앨범·무드 폴백으로 채웁니다.
 */
export function ReferenceBook({
  pick,
  known,
  added,
  urlDraft,
  urlError,
  onUrl,
  onAdd,
  onChoose,
  onRemove,
  onThumbMeta,
  onOpenMapTab,
}: {
  pick: WeeklyPick;
  known: ReferenceBrief[];
  added: { item: StoredReference; brief: ReferenceBrief }[];
  urlDraft: string;
  urlError: string | null;
  onUrl: (value: string) => void;
  onAdd: (event: FormEvent) => void;
  onChoose: (id: string, scene: SceneChoice) => void;
  onRemove: (id: string) => void;
  onThumbMeta: (id: string, meta: { thumbCacheKey: string; thumbTitle?: string; thumbManual?: boolean }) => void;
  onOpenMapTab: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('전체');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});

  const cards = useMemo((): CardModel[] => {
    const weekly: CardModel = {
      id: pick.id,
      url: pick.url,
      title: titles[pick.id] || SOURCE_NAME[pick.source],
      scene: pick.scene,
      basis: pick.basis,
      window: pick.window,
      kicker: pick.scene ?? '도감',
      cacheKey: pick.id,
      removable: false,
      isWeekly: true,
    };
    const knownCards: CardModel[] = known.map((brief) => ({
      id: brief.id,
      url: brief.url,
      title: titles[brief.id] || SOURCE_NAME[brief.source],
      scene: brief.scene,
      basis: brief.basis,
      window: brief.window,
      kicker: brief.scene ?? '도감',
      cacheKey: brief.id,
      removable: false,
      isWeekly: false,
    }));
    const addedCards: CardModel[] = added.map(({ item, brief }) => ({
      id: item.id,
      url: brief.url,
      title: item.thumbTitle || titles[item.id] || SOURCE_NAME[brief.source],
      scene: item.sceneChoice ?? brief.scene,
      basis: brief.basis,
      window: brief.window,
      kicker: SOURCE_NAME[brief.source],
      cacheKey: item.thumbCacheKey ?? item.id,
      removable: true,
      isWeekly: false,
      needsScene: !brief.scene && !item.sceneChoice,
    }));
    return [weekly, ...knownCards, ...addedCards];
  }, [pick, known, added, titles]);

  const filtered = filter === '전체' ? cards.filter((c) => !c.isWeekly) : cards.filter((c) => !c.isWeekly && c.scene === filter);

  const addedIds = useMemo(() => new Set(added.map(({ item }) => item.id)), [added]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const card of cards) {
        const resolved = await resolveReferenceThumb(card.url, card.cacheKey, true);
        if (cancelled) return;
        setThumbs((prev) => (prev[card.id] === resolved.dataUrl ? prev : { ...prev, [card.id]: resolved.dataUrl }));
        if (resolved.title) {
          setTitles((prev) => (prev[card.id] === resolved.title ? prev : { ...prev, [card.id]: resolved.title! }));
        }
        if (addedIds.has(card.id) && (resolved.source === 'link' || resolved.source === 'manual')) {
          onThumbMeta(card.id, {
            thumbCacheKey: card.cacheKey,
            thumbTitle: resolved.title ?? undefined,
            thumbManual: resolved.source === 'manual',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // cards 목록·추가분만 다시 맞춥니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.map((card) => card.id).join('|'), addedIds]);

  async function pickThumbForDraft() {
    const key = `draft-${Date.now()}`;
    try {
      const resolved = await chooseManualThumbnail(key);
      if (resolved.dataUrl) {
        setThumbs((prev) => ({ ...prev, [key]: resolved.dataUrl }));
        sessionStorage.setItem('geuttae-draft-thumb', JSON.stringify({ key, dataUrl: resolved.dataUrl }));
      }
    } catch {
      // 취소는 무시
    }
  }

  function submitAdd(event: FormEvent) {
    onAdd(event);
    setSheetOpen(false);
  }

  return (
    <section className="book ref-book" data-reference-book aria-labelledby="book-title">
      <header className="tab-head">
        <h2 id="book-title">참고 도감</h2>
        <div className="tab-head-tools">
          <div className="filter-chips" role="group" aria-label="장면 필터">
            {(['전체', ...FALLBACK_SCENES] as Filter[]).map((item) => (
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
          <button className="field-btn gold-outline" type="button" onClick={() => setSheetOpen(true)}>
            + 링크 추가
          </button>
        </div>
      </header>

      <article className="week-banner" data-weekly={pick.id}>
        <div className="week-banner-main">
          <p className="book-kicker pill">이번 주 · {formatSelection(pick.startsAt)}</p>
          <h3>{SOURCE_NAME[pick.source]}</h3>
          <div className="tag-row">
            {pick.scene && <span className="tag">{pick.scene}</span>}
            <span className="tag">{windowName(pick.window)}</span>
          </div>
          <p className="book-link">
            <a href={pick.url} target="_blank" rel="noopener noreferrer">
              원문 열기 ↗
            </a>
          </p>
          {!pick.scene && <SceneChoices onChoose={(scene) => onChoose(pick.id, scene)} />}
        </div>
        <div className="week-banner-side">
          <p className="muted-label">추천 빛 조건</p>
          <p className="week-light">{windowName(pick.window)}</p>
          <p className="book-lead tight">{pick.basis}</p>
          <button className="field-btn good wide" type="button" onClick={onOpenMapTab}>
            지도에서 어울리는 자리 찾기
          </button>
        </div>
      </article>

      <div className="ref-grid">
        {filtered.map((card) => (
          <article key={card.id} className="ref-card" data-reference={card.id}>
            <div className="ref-thumb">
              {thumbs[card.id] ? (
                <img src={thumbs[card.id]!} alt="" loading="lazy" />
              ) : (
                <div className={moodClass(card.scene, card.window)} data-mood-fallback aria-hidden="true">
                  <span>{card.scene ?? '장면'}</span>
                  <strong>{windowName(card.window)}</strong>
                </div>
              )}
              <span className="ref-thumb-badge">{windowName(card.window)}</span>
            </div>
            <div className="ref-card-body">
              {card.scene && <span className="tag">{card.scene}</span>}
              <h3>{card.title}</h3>
              <p className="book-lead tight">{card.basis}</p>
              <p className="book-link">
                <a href={card.url} target="_blank" rel="noopener noreferrer">
                  원문 열기 ↗
                </a>
              </p>
              {card.needsScene && <SceneChoices onChoose={(scene) => onChoose(card.id, scene)} />}
              {card.removable && (
                <div className="row-actions">
                  <button
                    className="field-btn"
                    type="button"
                    onClick={() => {
                      void (async () => {
                        try {
                          const resolved = await chooseManualThumbnail(card.cacheKey, card.title);
                          if (resolved.dataUrl) {
                            setThumbs((prev) => ({ ...prev, [card.id]: resolved.dataUrl }));
                            onThumbMeta(card.id, {
                              thumbCacheKey: card.cacheKey,
                              thumbTitle: resolved.title ?? card.title,
                              thumbManual: true,
                            });
                          }
                        } catch {
                          // 취소
                        }
                      })();
                    }}
                  >
                    썸네일 지정
                  </button>
                  <button className="field-btn" type="button" onClick={() => onRemove(card.id)}>
                    빼기
                  </button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      {sheetOpen && (
        <div className="sheet-backdrop" role="presentation" onClick={() => setSheetOpen(false)}>
          <div
            className="sheet-card"
            role="dialog"
            aria-labelledby="add-ref-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="add-ref-title">링크 추가</h3>
            <p className="book-lead">1x, 1650Gallery, LensCulture, World Press Photo, 레드불. 주소만 저장합니다.</p>
            <form className="search" id="reference-form" onSubmit={submitAdd}>
              <label className="sr" htmlFor="reference-url">
                페이지 주소
              </label>
              <input
                id="reference-url"
                name="url"
                inputMode="url"
                value={urlDraft}
                placeholder="페이지 주소를 붙여 넣기"
                onChange={(event) => onUrl(event.target.value)}
                autoComplete="off"
              />
              <button className="field-btn good" type="submit">
                추가
              </button>
            </form>
            <button className="field-btn gold-outline" type="button" onClick={() => void pickThumbForDraft()}>
              앨범에서 썸네일 지정
            </button>
            {urlError && <p className="note error">{urlError}</p>}
            <button className="field-btn" type="button" onClick={() => setSheetOpen(false)}>
              닫기
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

type CardModel = {
  id: string;
  url: string;
  title: string;
  scene: SceneChoice | null;
  basis: string;
  window: WindowKind;
  kicker: string;
  cacheKey: string;
  removable: boolean;
  isWeekly: boolean;
  needsScene?: boolean;
};

function SceneChoices({ onChoose }: { onChoose: (scene: SceneChoice) => void }) {
  return (
    <div className="scene-choices" role="group" aria-label="장면">
      {FALLBACK_SCENES.map((choice) => (
        <button key={choice} type="button" className="field-btn" onClick={() => onChoose(choice)}>
          {choice}
        </button>
      ))}
    </div>
  );
}
