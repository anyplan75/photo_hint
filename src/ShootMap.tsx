import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CAMERA_FOV_MM,
  CAMERA_SENSORS,
  FOV_LINE_COLOR,
  MOON_MARK_COLOR,
  SUN_MARK_COLOR,
  fieldOfView,
  pointFromBearing,
  rimPoint,
  type CameraSensor,
  type SkyRim,
} from './sightline';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { shootingGuide, type GuideBlock } from './guide';
import { mapboxPublicToken } from './mapbox-token';
import { forwardAddress, type AddressHit, type RoadOverlay } from './map-tools';
import { reverseAddress } from './search';
import type { WindowKind } from './places';
import { recommendTime, sunPlan } from './recommend';
import { bearingDegrees, distanceMeters } from './geo';
import { cardinal, type RankedSpot, type SceneChoice } from './region-places';
import type { ShootPoint } from './shoot-points';
import { useSyncedShootPoints, type SyncMode } from './use-shoot-points';

export type PinSelection = { kind: 'spot'; osm: string } | { kind: 'point'; id: string };

export interface SelectionView {
  role: 'weekly' | 'place' | 'point';
  roleLabel: string;
  name: string;
  address: string;
  time: string;
  coords: string;
  guide: { lead: string; blocks: GuideBlock[] };
}

type MapView = '2d' | '3d';

const DEM_SOURCE = 'geuttae-dem';
const HILLSHADE_LAYER = 'geuttae-hillshade';
const CONTOUR_SOURCE = 'geuttae-contour';
const CONTOUR_LAYER = 'geuttae-contour-line';
const BUILDINGS_LAYER = 'geuttae-3d-buildings';
const ROUTE_SOURCE = 'geuttae-route';
const ROUTE_LAYER = 'geuttae-route-line';
const SNAP_SOURCE = 'geuttae-snap-link';
const SNAP_LAYER = 'geuttae-snap-link';
const SIGHT_SOURCE = 'geuttae-sight';
const SIGHT_LAYER = 'geuttae-sight-line';
const SUN_RAY_SOURCE = 'geuttae-sun-ray';
const SUN_RAY_LAYER = 'geuttae-sun-ray';
const MOON_RAY_SOURCE = 'geuttae-moon-ray';
const MOON_RAY_LAYER = 'geuttae-moon-ray';
/** 지도에 그리는 대표 화각 콘은 켠 렌즈 중 가장 넓은 1개만입니다. */
const MAX_FOV_CONES = 1;

