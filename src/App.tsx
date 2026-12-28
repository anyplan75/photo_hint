import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { describeAdded, KNOWN_REFERENCES, weeklyPick, windowForScene } from './catalog';
import { activeScene, boxAround, rankPlaces, type RankedPlace } from './collect';
import { loadFieldPrefs, writeFieldPrefs, type FieldPrefs } from './field-prefs';
import { AiStatus } from './AiStatus';
import { askForArCamera, askForArOrientation } from './ar-camera';
import { ArView } from './ArView';
import { canAimCamera } from './device-kind';
import { rememberGps } from './when-location';
import { WhenPanel, type WhenMode } from './WhenPanel';
import { PhoneSim } from './PhoneSim';
import { GuidePanel } from './GuidePanel';
import { PublicNotes } from './PublicNotes';
import { MyPlaces } from './MyPlaces';
import { EventsPanel } from './EventsPanel';
import { emptyRoad, type AddressHit, type RoadOverlay } from './map-tools';
import { RankList } from './RankList';
import { RoadTools } from './RoadTools';
import { ReferenceBook } from './ReferenceBook';
import {
  inJejuBox,
  isJeju,
  JEJU_SPOTS,
  loadSpotsAround,
  spotsForRegion,
  type SceneChoice,
  type Spot,
} from './region-places';
import { distanceMeters } from './geo';
import { searchPlaces, type SearchHit } from './search';
import { useSession } from './session';
import { SettingsScreen } from './SettingsScreen';
import { ShootMap, type PinSelection, type SelectionView } from './ShootMap';
import { SightlineTool, type SightChoice } from './SightlineTool';
import type { SightOptics, SightPlace, SkyRim } from './sightline';
import type { ShootComposition, SightComposeDraft } from './shoot-composition';
import type { ShootPoint } from './shoot-points';
import { loadThumbRecord, saveThumbRecord } from './reference-thumbs';
import { parseReferenceAddress, referenceKey } from './sources';
import {
  loadReferences,
  loadRegion,
  writeReferences,
  writeRegion,
  type StoredReference,
  type StoredRegion,
} from './storage';
import { useSyncedShootPoints } from './use-shoot-points';

type Tab = 'map' | 'ar' | 'book' | 'events' | 'mine' | 'settings';

const START = { lat: 33.390542, lng: 126.556513 };