export function ShootMap({
  region,
  center,
  myLocation = null,
  spots,
  activeOsm,
  onSelect,
  onPick,
  scene,
  basis,
  windowKind,
  now,
  sessionReady,
  uid,
  onView,
  onOpenGuide,
  dismissPoint = 0,
  bare = false,
  fly = null,
  onDrag,
  selectRequest = null,
  external = null,
  onPointSaved,
  compositionForSave,
  road = null,
  sight = null,
  bindCenter,
  onMoveSight,
  rim = null,
  onAddress,
  sensor = CAMERA_SENSORS[0],
  focals = [...CAMERA_FOV_MM],
  phone = false,
}: {
  region: string;
  center: { lat: number; lng: number } | null;
  /** GPS 현재 위치. 있으면 지도에 내 위치 마커를 그립니다. */
  myLocation?: { lat: number; lng: number } | null;
  spots: RankedSpot[];
  activeOsm: string;
  onSelect: (osm: string) => void;
  /** 추천·저장 핀을 고르거나 선택을 지울 때 바깥 화면에 알립니다. */
  onPick?: (selection: PinSelection | null) => void;
  scene: SceneChoice | null;
  basis: string;
  windowKind: WindowKind;
  now: Date;
  sessionReady: boolean;
  uid: string | null;
  /** 고른 핀의 짧은 안내를 지도 밖 칸으로 넘깁니다. */
  onView?: (view: SelectionView | null) => void;
  /** 핀을 누르면 안내 칸으로 돌아갑니다. */
  onOpenGuide?: () => void;
  /** 저장한 지점 안내를 닫고 이번 주 자리로 돌아갑니다. */
  dismissPoint?: number;
  /** 지도만 채웁니다. 점수 목록과 계정 문장은 바깥 화면이 맡습니다. */
  bare?: boolean;
  fly?: { lat: number; lng: number; token: number } | null;
  onDrag?: (lat: number, lng: number) => void;
  selectRequest?: PinSelection | null;
  external?: {
    points: ShootPoint[];
    mode: SyncMode;
    error: string | null;
    addPoint: (point: ShootPoint) => Promise<void>;
    removePoint: (id: string) => Promise<void>;
  } | null;
  /** 이름을 붙여 저장한 직후입니다. 촬영 일정을 만들 때 씁니다. */
  onPointSaved?: (point: ShootPoint) => void;
  /** 지도에서 이름 붙여 저장할 때 붙일 구도입니다. */
  compositionForSave?: () => ShootPoint['composition'] | undefined;
  /** 주소 위치, 길에 붙인 점, 두 지점 사이 길입니다. 지도 위 조작 칸은 아닙니다. */
  road?: RoadOverlay | null;
  /** 작가·대상·능선입니다. 조작 칸은 지도 밖에 둡니다. */
  sight?: {
    photographer: { lat: number; lng: number } | null;
    subject: { lat: number; lng: number } | null;
    ridge: { lat: number; lng: number } | null;
  } | null;
  /** 버튼을 누를 때 지도 가운데를 읽습니다. */
  bindCenter?: (read: (() => { lat: number; lng: number } | null) | null) => void;
  /** 작가·피사체 핀을 끌면 시선 위치를 바꿉니다. */
  onMoveSight?: (role: 'photographer' | 'subject', lat: number, lng: number) => void;
  /** 해와 달의 방위입니다. 지도 테두리에 둡니다. */
  rim?: SkyRim | null;
  /** 지도 왼쪽 위 주소 검색이 고른 위치입니다. */
  onAddress?: (hit: AddressHit) => void;
  /** 화각 부채꼴에 쓰는 센서입니다. */
  sensor?: CameraSensor;
  /** 켠 초점거리입니다. 지도에는 그중 넓은 1~2개만 그립니다. */
  focals?: number[];
  /** 아이폰에서는 주소 칸을 접어 두고, 검색 버튼을 눌러야 엽니다. */
  phone?: boolean;
}) {
  const token = mapboxPublicToken();
  const canvas = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const roadMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const roadHold = useRef(false);
  const onSelectRef = useRef(onSelect);
  const onPickRef = useRef(onPick);
  const fitted = useRef('');
  onSelectRef.current = onSelect;
  onPickRef.current = onPick;
  const internal = useSyncedShootPoints(region, uid, sessionReady, external === null);
  const points = external?.points ?? internal.points;
  const mode = external?.mode ?? internal.mode;
  const syncError = external?.error ?? internal.error;
  const addPoint = external?.addPoint ?? internal.addPoint;
  const removePoint = external?.removePoint ?? internal.removePoint;
  const onDragRef = useRef(onDrag);
  onDragRef.current = onDrag;
  const bindCenterRef = useRef(bindCenter);
  bindCenterRef.current = bindCenter;
  const onMoveSightRef = useRef(onMoveSight);
  onMoveSightRef.current = onMoveSight;
  const compositionForSaveRef = useRef(compositionForSave);
  compositionForSaveRef.current = compositionForSave;
  const onAddressRef = useRef(onAddress);
  onAddressRef.current = onAddress;
  const rimRef = useRef(rim);
  rimRef.current = rim;
  const sensorRef = useRef(sensor);
  sensorRef.current = sensor;
  const focalsRef = useRef(focals);
  focalsRef.current = focals;
  const rayMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const sightMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const authorMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const subjectMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const ridgeMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const measureMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const skipSightFit = useRef(false);
  const [draft, setDraft] = useState<{ lat: number; lng: number; x: number; y: number } | null>(null);
  const [name, setName] = useState('');
  const [pointError, setPointError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PinSelection | null>(null);
  const ignoreMapClick = useRef(false);
  const onViewRef = useRef(onView);
  const onOpenGuideRef = useRef(onOpenGuide);
  const activeOsmRef = useRef(activeOsm);
  onViewRef.current = onView;
  onOpenGuideRef.current = onOpenGuide;
  activeOsmRef.current = activeOsm;
  function holdMapClick() {
    ignoreMapClick.current = true;
    window.setTimeout(() => {
      ignoreMapClick.current = false;
    }, 0);
  }
  const [pointAddress, setPointAddress] = useState<{ id: string; text: string | null } | null>(null);
  const [mapBearing, setMapBearing] = useState(0);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<MapView>('2d');
  const [pitch, setPitch] = useState(0);
  const sightFitRef = useRef('');
  const viewRef = useRef<MapView>('2d');
  const viewReady = useRef(false);
  viewRef.current = view;

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const measure = () => setFrameSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [token]);

  useEffect(() => {
    setDraft(null);
    setName('');
    setPointError(null);
    setSelected(null);
    fitted.current = '';
    roadHold.current = false;
  }, [region]);

  useEffect(() => {
    if (!activeOsm) return;
    setSelected((current) => {
      if (current?.kind === 'point') return current;
      if (current?.kind === 'spot' && current.osm === activeOsm) return current;
      return { kind: 'spot', osm: activeOsm };
    });
  }, [activeOsm]);

  useEffect(() => {
    if (dismissPoint === 0) return;
    const osm = activeOsmRef.current;
    setSelected(osm ? { kind: 'spot', osm } : null);
  }, [dismissPoint]);

  const selectKey = selectRequest ? (selectRequest.kind === 'spot' ? `spot:${selectRequest.osm}` : `point:${selectRequest.id}`) : '';
  const selectRef = useRef(selectRequest);
  selectRef.current = selectRequest;
  useEffect(() => {
    const request = selectRef.current;
    if (!request) return;
    setSelected(request);
    setDraft(null);
    setName('');
  }, [selectKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fly) return;
    const tilted = viewRef.current === '3d';
    const camera = tilted ? { pitch: 60, bearing: -17 } : { pitch: 0, bearing: 0 };
    map.easeTo({ center: [fly.lng, fly.lat], zoom: Math.max(map.getZoom(), 10), duration: 500, ...camera });
  }, [fly?.token]);

  useEffect(() => {
    const element = canvas.current;
    if (!token || !element) return;
    mapboxgl.accessToken = token;
    const map = new mapboxgl.Map({
      accessToken: token,
      container: element,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: center ? [center.lng, center.lat] : [126.55, 33.38],
      zoom: center ? 9 : 8,
      attributionControl: false,
    });
    map.addControl(new mapboxgl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    map.on('pitch', () => setPitch(Math.round(map.getPitch())));
    const rememberBearing = () => setMapBearing(map.getBearing());
    map.on('rotate', rememberBearing);
    const hideMapChrome = () => {
      ensureTerrainLayers(map);
      hideStylePois(map);
      for (const node of map.getContainer().querySelectorAll(
        '.mapboxgl-ctrl-attrib, .mapboxgl-ctrl-attrib-button, .mapboxgl-ctrl-logo, .mapboxgl-compact-show, .mapboxgl-ctrl-bottom-right',
      )) {
        node.remove();
      }
    };
    map.on('load', () => {
      rememberBearing();
      hideMapChrome();
    });
    map.on('style.load', hideMapChrome);
    const chromeWatch = new MutationObserver(hideMapChrome);
    chromeWatch.observe(map.getContainer(), { childList: true, subtree: true });
    map.on('dragend', () => {
      const next = map.getCenter();
      onDragRef.current?.(next.lat, next.lng);
    });
    map.on('click', (event) => {
      const target = event.originalEvent.target;
      if (ignoreMapClick.current) {
        ignoreMapClick.current = false;
        return;
      }
      if (target instanceof Element && target.closest('.map-pin, .map-info, .map-pick, .map-search, .point-save')) return;
    });
    map.on('contextmenu', (event) => {
      event.preventDefault();
      const target = event.originalEvent.target;
      if (target instanceof Element && target.closest('.map-pin, .map-info, .map-pick, .map-search, .point-save')) return;
      setDraft({ lat: event.lngLat.lat, lng: event.lngLat.lng, x: event.point.x, y: event.point.y });
      setName('');
      setPointError(null);
    });
    const blockMenu = (event: Event) => event.preventDefault();
    map.getCanvas().addEventListener('contextmenu', blockMenu);
    mapRef.current = map;
    bindCenterRef.current?.(() => {
      const current = map.getCenter();
      return { lat: current.lat, lng: current.lng };
    });
    viewReady.current = false;
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(element);
    const frame = window.requestAnimationFrame(() => map.resize());
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      chromeWatch.disconnect();
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      sightMarkersRef.current.forEach((marker) => marker.remove());
      sightMarkersRef.current = [];
      authorMarkerRef.current = null;
      subjectMarkerRef.current = null;
      ridgeMarkerRef.current = null;
      measureMarkerRef.current = null;
      map.getCanvas().removeEventListener('contextmenu', blockMenu);
      bindCenterRef.current?.(null);
      map.remove();
      mapRef.current = null;
    };
  }, [token]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !token) return;
    const apply = () => {
      const animate = viewReady.current;
      viewReady.current = true;
      applyView(map, viewRef.current, animate);
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
    return () => {
      map.off('load', apply);
    };
  }, [token, view]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !token) return;
    const draw = () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      const bounds = new mapboxgl.LngLatBounds();
      if (myLocation) {
        markersRef.current.push(hereMarker(map, myLocation.lat, myLocation.lng));
        const anchor = center ?? (spots[0] ? { lat: spots[0].lat, lng: spots[0].lng } : null);
        const nearAnchor =
          !anchor || distanceMeters(myLocation.lat, myLocation.lng, anchor.lat, anchor.lng) < 45000;
        if (nearAnchor) bounds.extend([myLocation.lng, myLocation.lat]);
      }
      for (const spot of spots) {
        bounds.extend([spot.lng, spot.lat]);
        const picked = selected?.kind === 'spot' && selected.osm === spot.osm;
        markersRef.current.push(
          placeMarker(map, spot, spot.osm === activeOsm, picked, () => {
            holdMapClick();
            const next = { kind: 'spot' as const, osm: spot.osm };
            setSelected(next);
            setDraft(null);
            setName('');
            onSelectRef.current(spot.osm);
            onPickRef.current?.(next);
            onOpenGuideRef.current?.();
          }),
        );
      }
      for (const point of points) {
        bounds.extend([point.lng, point.lat]);
        const picked = selected?.kind === 'point' && selected.id === point.id;
        markersRef.current.push(
          userMarker(map, point, picked, () => {
            holdMapClick();
            const next = { kind: 'point' as const, id: point.id };
            setSelected(next);
            setDraft(null);
            setName('');
            onPickRef.current?.(next);
            onOpenGuideRef.current?.();
          }),
        );
      }
      if (draft) {
        markersRef.current.push(draftMarker(map, draft.lat, draft.lng));
      }
      const hereKey = myLocation ? `${myLocation.lat.toFixed(5)},${myLocation.lng.toFixed(5)}` : '';
      const fitKey = `${region}:${hereKey}:${spots.map((spot) => spot.osm).join(',')}:${points.map((point) => point.id).join(',')}`;
      if (!roadHold.current && fitted.current !== fitKey) {
        fitted.current = fitKey;
        const tilted = viewRef.current === '3d';
        const camera = tilted ? { pitch: 60, bearing: -17 } : { pitch: 0, bearing: 0 };
        if (!bounds.isEmpty()) {
          const onlyHere = Boolean(myLocation) && spots.length === 0 && points.length === 0;
          map.fitBounds(bounds, {
            padding: 48,
            maxZoom: onlyHere ? 13 : 11,
            duration: 0,
            ...camera,
          });
        } else if (center) map.jumpTo({ center: [center.lng, center.lat], zoom: 9, ...camera });
      }
    };
    if (map.isStyleLoaded()) draw();
    else map.once('load', draw);
    return () => {
      map.off('load', draw);
    };
  }, [token, region, center, myLocation, spots, activeOsm, points, draft, selected]);

  const roadKey = road
    ? `${road.frame}|${road.address?.lng ?? ''},${road.address?.lat ?? ''}|${road.raw?.lng ?? ''},${road.raw?.lat ?? ''}|${road.snapped?.lng ?? ''},${road.snapped?.lat ?? ''}|${road.route?.length ?? 0}`
    : '';
  const roadRef = useRef(road);
  roadRef.current = road;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !token) return;
    const drawRoad = () => {
      const overlay = roadRef.current;
      roadMarkersRef.current.forEach((marker) => marker.remove());
      roadMarkersRef.current = [];
      if (!overlay || overlay.frame === 0) {
        roadHold.current = false;
        setLine(map, ROUTE_SOURCE, ROUTE_LAYER, null, false);
        setLine(map, SNAP_SOURCE, SNAP_LAYER, null, true);
        return;
      }
      roadHold.current = true;
      if (overlay.address) {
        roadMarkersRef.current.push(roadMarker(map, overlay.address.lat, overlay.address.lng, 'map-pin address', overlay.address.label, { addressPin: overlay.address.label }));
      }
      if (overlay.raw) {
        roadMarkersRef.current.push(roadMarker(map, overlay.raw.lat, overlay.raw.lng, 'map-pin raw', '흔들리는 점', { rawPin: 'true' }));
      }
      if (overlay.snapped) {
        roadMarkersRef.current.push(roadMarker(map, overlay.snapped.lat, overlay.snapped.lng, 'map-pin snapped', '길에 붙인 점', { snappedPin: 'true' }));
      }
      setLine(map, ROUTE_SOURCE, ROUTE_LAYER, overlay.route, false);
      const snapLink =
        overlay.raw && overlay.snapped ? ([[overlay.raw.lng, overlay.raw.lat], [overlay.snapped.lng, overlay.snapped.lat]] as [number, number][]) : null;
      setLine(map, SNAP_SOURCE, SNAP_LAYER, snapLink, true);
      const bounds = new mapboxgl.LngLatBounds();
      if (overlay.address) bounds.extend([overlay.address.lng, overlay.address.lat]);
      if (overlay.raw) bounds.extend([overlay.raw.lng, overlay.raw.lat]);
      if (overlay.snapped) bounds.extend([overlay.snapped.lng, overlay.snapped.lat]);
      for (const pair of overlay.route ?? []) bounds.extend(pair);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 72, maxZoom: overlay.route && overlay.route.length > 1 ? 13.5 : 16, duration: 700 });
    };
    if (map.isStyleLoaded()) drawRoad();
    else {
      const once = () => {
        if (!map.isStyleLoaded()) return;
        map.off('idle', once);
        drawRoad();
      };
      map.on('idle', once);
      return () => {
        map.off('idle', once);
      };
    }
  }, [token, roadKey]);

  const sightKey = sight
    ? `${sight.photographer?.lng ?? ''},${sight.photographer?.lat ?? ''}|${sight.subject?.lng ?? ''},${sight.subject?.lat ?? ''}|${sight.ridge?.lng ?? ''},${sight.ridge?.lat ?? ''}`
    : '';
  const sightRef = useRef(sight);
  sightRef.current = sight;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !token) return;
    const drawSight = () => {
      const overlay = sightRef.current;
      if (!overlay) {
        authorMarkerRef.current?.remove();
        authorMarkerRef.current = null;
        subjectMarkerRef.current?.remove();
        subjectMarkerRef.current = null;
        ridgeMarkerRef.current?.remove();
        ridgeMarkerRef.current = null;
        measureMarkerRef.current?.remove();
        measureMarkerRef.current = null;
        sightMarkersRef.current = [];
        setLine(map, SIGHT_SOURCE, SIGHT_LAYER, null, true);
        return;
      }
      authorMarkerRef.current = upsertSightMarker(
        map,
        authorMarkerRef.current,
        overlay.photographer,
        'author',
        '작가',
        (lat, lng) => {
          skipSightFit.current = true;
          onMoveSightRef.current?.('photographer', lat, lng);
        },
      );
      subjectMarkerRef.current = upsertSightMarker(
        map,
        subjectMarkerRef.current,
        overlay.subject,
        'subject',
        '피사체',
        (lat, lng) => {
          skipSightFit.current = true;
          onMoveSightRef.current?.('subject', lat, lng);
        },
      );
      ridgeMarkerRef.current = upsertSightMarker(map, ridgeMarkerRef.current, overlay.ridge, 'ridge', '능선');
      const line =
        overlay.photographer && overlay.subject
          ? ([[overlay.photographer.lng, overlay.photographer.lat], [overlay.subject.lng, overlay.subject.lat]] as [number, number][])
          : null;
      setLine(map, SIGHT_SOURCE, SIGHT_LAYER, line, false, '#F1F5F9', 2);
      if (line && overlay.photographer && overlay.subject) {
        const midLat = (overlay.photographer.lat + overlay.subject.lat) / 2;
        const midLng = (overlay.photographer.lng + overlay.subject.lng) / 2;
        const meters = distanceMeters(overlay.photographer.lat, overlay.photographer.lng, overlay.subject.lat, overlay.subject.lng);
        const bearing = bearingDegrees(overlay.photographer.lat, overlay.photographer.lng, overlay.subject.lat, overlay.subject.lng);
        const distanceLabel = meters < 950 ? `${Math.round(meters)}m` : `${(meters / 1000).toFixed(2)}km`;
        const label = `거리 ${distanceLabel} · 방위 ${bearing.toFixed(0)}°`;
        if (measureMarkerRef.current) {
          measureMarkerRef.current.setLngLat([midLng, midLat]);
          const el = measureMarkerRef.current.getElement();
          el.textContent = label;
          el.title = label;
        } else {
          measureMarkerRef.current = rayTag(map, midLat, midLng, label, '#F1F5F9', {
            sightMeasure: 'true',
          });
        }
      } else {
        measureMarkerRef.current?.remove();
        measureMarkerRef.current = null;
      }
      sightMarkersRef.current = [authorMarkerRef.current, subjectMarkerRef.current, ridgeMarkerRef.current, measureMarkerRef.current].filter(
        (marker): marker is mapboxgl.Marker => marker !== null,
      );
      const pairKey = line ? `${line[0].join(',')}|${line[1].join(',')}` : '';
      if (line && sightFitRef.current !== pairKey) {
        sightFitRef.current = pairKey;
        const skip = skipSightFit.current;
        skipSightFit.current = false;
        if (!skip) {
          const bounds = new mapboxgl.LngLatBounds();
          bounds.extend(line[0]);
          bounds.extend(line[1]);
          map.fitBounds(bounds, { padding: 80, maxZoom: 13, duration: 600 });
        }
      }
    };
    if (map.isStyleLoaded()) drawSight();
    else map.once('load', drawSight);
    return () => {
      map.off('load', drawSight);
    };
  }, [token, sightKey]);

  const focalKey = [...focals].sort((a, b) => a - b).join(',');
  const rayKey = `${sight?.photographer?.lat ?? ''},${sight?.photographer?.lng ?? ''}|${sight?.subject?.lat ?? ''},${sight?.subject?.lng ?? ''}|${rim?.sun.azimuth ?? ''},${rim?.moon.azimuth ?? ''}|${sensor.id}|${focalKey}`;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !token) return;
    const drawRays = () => {
      if (!map.isStyleLoaded()) return;
      rayMarkersRef.current.forEach((marker) => marker.remove());
      rayMarkersRef.current = [];
      const overlay = sightRef.current;
      const origin = overlay?.photographer;
      const subject = overlay?.subject;
      const sky = rimRef.current;
      const chosen = sensorRef.current;
      const active = pickFovCones(focalsRef.current, chosen.widthMm);
      const known = new Set([...CAMERA_FOV_MM, ...focalsRef.current, ...active]);
      if (!origin || !sky) {
        setLine(map, SUN_RAY_SOURCE, SUN_RAY_LAYER, null, false, SUN_MARK_COLOR, 4);
        setLine(map, MOON_RAY_SOURCE, MOON_RAY_LAYER, null, false, MOON_MARK_COLOR, 4);
      } else {
        const sunEnd = rayEnd(map, origin, sky.sun.azimuth);
        const moonEnd = rayEnd(map, origin, sky.moon.azimuth);
        setLine(map, SUN_RAY_SOURCE, SUN_RAY_LAYER, [[origin.lng, origin.lat], [sunEnd.lng, sunEnd.lat]], false, SUN_MARK_COLOR, 2.5);
        setLine(map, MOON_RAY_SOURCE, MOON_RAY_LAYER, [[origin.lng, origin.lat], [moonEnd.lng, moonEnd.lat]], false, MOON_MARK_COLOR, 2.5);
        const sunLabel = pointFromBearing(origin.lat, origin.lng, sky.sun.azimuth, edgeMeters(map, origin, sky.sun.azimuth) * 0.62);
        const moonLabel = pointFromBearing(origin.lat, origin.lng, sky.moon.azimuth, edgeMeters(map, origin, sky.moon.azimuth) * 0.62);
        rayMarkersRef.current.push(
          rayTag(map, sunLabel.lat, sunLabel.lng, `해 ${sky.sun.azimuth.toFixed(0)}°`, SUN_MARK_COLOR, { sunRay: 'true' }),
        );
        rayMarkersRef.current.push(
          rayTag(map, moonLabel.lat, moonLabel.lng, `달 ${sky.moon.azimuth.toFixed(0)}°`, MOON_MARK_COLOR, { moonRay: 'true' }),
        );
      }
      if (!origin || !subject) {
        for (const mm of known) {
          setLine(map, fovSource(mm), fovLayer(mm), null, false, FOV_LINE_COLOR, 1.25);
          setFovFill(map, fovFillSource(mm), fovFillLayer(mm), null);
        }
        return;
      }
      const bearing = bearingDegrees(origin.lat, origin.lng, subject.lat, subject.lng);
      const reach = edgeMeters(map, origin, bearing);
      for (const mm of known) {
        if (!active.includes(mm)) {
          setLine(map, fovSource(mm), fovLayer(mm), null, false, FOV_LINE_COLOR, 1.25);
          setFovFill(map, fovFillSource(mm), fovFillLayer(mm), null);
        }
      }
      // 대표 렌즈 1개 콘만 — 초점거리 숫자·다중 선 겹침을 막습니다.
      active.forEach((mm) => {
        const half = fieldOfView(mm, chosen.widthMm) / 2;
        const left = rayEnd(map, origin, bearing - half);
        const right = rayEnd(map, origin, bearing + half);
        const fan = fanPolygon(origin, bearing, half, reach);
        setFovFill(map, fovFillSource(mm), fovFillLayer(mm), fan);
        setLine(
          map,
          fovSource(mm),
          fovLayer(mm),
          [
            [left.lng, left.lat],
            [origin.lng, origin.lat],
            [right.lng, right.lat],
          ],
          false,
          FOV_LINE_COLOR,
          2,
        );
      });
    };
    if (map.isStyleLoaded()) drawRays();
    else map.once('load', drawRays);
    map.on('moveend', drawRays);
    return () => {
      map.off('load', drawRays);
      map.off('moveend', drawRays);
      rayMarkersRef.current.forEach((marker) => marker.remove());
      rayMarkersRef.current = [];
    };
  }, [token, rayKey]);

  async function savePoint(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!draft || !trimmed) return;
    const composition = compositionForSaveRef.current?.();
    const point: ShootPoint = {
      id: crypto.randomUUID(),
      region,
      name: trimmed,
      lat: draft.lat,
      lng: draft.lng,
      savedAt: new Date().toISOString(),
      ...(composition ? { composition } : {}),
    };
    try {
      await addPoint(point);
      setDraft(null);
      setName('');
      setPointError(null);
      onPointSaved?.(point);
    } catch {
      setPointError('계정에 저장하지 못했습니다. 다시 시도해 주세요.');
    }
  }

  const selectedPoint = selected?.kind === 'point' ? points.find((item) => item.id === selected.id) : undefined;
  useEffect(() => {
    if (!selectedPoint || !Number.isFinite(selectedPoint.lat) || !Number.isFinite(selectedPoint.lng)) return;
    const controller = new AbortController();
    const id = selectedPoint.id;
    setPointAddress({ id, text: null });
    void reverseAddress(selectedPoint.lat, selectedPoint.lng, controller.signal)
      .then((address) => {
        if (controller.signal.aborted) return;
        setPointAddress({ id, text: address ?? '' });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPointAddress({ id, text: '' });
      });
    return () => controller.abort();
  }, [selectedPoint?.id, selectedPoint?.lat, selectedPoint?.lng]);

  const selectionView = describeSelection({
    selected,
    spots,
    points,
    activeOsm,
    scene,
    basis,
    windowKind,
    now,
    pointAddress: pointAddress && selectedPoint && pointAddress.id === selectedPoint.id ? pointAddress.text : null,
  });
  const reported = selectionView
    ? `${selectionView.role}|${selectionView.name}|${selectionView.time}|${selectionView.address}|${selectionView.guide.lead}|${selectionView.guide.blocks.map((block) => block.heading).join(',')}`
    : '';
  const selectionViewRef = useRef(selectionView);
  selectionViewRef.current = selectionView;

  useEffect(() => {
    onViewRef.current?.(selectionViewRef.current);
  }, [reported]);

  return (
    <section
      className={bare ? 'shoot-map bare' : 'shoot-map panel'}
      aria-labelledby="map-title"
      data-map={token ? 'ready' : 'missing'}
      data-map-view={view}
      data-map-pitch={pitch}
      data-sync={mode}
      data-selected-place={selectionView?.name ?? ''}
      data-route={road?.route && road.route.length > 1 ? 'on' : 'off'}
      data-route-count={road?.route?.length ?? 0}
      data-sight-line={sight?.photographer && sight?.subject ? 'on' : 'off'}
      data-saved-count={points.length}
      data-point-draft={draft ? 'open' : 'closed'}
      data-sun-color={SUN_MARK_COLOR}
      data-moon-color={MOON_MARK_COLOR}
      data-fov-color={FOV_LINE_COLOR}
      data-fov={pickFovCones(focals, sensor.widthMm).join(',')}
    >
      <h2 id="map-title" className="sr">
        지도
      </h2>
      {token ? (
        <>
          <div className="map-frame" ref={frameRef}>
            <div ref={canvas} className="map-canvas" data-map-canvas data-terrain={view === '3d' ? 'on' : 'off'} />
            {rim && frameSize.width > 0 ? <MapRim rim={rim} bearing={mapBearing} width={frameSize.width} height={frameSize.height} /> : null}
            <MapAddressSearch phone={phone} center={center} onPick={(hit) => onAddressRef.current?.(hit)} />
            {draft ? (
              <form
                className="point-save"
                data-point-form
                style={{ left: clamp(draft.x, frameSize.width, 210), top: clamp(draft.y, frameSize.height, 132) }}
                onSubmit={savePoint}
                onMouseDown={(event) => event.stopPropagation()}
                onContextMenu={(event) => event.preventDefault()}
              >
                <p>
                  {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
                </p>
                <label className="sr" htmlFor="point-name">
                  지점 이름
                </label>
                <input
                  id="point-name"
                  name="point-name"
                  value={name}
                  placeholder="촬영 지점 이름"
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="off"
                  required
                />
                <button className="ghost slim" type="submit">
                  저장
                </button>
                <button className="ghost slim" type="button" onClick={() => setDraft(null)}>
                  취소
                </button>
              </form>
            ) : null}
            <div className="view-switch" role="group" aria-label="지도 보기">
              <button type="button" data-view="2d" aria-pressed={view === '2d'} className={view === '2d' ? 'on' : ''} onClick={() => setView('2d')}>
                2D 평면
              </button>
              <button type="button" data-view="3d" aria-pressed={view === '3d'} className={view === '3d' ? 'on' : ''} onClick={() => setView('3d')}>
                3D 입체
              </button>
            </div>
            <p className="map-legend map-legend-float" aria-label="지도 점 범례">
              <span>
                <span className="map-pin here" aria-hidden="true" /> 내 위치
              </span>
              <span>
                <span className="map-pin weekly" aria-hidden="true" /> 이번 주 선정
              </span>
              <span>
                <span className="map-pin" aria-hidden="true" /> 추천 장소
              </span>
              <span>
                <span className="map-pin mine" aria-hidden="true" /> 저장한 지점
              </span>
              <span>
                <span className="map-pin author" aria-hidden="true">
                  작
                </span>{' '}
                작가
              </span>
              <span>
                <span className="map-pin subject" aria-hidden="true">
                  피
                </span>{' '}
                피사체
              </span>
            </p>
            {selectionView ? (
              <aside className="map-pick" data-map-pick data-role={selectionView.role} aria-live="polite">
                <div className="map-pick-head">
                  <div>
                    <p className="map-pick-role">{selectionView.roleLabel}</p>
                    <h3 data-place>{selectionView.name}</h3>
                  </div>
                  <button
                    type="button"
                    className="map-info-close"
                    onClick={() => {
                      setSelected(null);
                      onPickRef.current?.(null);
                    }}
                  >
                    닫기
                  </button>
                </div>
                <p className="map-pick-meta" data-address>
                  {selectionView.address}
                </p>
                <p className="map-pick-meta">{selectionView.time}</p>
                <p className="map-pick-coords">{selectionView.coords}</p>
              </aside>
            ) : null}
          </div>
          {!bare && <p className="note">{syncNote(mode)}</p>}
          {!bare && (
            <p className="map-legend">
              <span className="map-pin weekly" aria-hidden="true" /> 이번 주 선정
              <span className="map-pin" aria-hidden="true" /> 추천 장소
              <span className="map-pin mine" aria-hidden="true" /> 저장한 지점
            </p>
          )}
          {(pointError || syncError) && <p className="note error">{pointError || syncError}</p>}
        </>
      ) : (
        <>
          <p data-map-note>지도를 표시하려면 Mapbox 공개 토큰이 필요합니다.</p>
        </>
      )}
      {!bare && points.length > 0 && (
        <ul className="user-points" data-user-points>
          {points.map((point) => (
            <li key={point.id} data-user-point={point.name}>
              <button
                type="button"
                className="point-name"
                aria-pressed={selected?.kind === 'point' && selected.id === point.id}
                onClick={() => {
                  const next = { kind: 'point' as const, id: point.id };
                  setSelected(next);
                  setDraft(null);
                  setName('');
                  onPick?.(next);
                  onOpenGuide?.();
                }}
              >
                {point.name}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selected?.kind === 'point' && selected.id === point.id) setSelected(null);
                  void removePoint(point.id);
                }}
              >
                빼기
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 평면은 위에서 내려다보는 지도이고, 입체는 기울인 지형과 건물입니다. 핀은 둘 다 남습니다. */
function applyView(map: mapboxgl.Map, view: MapView, animate: boolean): void {
  ensureTerrainLayers(map);
  const duration = animate ? (view === '3d' ? 650 : 450) : 0;
  if (view === '3d') {
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
    map.setTerrain({ source: DEM_SOURCE, exaggeration: 1.4 });
    showBuildings(map);
    map.setFog({
      color: 'rgb(18, 24, 34)',
      'high-color': 'rgb(36, 48, 68)',
      'horizon-blend': 0.06,
      'space-color': 'rgb(10, 14, 22)',
      'star-intensity': 0,
    });
    map.easeTo({ pitch: 60, bearing: -17, duration });
    map.getContainer().dataset.buildings = map.getLayer(BUILDINGS_LAYER) ? 'on' : 'off';
    return;
  }
  map.dragRotate.disable();
  map.touchZoomRotate.disableRotation();
  map.setTerrain(null);
  hideBuildings(map);
  map.setFog(null);
  map.easeTo({ pitch: 0, bearing: 0, duration });
  map.getContainer().dataset.buildings = 'off';
}

/** dark-v11 위에 음영·등고선을 올려 검은 빈 화면을 막습니다. */
function ensureTerrainLayers(map: mapboxgl.Map): void {
  if (!map.getSource(DEM_SOURCE)) {
    map.addSource(DEM_SOURCE, {
      type: 'raster-dem',
      url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
      tileSize: 512,
      maxzoom: 14,
    });
  }
  const before = firstSymbolLayerId(map);
  if (!map.getLayer(HILLSHADE_LAYER)) {
    map.addLayer(
      {
        id: HILLSHADE_LAYER,
        type: 'hillshade',
        source: DEM_SOURCE,
        paint: {
          'hillshade-exaggeration': 0.8,
          'hillshade-shadow-color': '#05070a',
          'hillshade-highlight-color': '#d5dde8',
          'hillshade-accent-color': '#7a8699',
        },
      },
      before,
    );
  } else {
    map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-exaggeration', 0.8);
    map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-highlight-color', '#d5dde8');
    map.setPaintProperty(HILLSHADE_LAYER, 'hillshade-accent-color', '#7a8699');
  }
  if (!map.getSource(CONTOUR_SOURCE)) {
    map.addSource(CONTOUR_SOURCE, {
      type: 'vector',
      url: 'mapbox://mapbox.mapbox-terrain-v2',
    });
  }
  if (!map.getLayer(CONTOUR_LAYER)) {
    map.addLayer(
      {
        id: CONTOUR_LAYER,
        type: 'line',
        source: CONTOUR_SOURCE,
        'source-layer': 'contour',
        minzoom: 8,
        paint: {
          'line-color': '#6f7a8c',
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            8,
            ['case', ['==', ['%', ['get', 'ele'], 100], 0], 1.0, 0.5],
            14,
            ['case', ['==', ['%', ['get', 'ele'], 100], 0], 1.6, 0.85],
          ],
          'line-opacity': 0.7,
        },
      },
      before,
    );
  } else {
    map.setPaintProperty(CONTOUR_LAYER, 'line-color', '#6f7a8c');
    map.setPaintProperty(CONTOUR_LAYER, 'line-opacity', 0.7);
  }
  // 육지·물 대비를 조금 올려 빈 검정처럼 보이지 않게 합니다.
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== 'fill' || !('source-layer' in layer)) continue;
    const sourceLayer = layer['source-layer'];
    if (sourceLayer === 'land' || sourceLayer === 'landcover' || sourceLayer === 'landuse') {
      try {
        map.setPaintProperty(layer.id, 'fill-color', '#1a1f28');
      } catch {
        /* 스타일 잠금 레이어는 건너뜁니다. */
      }
    }
  }
}

function firstSymbolLayerId(map: mapboxgl.Map): string | undefined {
  return map.getStyle()?.layers?.find((layer) => layer.type === 'symbol')?.id;
}

/** 켠 렌즈 중 화각이 넓은 순으로 최대 2개만 고릅니다. */
function pickFovCones(focals: number[], sensorWidthMm: number): number[] {
  const unique = [...new Set(focals.filter((mm) => mm > 0))];
  if (unique.length === 0) return [CAMERA_FOV_MM[0]];
  return unique
    .sort((a, b) => fieldOfView(b, sensorWidthMm) - fieldOfView(a, sensorWidthMm))
    .slice(0, MAX_FOV_CONES);
}

function extrusionIds(map: mapboxgl.Map): string[] {
  return (map.getStyle()?.layers ?? [])
    .filter((layer) => layer.type === 'fill-extrusion' && 'source-layer' in layer && layer['source-layer'] === 'building')
    .map((layer) => layer.id);
}

function showBuildings(map: mapboxgl.Map): void {
  const existing = extrusionIds(map);
  if (existing.length > 0) {
    for (const id of existing) map.setLayoutProperty(id, 'visibility', 'visible');
    return;
  }
  const layers = map.getStyle()?.layers ?? [];
  const withBuildings = layers.find((layer) => 'source-layer' in layer && layer['source-layer'] === 'building' && 'source' in layer);
  const source =
    withBuildings && 'source' in withBuildings && typeof withBuildings.source === 'string'
      ? withBuildings.source
      : map.getSource('composite')
        ? 'composite'
        : null;
  if (!source) return;
  const labelLayerId = layers.find((layer) => layer.type === 'symbol' && layer.layout && 'text-field' in layer.layout)?.id;
  try {
    map.addLayer(
      {
        id: BUILDINGS_LAYER,
        source,
        'source-layer': 'building',
        filter: ['any', ['==', ['get', 'extrude'], true], ['==', ['get', 'extrude'], 'true']],
        type: 'fill-extrusion',
        minzoom: 14,
        paint: {
          'fill-extrusion-color': '#1A1F27',
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.05, ['get', 'height']],
          'fill-extrusion-base': ['get', 'min_height'],
          'fill-extrusion-opacity': 0.7,
        },
      },
      labelLayerId,
    );
  } catch {
    // 이 지도 스타일에 건물 층이 없으면 지형만 기울입니다.
  }
}

function savedPointAddress(point: ShootPoint, lookedUp: string | null): string {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return '이 지점에 적어 둔 주소는 없습니다.';
  if (lookedUp === null) return '주소를 찾는 중입니다.';
  return lookedUp || '주소를 찾지 못했습니다.';
}

function hideBuildings(map: mapboxgl.Map): void {
  for (const id of extrusionIds(map)) map.setLayoutProperty(id, 'visibility', 'none');
}

/** 맵박스 스타일 POI·지명 점은 앱 핀처럼 보이지만 눌러도 반응이 없습니다. 숨깁니다. */
function hideStylePois(map: mapboxgl.Map): void {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type !== 'symbol' && layer.type !== 'circle') continue;
    if (!/poi|place-|settlement|transit|airport|rail|natural-point|waterway-label|road-label/i.test(layer.id)) continue;
    try {
      map.setLayoutProperty(layer.id, 'visibility', 'none');
    } catch {
      /* 레이어가 잠시 없으면 건너뜁니다. */
    }
  }
}

function syncNote(mode: 'local' | 'syncing' | 'synced' | 'error'): string {
  if (mode === 'synced') return '저장한 지점은 이 계정에 올라갑니다. 같은 아이디로 맥, 아이폰, 웹사이트에서 보입니다.';
  if (mode === 'syncing') return '계정에 저장된 촬영 지점을 맞추는 중입니다.';
  if (mode === 'error') return '계정과 맞추지 못했습니다. 로그인하지 않은 복사본은 계정을 덮어쓰지 않습니다.';
  return '로그인하지 않으면 이 브라우저에만 남습니다. 이렇게 남긴 복사본은 계정을 덮어쓰지 않습니다.';
}