export function App() {
  const session = useSession();
  const [now] = useState(() => new Date());
  const [tab, setTab] = useState<Tab>('map');
  const savedRegion = useRef(loadRegion());
  const [prefs, setPrefs] = useState<FieldPrefs>(() => loadFieldPrefs());
  const [region, setRegion] = useState<StoredRegion | null>(savedRegion.current);
  const [center, setCenter] = useState(() =>
    savedRegion.current?.lat != null && savedRegion.current.lng != null
      ? { lat: savedRegion.current.lat, lng: savedRegion.current.lng }
      : START,
  );
  const [regionTitle, setRegionTitle] = useState(savedRegion.current?.name || '선택한 지역');
  const [useMyLocation, setUseMyLocation] = useState(() => loadFieldPrefs().useMyLocation && !savedRegion.current);
  const [locationText, setLocationText] = useState('위치를 확인하는 중');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [road, setRoad] = useState<RoadOverlay>(emptyRoad);
  const [addressHit, setAddressHit] = useState<AddressHit | null>(null);
  const [skyRim, setSkyRim] = useState<SkyRim | null>(null);
  const [optics, setOptics] = useState<SightOptics | null>(null);
  const [photographer, setPhotographer] = useState<SightPlace | null>(null);
  const [subjectPlace, setSubjectPlace] = useState<SightPlace | null>(null);
  const readMapCenter = useRef<(() => { lat: number; lng: number } | null) | null>(null);
  const composeDraft = useRef<SightComposeDraft | null>(null);
  const [composeSeed, setComposeSeed] = useState<ShootComposition | null>(null);
  const [composeSeedToken, setComposeSeedToken] = useState(0);
  const [simRun, setSimRun] = useState(false);
  const [frameHost, setFrameHost] = useState<HTMLDivElement | null>(null);
  const [ridge, setRidge] = useState<SightPlace | null>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('지도를 준비하고 있습니다.');
  const [fly, setFly] = useState<{ lat: number; lng: number; token: number } | null>(null);
  /** GPS로 받은 현재 위치. 검색·저장 지역과 별도로 지도에 항상 표시합니다. */
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [whenMode, setWhenMode] = useState<WhenMode | null>(null);
  const [cameraAim] = useState(() => canAimCamera());
  const [guideOpen, setGuideOpen] = useState(false);
  const [mapView, setMapView] = useState<SelectionView | null>(null);
  const [selectRequest, setSelectRequest] = useState<{ kind: 'spot'; osm: string } | { kind: 'point'; id: string } | null>(null);
  const [references, setReferences] = useState<StoredReference[]>(() => loadReferences());
  const [urlDraft, setUrlDraft] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [sceneOverride, setSceneOverride] = useState<SceneChoice | null>(null);
  const [scheduleFocusId, setScheduleFocusId] = useState<string | null>(null);
  const [scheduleToken, setScheduleToken] = useState(0);
  const generation = useRef(0);
  const radiusRef = useRef(prefs.radiusKm);
  const centerRef = useRef(center);
  radiusRef.current = prefs.radiusKm;
  centerRef.current = center;
  const pick = useMemo(() => weeklyPick(now), [now]);
  const scene = activeScene(sceneOverride ?? pick.scene, prefs.preferScenes);
  const windowKind = scene ? windowForScene(scene, pick.window) : pick.window;
  const regionName =
    !useMyLocation && region?.name
      ? region.name
      : inJejuBox(center.lat, center.lng) || isJeju(regionTitle)
        ? '제주'
        : regionTitle || '내 주변';
  const sync = useSyncedShootPoints(regionName, session.uid, session.ready);
  /** 지도·점수에는 지금 지역 지점만 쓰고, 내 자리 목록은 계정 전체를 둡니다. */
  const regionPoints = useMemo(
    () => sync.points.filter((point) => point.region === regionName),
    [sync.points, regionName],
  );

  const ranked = useMemo(() => {
    const base = {
      spots,
      points: regionPoints,
      scene,
      center,
      windowKind,
      now,
    };
    const tight = rankPlaces({ ...base, radiusKm: prefs.radiusKm });
    /** 제주 카탈로그처럼 반경 안에 자리가 0곳이면, 지역 전체 핀이 보이도록 넓혀 다시 셉니다. */
    if (spots.length > 0 && tight.every((place) => !place.spot)) {
      return rankPlaces({ ...base, radiusKm: Math.max(prefs.radiusKm, 80) });
    }
    return tight;
  }, [spots, regionPoints, scene, center, prefs.radiusKm, windowKind, now]);
  const rankedSpots = ranked.flatMap((place) => (place.spot ? [place.spot] : []));
  const sightChoices = useMemo<SightChoice[]>(
    () => [
      ...rankedSpots.map((spot) => ({ id: `spot:${spot.osm}`, name: spot.name, lat: spot.lat, lng: spot.lng })),
      ...sync.points.map((point) => ({ id: `point:${point.id}`, name: point.name, lat: point.lat, lng: point.lng })),
    ],
    [rankedSpots, sync.points],
  );
  const weeklyOsm = ranked.find((place) => place.spot?.matchesScene)?.spot?.osm ?? '';

  const rememberView = useCallback((view: SelectionView | null) => {
    setMapView((current) => (viewKey(current) === viewKey(view) ? current : view));
  }, []);

  const refresh = useCallback(async (lat: number, lng: number, title: string) => {
    const ticket = ++generation.current;
    setBusy(true);
    setStatus('주변 자리와 이번 주 장면을 맞추는 중');
    const catalog = spotsForRegion(title);
    if (catalog || inJejuBox(lat, lng) || isJeju(title)) {
      if (ticket !== generation.current) return;
      setSpots(catalog ?? JEJU_SPOTS);
      setBusy(false);
      return;
    }
    const [south, west, north, east] = boxAround(lat, lng, radiusRef.current);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    const nearFallback = (): Spot[] | null => {
      const candidates =
        spotsForRegion(title) ??
        (savedRegion.current?.name ? spotsForRegion(savedRegion.current.name) : null) ??
        (inJejuBox(lat, lng) ? JEJU_SPOTS : null);
      if (!candidates) return null;
      const limit = (radiusRef.current + 0.3) * 1000;
      const near = candidates.filter((spot) => distanceMeters(lat, lng, spot.lat, spot.lng) <= limit);
      return near.length > 0 ? candidates : null;
    };
    try {
      const found = await loadSpotsAround(south, west, north, east, controller.signal);
      if (ticket !== generation.current) return;
      if (found.length > 0) {
        setSpots(found);
        setBusy(false);
        return;
      }
      const fallback = nearFallback();
      if (fallback) {
        setSpots(fallback);
        setBusy(false);
        setStatus('이 반경 공개 자리가 없어 저장·기본 지역 추천을 보여 줍니다.');
        return;
      }
      setSpots([]);
      setBusy(false);
    } catch {
      if (ticket !== generation.current) return;
      const fallback = nearFallback();
      if (fallback) {
        setSpots(fallback);
        setBusy(false);
        setStatus('이 지역 공개 자료를 못 가져와 저장·기본 지역 추천을 보여 줍니다.');
        return;
      }
      setSpots([]);
      setBusy(false);
      setStatus('이 지역의 장소 자료를 가져오지 못했습니다. 인터넷을 확인한 뒤 다시 분석하세요.');
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    const saved = savedRegion.current;
    const prefsNow = loadFieldPrefs();
    /** GPS 응답 전에도 저장·기본 지역 추천 핀이 바로 보이게 먼저 불러 둡니다. */
    if (saved?.lat != null && saved.lng != null) {
      void refresh(saved.lat, saved.lng, saved.name);
    } else if (inJejuBox(center.lat, center.lng) || isJeju(regionTitle)) {
      void refresh(center.lat, center.lng, isJeju(regionTitle) ? regionTitle : '제주');
    } else {
      void refresh(center.lat, center.lng, regionTitle || '내 주변');
    }

    function useSavedRegion(reason: string) {
      setMyLocation(null);
      if (saved?.lat != null && saved.lng != null) {
        setUseMyLocation(false);
        setLocationText(reason);
        setRegionTitle(saved.name);
        setCenter({ lat: saved.lat, lng: saved.lng });
        void refresh(saved.lat, saved.lng, saved.name);
        return;
      }
      setUseMyLocation(false);
      setLocationText(reason);
      setStatus('위치 권한이 없어 기본 지역 추천을 보여 줍니다. 지역을 검색해도 됩니다.');
      setRegionTitle('제주');
      setCenter(START);
      void refresh(START.lat, START.lng, '제주');
    }
    if (!navigator.geolocation) {
      useSavedRegion('이 브라우저에서 내 위치를 쓸 수 없어 저장한 지역을 사용 중');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setMyLocation({ lat, lng });
        const followMe = prefsNow.useMyLocation || saved?.lat == null;
        if (followMe) {
          setUseMyLocation(true);
          setLocationText('현재 위치를 사용 중');
          setCenter({ lat, lng });
          setRegionTitle('내 주변');
          setFly({ lat, lng, token: 1 });
          void refresh(lat, lng, '내 주변');
          return;
        }
        setLocationText('저장한 지역을 사용 중 · 내 위치 표시');
      },
      () => useSavedRegion('위치 권한이 없어 저장한 지역을 사용 중'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 },
    );
    // 첫 진입 한 번만: 지역 핀을 먼저 올리고 GPS로 내 위치를 맞춥니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  useEffect(() => {
    if (busy) return;
    if (spots.length === 0 && ranked.length === 0) return;
    if (!scene) {
      setStatus('참고 도감에서 장면을 고르면 점수를 매깁니다.');
      return;
    }
    if (ranked.length === 0) {
      setStatus('이 반경에 공개된 자리가 없습니다. 지도를 누르면 그 좌표를 내 자리로 저장할 수 있습니다.');
      return;
    }
    setStatus(`${ranked.length}곳을 장면 점수로 줄 세웠습니다.`);
  }, [busy, ranked.length, scene, spots.length]);

  async function findPlaces(event?: FormEvent) {
    event?.preventDefault();
    const name = query.trim();
    if (!name) return;
    const controller = new AbortController();
    try {
      const found = await searchPlaces(name, controller.signal);
      setHits(found);
      if (found.length === 0) setStatus('그 지역을 찾지 못했습니다.');
    } catch {
      setStatus('지역을 찾지 못했습니다. 잠시 뒤 다시 시도하세요.');
    }
  }

  function go(hit: SearchHit) {
    const name = shortTitle(hit.label);
    const next: StoredRegion = {
      name,
      label: hit.label,
      lat: hit.lat,
      lng: hit.lng,
      south: hit.south,
      north: hit.north,
      west: hit.west,
      east: hit.east,
      savedAt: new Date().toISOString(),
    };
    setUseMyLocation(false);
    setLocationText('검색한 지역을 사용 중');
    writeFieldPrefs({ ...prefs, useMyLocation: false });
    writeRegion(next);
    setCenter({ lat: hit.lat, lng: hit.lng });
    setRegionTitle(name);
    setRegion(next);
    setHits([]);
    setQuery('');
    setFly({ lat: hit.lat, lng: hit.lng, token: Date.now() });
    void refresh(hit.lat, hit.lng, name);
  }

  function focusOnMe() {
    setUseMyLocation(true);
    writeFieldPrefs({ ...prefs, useMyLocation: true });
    if (!navigator.geolocation) {
      setStatus('이 브라우저에서 내 위치를 쓸 수 없습니다.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setMyLocation({ lat, lng });
        setLocationText('현재 위치를 사용 중');
        setCenter({ lat, lng });
        setRegionTitle('내 주변');
        setFly({ lat, lng, token: Date.now() });
        void refresh(lat, lng, '내 주변');
      },
      () => {
        setMyLocation(null);
        setStatus('아직 내 위치가 없습니다. 위치 권한을 허용하세요.');
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }

  function useSaved() {
    if (!region || region.lat == null || region.lng == null) {
      setStatus('저장된 지역이 없습니다. 지도를 맞춘 뒤 이 지역을 저장하세요.');
      return;
    }
    setUseMyLocation(false);
    writeFieldPrefs({ ...prefs, useMyLocation: false });
    setCenter({ lat: region.lat, lng: region.lng });
    setRegionTitle(region.name);
    setFly({ lat: region.lat, lng: region.lng, token: Date.now() });
    void refresh(region.lat, region.lng, region.name);
  }

  function saveCurrentRegion() {
    const next: StoredRegion = {
      name: regionTitle || '저장한 지역',
      label: region?.label ?? '',
      lat: center.lat,
      lng: center.lng,
      south: region?.south ?? null,
      north: region?.north ?? null,
      west: region?.west ?? null,
      east: region?.east ?? null,
      savedAt: new Date().toISOString(),
    };
    writeRegion(next);
    setRegion(next);
    setUseMyLocation(false);
    writeFieldPrefs({ ...prefs, useMyLocation: false });
    setStatus(`${next.name} 지역을 저장했습니다.`);
  }

  function openPlace(place: RankedPlace) {
    setSelectRequest(place.pointId ? { kind: 'point', id: place.pointId } : { kind: 'spot', osm: place.id });
    setGuideOpen(true);
    setTab('map');
  }

  function openPoint(point: ShootPoint) {
    setCenter({ lat: point.lat, lng: point.lng });
    setFly({ lat: point.lat, lng: point.lng, token: Date.now() });
    setSelectRequest({ kind: 'point', id: point.id });
    restoreComposition(point.composition);
    setGuideOpen(true);
    setTab('map');
  }

  function restoreComposition(composition: ShootComposition | null | undefined) {
    if (!composition) {
      setComposeSeed(null);
      return;
    }
    if (composition.photographer) {
      setPhotographer({
        lat: composition.photographer.lat,
        lng: composition.photographer.lng,
        name: composition.photographer.name ?? null,
      });
    }
    if (composition.subject) {
      setSubjectPlace({
        lat: composition.subject.lat,
        lng: composition.subject.lng,
        name: composition.subject.name ?? null,
      });
    }
    if (composition.ridge) {
      setRidge({
        lat: composition.ridge.lat,
        lng: composition.ridge.lng,
        name: composition.ridge.name ?? null,
      });
    } else if (composition.ridge === null) {
      setRidge(null);
    }
    setComposeSeed(composition);
    setComposeSeedToken((token) => token + 1);
  }

  function currentComposition(): ShootComposition | undefined {
    const draft = composeDraft.current;
    const composition: ShootComposition = {};
    if (photographer) {
      composition.photographer = { lat: photographer.lat, lng: photographer.lng, name: photographer.name };
    }
    if (subjectPlace) {
      composition.subject = { lat: subjectPlace.lat, lng: subjectPlace.lng, name: subjectPlace.name };
    }
    if (ridge) {
      composition.ridge = { lat: ridge.lat, lng: ridge.lng, name: ridge.name };
    }
    if (draft) {
      composition.sensorId = draft.sensorId;
      composition.frames = [...draft.frames];
      composition.subjectKind = draft.subjectKind;
      composition.subjectHeightM = draft.subjectHeightM;
      composition.subjectWidthM = draft.subjectWidthM;
      composition.cameraHeightM = draft.cameraHeightM;
      composition.dateStr = draft.dateStr;
      composition.minutes = draft.minutes;
    }
    return Object.keys(composition).length > 0 ? composition : undefined;
  }

  async function saveMineFromGuide() {
    if (!mapView || !selectRequest || selectRequest.kind !== 'spot') return;
    const place = ranked.find((item) => item.id === selectRequest.osm);
    if (!place) return;
    if (sync.points.some((point) => point.name === place.name && Math.abs(point.lat - place.lat) < 0.0008)) {
      setStatus('이미 내 자리로 저장한 좌표입니다.');
      return;
    }
    const composition = currentComposition();
    const point: ShootPoint = {
      id: crypto.randomUUID(),
      region: regionName,
      name: place.name,
      lat: place.lat,
      lng: place.lng,
      savedAt: new Date().toISOString(),
      note: place.spot?.address ?? undefined,
      ...(composition ? { composition } : {}),
    };
    try {
      await sync.addPoint(point);
      setStatus(
        composition?.photographer || composition?.subject
          ? `${place.name} 자리와 구도를 저장했습니다. 촬영 일정을 만듭니다.`
          : `${place.name} 자리를 내 자리로 저장했습니다. 촬영 일정을 만듭니다.`,
      );
      setScheduleFocusId(point.id);
      setScheduleToken((token) => token + 1);
      setTab('mine');
    } catch {
      setStatus('계정에 저장하지 못했습니다. 다시 시도해 주세요.');
    }
  }

  function afterPointSaved(point: ShootPoint) {
    setScheduleFocusId(point.id);
    setScheduleToken((token) => token + 1);
    setTab('mine');
    setStatus(`${point.name} 저장 · 촬영 일정을 분석합니다.`);
  }

  function addReference(event: FormEvent) {
    event.preventDefault();
    const parsed = parseReferenceAddress(urlDraft);
    if ('error' in parsed) {
      setUrlError(parsed.error);
      return;
    }
    if (references.some((item) => referenceKey(item.url) === referenceKey(parsed.url))) {
      setUrlError('이미 넣어 둔 페이지입니다.');
      return;
    }
    const id = referenceKey(parsed.url);
    let thumbCacheKey: string | undefined;
    let thumbManual: boolean | undefined;
    try {
      const draft = sessionStorage.getItem('geuttae-draft-thumb');
      if (draft) {
        const parsedDraft = JSON.parse(draft) as { key?: string };
        if (parsedDraft.key) {
          thumbCacheKey = id;
          thumbManual = true;
          void (async () => {
            const record = await loadThumbRecord(parsedDraft.key!);
            if (record?.dataUrl) await saveThumbRecord(id, record.dataUrl, record.title);
          })();
        }
        sessionStorage.removeItem('geuttae-draft-thumb');
      }
    } catch {
      // 드래프트 썸네일 없으면 링크 미리보기·폴백만 씁니다.
    }
    const next = [
      {
        id,
        url: parsed.url,
        source: parsed.source,
        addedAt: new Date().toISOString(),
        thumbCacheKey,
        thumbManual,
      },
      ...references,
    ];
    writeReferences(next);
    setReferences(next);
    setUrlDraft('');
    setUrlError(null);
  }

  function chooseScene(id: string, nextScene: SceneChoice) {
    if (id === pick.id || !references.some((item) => item.id === id)) {
      setSceneOverride(nextScene);
      return;
    }
    const next = references.map((item) => (item.id === id ? { ...item, sceneChoice: nextScene } : item));
    writeReferences(next);
    setReferences(next);
  }

  function removeReference(id: string) {
    const next = references.filter((item) => item.id !== id);
    writeReferences(next);
    setReferences(next);
  }

  const patchReferenceThumb = useCallback(
    (id: string, meta: { thumbCacheKey: string; thumbTitle?: string; thumbManual?: boolean }) => {
      setReferences((prev) => {
        if (!prev.some((item) => item.id === id)) return prev;
        const next = prev.map((item) =>
          item.id === id
            ? {
                ...item,
                thumbCacheKey: meta.thumbCacheKey,
                thumbTitle: meta.thumbTitle ?? item.thumbTitle,
                thumbManual: meta.thumbManual ?? item.thumbManual,
              }
            : item,
        );
        writeReferences(next);
        return next;
      });
    },
    [],
  );

  async function saveCurrentMapPoint() {
    const mapCenter = readMapCenter.current?.() ?? center;
    const name = regionTitle?.trim() || `자리 ${mapCenter.lat.toFixed(3)}, ${mapCenter.lng.toFixed(3)}`;
    if (
      sync.points.some(
        (point) => Math.abs(point.lat - mapCenter.lat) < 0.0003 && Math.abs(point.lng - mapCenter.lng) < 0.0003,
      )
    ) {
      setStatus('이미 내 자리로 저장한 좌표입니다.');
      return;
    }
    const composition = currentComposition();
    const point: ShootPoint = {
      id: crypto.randomUUID(),
      region: regionName,
      name,
      lat: mapCenter.lat,
      lng: mapCenter.lng,
      savedAt: new Date().toISOString(),
      ...(composition ? { composition } : {}),
    };
    try {
      await sync.addPoint(point);
      afterPointSaved(point);
    } catch {
      setStatus('계정에 저장하지 못했습니다. 다시 시도해 주세요.');
    }
  }

  function toggleScene(nextScene: SceneChoice) {
    const preferScenes = prefs.preferScenes.includes(nextScene)
      ? prefs.preferScenes.filter((item) => item !== nextScene)
      : [...prefs.preferScenes, nextScene];
    const next = { ...prefs, preferScenes };
    setPrefs(next);
    writeFieldPrefs({ ...next, useMyLocation });
  }

  const weeklyShown = sceneOverride ?? pick.scene;
  const listTitle = useMyLocation ? '내 주변' : regionTitle;
  const phone = usePhoneLayout();
  useEffect(() => {
    if (myLocation) rememberGps(myLocation.lat, myLocation.lng);
  }, [myLocation]);
  const shown: Tab = !phone && tab === 'ar' ? 'map' : tab;
  const simOn = phone && simRun && photographer !== null && subjectPlace !== null;
  useEffect(() => {
    if (!phone) setSimRun(false);
  }, [phone]);

  return (
    <main className="app shell" data-shell={shown} data-phone={phone ? 'yes' : 'no'}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-logo" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16">
              <path d="M4 8.5h3l1.4-2h7.2l1.4 2H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1Z" />
              <circle cx="12" cy="13.5" r="3.2" />
            </svg>
          </span>
          <p className="sidebar-name">여기야 여기</p>
        </div>
        <Nav tab={shown} onTab={setTab} />
      </aside>
      <div className="stage">
        <h1 className="phone-title">여기야 여기</h1>
        {simOn && photographer && subjectPlace ? (
          <PhoneSim photographer={photographer} subject={subjectPlace} onBack={() => setSimRun(false)} onFrameHost={setFrameHost} />
        ) : null}
        {shown === 'map' && (
          <div className="field">
            <div className="field-map">
              <ShootMap
                bare
                region={regionName}
                center={center}
                myLocation={myLocation}
                spots={rankedSpots}
                activeOsm={weeklyOsm}
                onSelect={(osm) => {
                  setSelectRequest({ kind: 'spot', osm });
                  setGuideOpen(true);
                }}
                onPick={(selection: PinSelection | null) => {
                  setSelectRequest(selection);
                  setGuideOpen(Boolean(selection));
                }}
                scene={scene}
                basis={pick.basis}
                windowKind={windowKind}
                now={now}
                sessionReady={session.ready}
                uid={session.uid}
                onView={rememberView}
                onOpenGuide={() => setGuideOpen(true)}
                fly={fly}
                onDrag={(lat, lng) => setCenter({ lat, lng })}
                selectRequest={selectRequest}
                road={road}
                sight={{ photographer, subject: subjectPlace, ridge }}
                bindCenter={(read) => {
                  readMapCenter.current = read;
                }}
                onMoveSight={(role, lat, lng) => {
                  const move = (place: SightPlace | null): SightPlace => ({ ...(place ?? { name: null }), lat, lng });
                  if (role === 'photographer') setPhotographer((place) => move(place));
                  if (role === 'subject') setSubjectPlace((place) => move(place));
                }}
                external={{
                  points: regionPoints,
                  mode: sync.mode,
                  error: sync.error,
                  addPoint: sync.addPoint,
                  removePoint: sync.removePoint,
                }}
                onPointSaved={afterPointSaved}
                compositionForSave={currentComposition}
                rim={skyRim}
                onAddress={setAddressHit}
                sensor={optics?.sensor}
                focals={optics?.frames}
                phone={phone}
              />
              {cameraAim ? (
                <button
                  type="button"
                  className="when-fab"
                  data-when-open="camera"
                  onClick={() => {
                    askForArCamera();
                    askForArOrientation();
                    setWhenMode('camera');
                  }}
                >
                  언제야
                </button>
              ) : null}
            </div>
            <div className="field-list">
              <SightlineTool
                photographer={photographer}
                subject={subjectPlace}
                choices={sightChoices}
                phone={phone}
                running={simOn}
                onRun={() => setSimRun(true)}
                onWhen={() => setWhenMode('map')}
                frameHost={frameHost}
                onPhotographer={setPhotographer}
                onSubject={setSubjectPlace}
                onDrop={(role) => {
                  const live = readMapCenter.current?.();
                  const here = live ?? center;
                  const label = regionTitle && regionTitle !== '선택한 지역' ? regionTitle : null;
                  // 같은 칸에 겹치면 끌기 어렵습니다. 피사체는 살짝 북쪽으로 둡니다.
                  const nudge = role === 'subject' ? 0.0018 : 0;
                  const place = { lat: here.lat + nudge, lng: here.lng, name: label };
                  if (role === 'photographer') setPhotographer(place);
                  if (role === 'subject') setSubjectPlace(place);
                }}
                onRidge={setRidge}
                onRim={setSkyRim}
                onOptics={setOptics}
                onCompose={(draft) => {
                  composeDraft.current = draft;
                }}
                composeSeed={composeSeed}
                composeSeedToken={composeSeedToken}
              />
              <div className="field-tools">
                <RoadTools center={center} address={addressHit} onChange={setRoad} />
                <AiStatus places={ranked} usingHere={useMyLocation} />
                <form className="field-controls" onSubmit={findPlaces}>
                  <div className="control-search">
                    <label className="sr" htmlFor="region-name">
                      지역 검색
                    </label>
                    <input
                      id="region-name"
                      name="region"
                      value={query}
                      placeholder="지역, 오름, 해안 검색"
                      onChange={(event) => setQuery(event.target.value)}
                      autoComplete="off"
                    />
                    <button className="field-btn sea" type="submit">
                      찾기
                    </button>
                  </div>
                  {hits.length > 0 && (
                    <div className="control-hits">
                      {hits.map((hit) => (
                        <button key={hit.id} type="button" onClick={() => go(hit)}>
                          {hit.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="control-where">
                    <strong>{listTitle}</strong>
                    <span>{locationText}</span>
                  </div>
                  <label className="control-radius">
                    <span>반경 {prefs.radiusKm}km</span>
                    <input
                      type="range"
                      min={3}
                      max={30}
                      step={1}
                      value={prefs.radiusKm}
                      aria-label="반경"
                      onChange={(event) => {
                        const radiusKm = Number(event.target.value);
                        const next = { ...prefs, radiusKm };
                        setPrefs(next);
                        writeFieldPrefs({ ...next, useMyLocation });
                      }}
                      onMouseUp={() => void refresh(centerRef.current.lat, centerRef.current.lng, useMyLocation ? '내 주변' : regionTitle)}
                      onTouchEnd={() => void refresh(centerRef.current.lat, centerRef.current.lng, useMyLocation ? '내 주변' : regionTitle)}
                    />
                  </label>
                  <div className="control-actions">
                    <button className="field-btn" type="button" onClick={focusOnMe}>
                      내 위치
                    </button>
                    <button className="field-btn" type="button" onClick={useSaved}>
                      저장 지역
                    </button>
                    <button className="field-btn" type="button" onClick={saveCurrentRegion}>
                      이 지역 저장
                    </button>
                  </div>
                  <button
                    className="field-btn good"
                    type="button"
                    disabled={busy}
                    onClick={() => void refresh(center.lat, center.lng, useMyLocation ? '내 주변' : regionTitle)}
                  >
                    {busy ? '계산 중' : '이 지역 분석'}
                  </button>
                </form>
                {guideOpen && mapView && guideMatches(mapView, selectRequest, ranked) ? (
                  <div className="guide-column">
                    {guidePlaceCall(ranked, selectRequest) && <p className={`guide-call call-${guidePlaceCall(ranked, selectRequest)}`}>{callText(ranked, selectRequest)}</p>}
                    <GuidePanel
                      kicker={mapView.roleLabel}
                      name={mapView.name}
                      address={mapView.address}
                      time={mapView.time}
                      coords={mapView.coords}
                      lead={mapView.guide.lead}
                      blocks={mapView.guide.blocks}
                      role={mapView.role}
                      markSelection
                      onClose={() => setGuideOpen(false)}
                    />
                    <p className="origin-link">
                      이번 주 원문 ·{' '}
                      <a href={pick.url} target="_blank" rel="noopener noreferrer">
                        페이지 열기
                      </a>
                    </p>
                    <p className="origin-note">자리 안내는 위 섹션이 기준입니다. 사진은 원문 페이지에서만 봅니다.</p>
                    {mapView.role !== 'point' && (
                      <button className="field-btn good" type="button" onClick={() => void saveMineFromGuide()}>
                        내 자리로 저장
                      </button>
                    )}
                  </div>
                ) : (
                  <RankList title={listTitle} status={status} busy={busy} places={ranked} onOpen={openPlace} />
                )}
                <PublicNotes
                  placeName={inJejuBox(center.lat, center.lng) || isJeju(regionName) ? '제주' : regionName}
                  center={center}
                  radiusKm={prefs.radiusKm}
                  nearbyNames={ranked.map((place) => place.name)}
                />
              </div>
            </div>
          </div>
        )}
        {shown === 'ar' && (
          <ArView
            place={photographer ?? { lat: center.lat, lng: center.lng }}
            namedPlace={photographer !== null}
            optics={optics}
          />
        )}
        {shown === 'book' && (
          <ReferenceBook
            pick={{ ...pick, scene: weeklyShown }}
            known={KNOWN_REFERENCES.filter((item) => item.id !== pick.id)}
            added={references.map((item) => ({ item, brief: describeAdded(item.url, item.source) }))}
            urlDraft={urlDraft}
            urlError={urlError}
            onUrl={setUrlDraft}
            onAdd={addReference}
            onChoose={chooseScene}
            onRemove={removeReference}
            onThumbMeta={patchReferenceThumb}
            onOpenMapTab={() => setTab('map')}
          />
        )}
        {shown === 'events' && (
          <EventsPanel
            now={now}
            saved={sync.points}
            onOpenMap={(place) => {
              setUseMyLocation(false);
              setCenter({ lat: place.lat, lng: place.lng });
              setRegionTitle(place.name);
              setFly({ lat: place.lat, lng: place.lng, token: Date.now() });
              setTab('map');
              void refresh(place.lat, place.lng, place.name);
            }}
          />
        )}
        {shown === 'mine' && (
          <MyPlaces
            points={sync.points}
            focusPointId={scheduleFocusId}
            scheduleToken={scheduleToken}
            uid={session.uid}
            onAnalyze={openPoint}
            onSaveCurrent={() => void saveCurrentMapPoint()}
            onDelete={(point) => {
              void sync.removePoint(point.id);
            }}
          />
        )}
        {shown === 'settings' && (
          <SettingsScreen session={session} preferScenes={prefs.preferScenes} onToggleScene={toggleScene} status={status} />
        )}
      </div>
      {whenMode ? (
        <WhenPanel
          mode={whenMode}
          mapInput={photographer && subjectPlace ? { photographer, subject: subjectPlace, optics } : null}
          mapCenter={readMapCenter.current?.() ?? center}
          optics={optics}
          onClose={() => setWhenMode(null)}
        />
      ) : null}
      <nav className="tabbar" aria-label="화면 이동">
        <Nav tab={shown} onTab={setTab} includeAr={phone} />
      </nav>
    </main>
  );
}

function Nav({ tab, onTab, includeAr = false }: { tab: Tab; onTab: (tab: Tab) => void; includeAr?: boolean }) {
  const items: { id: Tab; label: string; icon: ReactNode }[] = [
    { id: 'map', label: '지도', icon: <NavIcon kind="map" /> },
    ...(includeAr ? [{ id: 'ar' as const, label: 'AR', icon: <NavIcon kind="ar" /> }] : []),
    { id: 'book', label: '참고', icon: <NavIcon kind="book" /> },
    { id: 'events', label: '이벤트', icon: <NavIcon kind="events" /> },
    { id: 'mine', label: '내 자리', icon: <NavIcon kind="mine" /> },
    { id: 'settings', label: '설정', icon: <NavIcon kind="settings" /> },
  ];
  return (
    <>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={tab === item.id ? 'on' : ''}
          data-tab={item.id}
          aria-pressed={tab === item.id}
          onClick={() => {
            if (item.id === 'ar') {
              askForArCamera();
              askForArOrientation();
            }
            onTab(item.id);
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </>
  );
}

function NavIcon({ kind }: { kind: Tab }) {
  if (kind === 'map') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5 9 4.5Z" />
        <path d="M9 4.5v13M15 6.5v13" />
      </svg>
    );
  }
  if (kind === 'ar') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    );
  }
  if (kind === 'book') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 5.5h9.5A2.5 2.5 0 0 1 17 8v11.5H7.5A2.5 2.5 0 0 0 5 22" />
        <path d="M5 5.5V22" />
      </svg>
    );
  }
  if (kind === 'events') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M8 3.5v3M16 3.5v3M4 10h16" />
      </svg>
    );
  }
  if (kind === 'mine') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10Z" />
        <circle cx="12" cy="11" r="2.2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.8 6.4l1.6 1.6M17.6 16l1.6 1.6M3.5 12h2.2M18.3 12h2.2M4.8 17.6l1.6-1.6M17.6 8l1.6-1.6" />
    </svg>
  );
}

/** 아이폰 너비입니다. 아이패드와 맥의 넓은 창은 왼쪽 목록을 씁니다. */
function usePhoneLayout(): boolean {
  const query = '(max-width: 899px) and (max-height: 699px), (max-width: 743px)';
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const apply = () => setPhone(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);
  return phone;
}

function guidePlaceCall(places: RankedPlace[], request: { kind: 'spot'; osm: string } | { kind: 'point'; id: string } | null): string {
  const place = request ? places.find((item) => (request.kind === 'spot' ? item.id === request.osm : item.pointId === request.id)) : undefined;
  return place?.call ?? '';
}

function callText(places: RankedPlace[], request: { kind: 'spot'; osm: string } | { kind: 'point'; id: string } | null): string {
  const place = request ? places.find((item) => (request.kind === 'spot' ? item.id === request.osm : item.pointId === request.id)) : undefined;
  return place?.callTitle ?? '';
}

function guideMatches(
  view: SelectionView,
  request: { kind: 'spot'; osm: string } | { kind: 'point'; id: string } | null,
  places: RankedPlace[],
): boolean {
  if (!request) return false;
  if (request.kind === 'point') {
    if (view.role !== 'point') return false;
    const place = places.find((item) => item.pointId === request.id);
    return place ? view.name === place.name : Boolean(view.name);
  }
  const place = places.find((item) => item.id === request.osm);
  if (!place) return false;
  return view.role !== 'point' && view.name === place.name;
}

function viewKey(view: SelectionView | null): string {
  if (!view) return '';
  return `${view.role}|${view.name}|${view.time}|${view.address}|${view.guide.lead}|${view.guide.blocks.map((block) => block.heading + block.body).join('|')}`;
}

function shortTitle(label: string): string {
  const parts = label
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[0] || label;
}