function hereMarker(map: mapboxgl.Map, lat: number, lng: number): mapboxgl.Marker {
  const element = document.createElement('div');
  element.className = 'map-pin here';
  element.dataset.pinRole = 'here';
  element.title = '내 위치';
  element.setAttribute('aria-label', '내 위치');
  const pulse = document.createElement('span');
  pulse.className = 'map-pin-here-pulse';
  pulse.setAttribute('aria-hidden', 'true');
  element.appendChild(pulse);
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
}

function placeMarker(map: mapboxgl.Map, spot: RankedSpot, weekly: boolean, picked: boolean, onPick: () => void): mapboxgl.Marker {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = weekly ? 'map-pin weekly' : 'map-pin';
  if (picked) element.classList.add('picked');
  element.dataset.pin = spot.name;
  element.dataset.pinRole = weekly ? 'weekly' : 'place';
  const roleLabel = weekly ? '이번 주 선정' : '추천 장소';
  element.title = `${roleLabel}: ${spot.name}`;
  element.setAttribute('aria-label', `${roleLabel}: ${spot.name}`);
  element.setAttribute('aria-pressed', picked ? 'true' : 'false');
  if (picked) {
    const label = document.createElement('span');
    label.className = 'map-pin-label';
    label.textContent = spot.name;
    element.appendChild(label);
  }
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onPick();
  });
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([spot.lng, spot.lat]).addTo(map);
}

function userMarker(map: mapboxgl.Map, point: ShootPoint, picked: boolean, onPick: () => void): mapboxgl.Marker {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = picked ? 'map-pin mine picked' : 'map-pin mine';
  element.dataset.userPin = point.name;
  element.title = `저장한 지점: ${point.name}`;
  element.setAttribute('aria-label', `저장한 지점: ${point.name}`);
  element.setAttribute('aria-pressed', picked ? 'true' : 'false');
  if (picked) {
    const label = document.createElement('span');
    label.className = 'map-pin-label';
    label.textContent = point.name;
    element.appendChild(label);
  }
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onPick();
  });
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([point.lng, point.lat]).addTo(map);
}

function roadMarker(
  map: mapboxgl.Map,
  lat: number,
  lng: number,
  className: string,
  label: string,
  data: Record<string, string>,
): mapboxgl.Marker {
  const element = document.createElement('span');
  element.className = className;
  element.setAttribute('aria-label', label);
  element.title = label;
  for (const [key, value] of Object.entries(data)) element.dataset[key] = value;
  element.addEventListener('click', (event) => event.stopPropagation());
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
}

function sightMarker(
  map: mapboxgl.Map,
  lat: number,
  lng: number,
  role: 'author' | 'subject' | 'ridge',
  label: string,
  onDragEnd?: (lat: number, lng: number) => void,
): mapboxgl.Marker {
  const element = document.createElement('span');
  element.className = `map-pin ${role}`;
  element.dataset.sightPin = role;
  element.textContent = role === 'ridge' ? '' : label.slice(0, 1);
  element.title = label;
  element.setAttribute('aria-label', label);
  element.addEventListener('click', (event) => event.stopPropagation());
  const marker = new mapboxgl.Marker({ element, anchor: 'center', draggable: Boolean(onDragEnd) }).setLngLat([lng, lat]).addTo(map);
  if (onDragEnd) {
    marker.on('dragstart', () => {
      (marker as MarkerWithDrag).geuttaeDragging = true;
    });
    marker.on('dragend', () => {
      (marker as MarkerWithDrag).geuttaeDragging = false;
      const next = marker.getLngLat();
      onDragEnd(next.lat, next.lng);
    });
  }
  return marker;
}

type MarkerWithDrag = mapboxgl.Marker & { geuttaeDragging?: boolean };

/** 끌기 중인 핀은 다시 만들지 않고 좌표만 맞춥니다. */
function upsertSightMarker(
  map: mapboxgl.Map,
  current: mapboxgl.Marker | null,
  place: { lat: number; lng: number } | null | undefined,
  role: 'author' | 'subject' | 'ridge',
  label: string,
  onDragEnd?: (lat: number, lng: number) => void,
): mapboxgl.Marker | null {
  if (!place) {
    current?.remove();
    return null;
  }
  if (current) {
    if (!(current as MarkerWithDrag).geuttaeDragging) current.setLngLat([place.lng, place.lat]);
    return current;
  }
  return sightMarker(map, place.lat, place.lng, role, label, onDragEnd);
}

function setLine(
  map: mapboxgl.Map,
  sourceId: string,
  layerId: string,
  coordinates: [number, number][] | null,
  dashed: boolean,
  color?: string,
  width?: number,
): void {
  const data =
    coordinates && coordinates.length > 1
      ? { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates } }
      : { type: 'FeatureCollection' as const, features: [] };
  const source = map.getSource(sourceId);
  if (!source) map.addSource(sourceId, { type: 'geojson', data });
  else (source as mapboxgl.GeoJSONSource).setData(data);
  const lineWidth = width ?? (dashed ? 3 : 6);
  const paint = dashed
    ? { 'line-color': color ?? '#F87171', 'line-width': lineWidth, 'line-dasharray': [2, 2] }
    : { 'line-color': color ?? '#F59E0B', 'line-width': lineWidth };
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type: 'line',
      source: sourceId,
      slot: 'top',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint,
    });
    return;
  }
  map.setPaintProperty(layerId, 'line-color', paint['line-color']);
  map.setPaintProperty(layerId, 'line-width', lineWidth);
}

function fovSource(mm: number): string {
  return `geuttae-fov-${mm}`;
}

function fovLayer(mm: number): string {
  return `geuttae-fov-${mm}`;
}

function fovFillSource(mm: number): string {
  return `geuttae-fov-fill-${mm}`;
}

function fovFillLayer(mm: number): string {
  return `geuttae-fov-fill-${mm}`;
}

/** 작가에서 화각만큼 펼친 호박색 부채꼴입니다. */
function fanPolygon(
  origin: { lat: number; lng: number },
  bearing: number,
  halfDeg: number,
  reachM: number,
): [number, number][] {
  const ring: [number, number][] = [[origin.lng, origin.lat]];
  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const angle = bearing - halfDeg + (halfDeg * 2 * i) / steps;
    const point = pointFromBearing(origin.lat, origin.lng, angle, reachM);
    ring.push([point.lng, point.lat]);
  }
  ring.push([origin.lng, origin.lat]);
  return ring;
}

function setFovFill(map: mapboxgl.Map, sourceId: string, layerId: string, ring: [number, number][] | null): void {
  const data =
    ring && ring.length > 3
      ? { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } }
      : { type: 'FeatureCollection' as const, features: [] };
  const source = map.getSource(sourceId);
  if (!source) map.addSource(sourceId, { type: 'geojson', data });
  else (source as mapboxgl.GeoJSONSource).setData(data);
  if (!map.getLayer(layerId)) {
    map.addLayer({
      id: layerId,
      type: 'fill',
      source: sourceId,
      slot: 'top',
      paint: {
        'fill-color': FOV_LINE_COLOR,
        'fill-opacity': 0.36,
      },
    });
  } else {
    map.setPaintProperty(layerId, 'fill-opacity', 0.36);
  }
}

function edgeMeters(map: mapboxgl.Map, origin: { lat: number; lng: number }, azimuth: number): number {
  const bounds = map.getBounds();
  if (!bounds) return 8000;
  let high = 400;
  let guard = 0;
  while (guard < 24 && high < 180000) {
    const point = pointFromBearing(origin.lat, origin.lng, azimuth, high);
    if (!bounds.contains([point.lng, point.lat])) break;
    high *= 1.7;
    guard += 1;
  }
  let low = high / 1.7;
  for (let step = 0; step < 14; step += 1) {
    const mid = (low + high) / 2;
    const point = pointFromBearing(origin.lat, origin.lng, azimuth, mid);
    if (bounds.contains([point.lng, point.lat])) low = mid;
    else high = mid;
  }
  return Math.max(1200, high);
}

function rayEnd(map: mapboxgl.Map, origin: { lat: number; lng: number }, azimuth: number): { lat: number; lng: number } {
  return pointFromBearing(origin.lat, origin.lng, azimuth, edgeMeters(map, origin, azimuth));
}

function rayTag(
  map: mapboxgl.Map,
  lat: number,
  lng: number,
  text: string,
  color: string,
  data: Record<string, string>,
): mapboxgl.Marker {
  const element = document.createElement('span');
  element.className = data.sightMeasure === 'true' ? 'ray-tag ray-tag-measure' : 'ray-tag';
  element.textContent = text;
  if (data.sightMeasure === 'true') element.style.color = '#F1F5F9';
  else element.style.color = color;
  for (const [key, value] of Object.entries(data)) element.dataset[key] = value;
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
}

function draftMarker(map: mapboxgl.Map, lat: number, lng: number): mapboxgl.Marker {
  const element = document.createElement('span');
  element.className = 'map-pin draft';
  element.dataset.draftPin = 'true';
  return new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
}

/** 고른 핀의 주소, 시간, 촬영 안내를 만듭니다. 없는 장소나 사진 설명은 만들지 않습니다. */
function describeSelection({
  selected,
  spots,
  points,
  activeOsm,
  scene,
  basis,
  windowKind,
  now,
  pointAddress = null,
}: {
  selected: PinSelection | null;
  spots: RankedSpot[];
  points: ShootPoint[];
  activeOsm: string;
  scene: SceneChoice | null;
  basis: string;
  windowKind: WindowKind;
  now: Date;
  /** 좌표로 찾아 온 주소. 빈 문자열이면 찾지 못한 상태입니다. */
  pointAddress?: string | null;
}): SelectionView | null {
  if (!selected) return null;
  if (selected.kind === 'spot') {
    const spot = spots.find((item) => item.osm === selected.osm);
    if (!spot) return null;
    const weekly = spot.osm === activeOsm;
    const plan = sunPlan(spot.lat, spot.lng, windowKind, now);
    const guide = scene
      ? shootingGuide(scene, basis, spot, plan)
      : { lead: '장면을 고르면 이 자리의 준비 안내가 이어집니다.', blocks: [] };
    return {
      role: weekly ? 'weekly' : 'place',
      roleLabel: weekly ? '이번 주 선정' : '추천 장소',
      name: spot.name,
      address: spot.address ?? '주소를 찾지 못했습니다.',
      time: plan.summary,
      coords: `${spot.lat.toFixed(5)}, ${spot.lng.toFixed(5)} · ${spot.osm}`,
      guide,
    };
  }
  const point = points.find((item) => item.id === selected.id);
  if (!point) return null;
  const plan = sunPlan(point.lat, point.lng, windowKind, now);
  const blocks: GuideBlock[] = [{ heading: '도착', body: plan.arrive }];
  if (plan.azimuth !== null) {
    blocks.push({
      heading: '빛의 방향',
      body: `${plan.summary}. 빛은 ${cardinal(plan.azimuth)}쪽(방위 ${plan.azimuth}°)에서 옵니다.`,
    });
  }
  blocks.push(
    {
      heading: '렌즈',
      body: scene
        ? `이 자리는 이름을 붙여 저장한 지점입니다. ${scene} 장면에 맞춘 렌즈는 추천 장소 핀의 안내에 있습니다.`
        : '장면을 아직 고르지 않아 렌즈를 정하지 않습니다.',
    },
    {
      heading: '장비',
      body: point.note?.trim()
        ? `적어 둔 메모를 따릅니다. ${point.note.trim()}`
        : '적어 둔 메모가 없습니다. 장비는 추천 장소 핀의 안내를 봅니다.',
    },
  );
  return {
    role: 'point',
    roleLabel: '저장한 지점',
    name: point.name,
    address: savedPointAddress(point, pointAddress),
    time: recommendTime(point.lat, point.lng, windowKind, now),
    coords: `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`,
    guide: {
      lead: scene
        ? `직접 남긴 ‘${point.name}’입니다. 이번 주 장면은 ${scene}입니다. 시간은 이 좌표의 해로 계산했습니다.`
        : `직접 남긴 ‘${point.name}’입니다. 시간은 이 좌표의 해로 계산했습니다.`,
      blocks,
    },
  };
}

function clamp(value: number, span: number, box: number): number {
  const limit = Math.max(8, span - box);
  return Math.min(Math.max(8, value), limit);
}

/** 지도 왼쪽 위에 붙는 짧은 주소 검색입니다. 오른쪽 목록에는 두지 않습니다. */
function MapAddressSearch({
  center,
  onPick,
  phone,
}: {
  center: { lat: number; lng: number } | null;
  onPick: (hit: AddressHit) => void;
  phone: boolean;
}) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const showField = !phone || open;

  async function findAddress(event: FormEvent) {
    event.preventDefault();
    const name = query.trim();
    if (!name) return;
    const here = center ?? { lat: 33.38, lng: 126.55 };
    const controller = new AbortController();
    setBusy(true);
    setNote('주소를 찾는 중');
    try {
      const found = await forwardAddress(name, here.lat, here.lng, controller.signal);
      setHits(found);
      if (found[0]) {
        onPick(found[0]);
        setNote(found[0].label);
      } else {
        setNote('그 주소를 찾지 못했습니다.');
      }
    } catch {
      setHits([]);
      setNote('주소를 찾지 못했습니다. 잠시 뒤 다시 시도하세요.');
    } finally {
      setBusy(false);
    }
  }

  if (!showField) {
    return (
      <div className="map-search map-search-closed" data-map-search data-map-search-state="button">
        <button type="button" className="field-btn sea" data-map-search-open onClick={() => setOpen(true)}>
          검색
        </button>
      </div>
    );
  }

  return (
    <form className="map-search" data-map-search data-map-search-state="field" onSubmit={findAddress} onContextMenu={(event) => event.preventDefault()}>
      <label className="sr" htmlFor="map-address-query">
        주소
      </label>
      <div className="map-search-field">
        <input
          id="map-address-query"
          name="address"
          data-map-search-input
          value={query}
          placeholder="장소 또는 좌표 검색"
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
        />
        <button className="map-search-icon" type="submit" data-map-search-find disabled={busy} aria-label="검색">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M16.2 16.2 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {hits.length > 0 && (
        <div className="map-search-hits" data-map-search-hits>
          {hits.map((hit) => (
            <button key={hit.id} type="button" onClick={() => onPick(hit)}>
              {hit.label}
            </button>
          ))}
        </div>
      )}
      {note ? <p data-address-note>{note}</p> : null}
    </form>
  );
}

/** 해와 달을 지도 테두리의 실제 방위에 둡니다. 지평선 아래면 흐리게 적습니다. */
function MapRim({ rim, bearing, width, height }: { rim: SkyRim; bearing: number; width: number; height: number }) {
  const sun = rimPoint(rim.sun.azimuth, bearing, width, height, 20);
  let moon = rimPoint(rim.moon.azimuth, bearing, width, height, 20);
  if (Math.hypot(sun.x - moon.x, sun.y - moon.y) < 36) {
    moon = {
      x: width / 2 + (moon.x - width / 2) * 0.78,
      y: height / 2 + (moon.y - height / 2) * 0.78,
    };
  }
  const items = [
    { kind: 'sun' as const, name: '해', body: rim.sun, point: sun },
    { kind: 'moon' as const, name: '달', body: rim.moon, point: moon },
  ];
  return (
    <div className="map-rim" data-map-rim data-map-bearing={bearing.toFixed(1)}>
      {items.map((item) => {
        const set = item.body.altitude < 0;
        return (
          <span
            key={item.kind}
            data-rim={item.kind}
            data-azimuth={item.body.azimuth.toFixed(2)}
            data-altitude={item.body.altitude.toFixed(2)}
            data-set={set ? 'yes' : 'no'}
            style={{ left: item.point.x, top: item.point.y }}
          >
            <i className={item.kind === 'sun' ? 'rim-sun' : 'rim-moon'} style={{ background: item.kind === 'sun' ? SUN_MARK_COLOR : MOON_MARK_COLOR }} />
            {item.name}
            {set ? ' 짐' : ''}
          </span>
        );
      })}
    </div>
  );
}

