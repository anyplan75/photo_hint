const LAST_GPS_KEY = 'geuttae-last-gps-v1';

export type WhenLocationSource = 'gps' | 'last' | 'map';

export interface WhenLocation {
  lat: number;
  lng: number;
  source: WhenLocationSource;
  accuracyM: number | null;
  altitudeM: number | null;
  at: string;
}

export function rememberGps(lat: number, lng: number, accuracyM: number | null = null, altitudeM: number | null = null): void {
  try {
    const row: WhenLocation = { lat, lng, source: 'last', accuracyM, altitudeM, at: new Date().toISOString() };
    localStorage.setItem(LAST_GPS_KEY, JSON.stringify(row));
  } catch {
    // 저장소가 막힌 브라우저에서는 마지막 위치를 남기지 않습니다.
  }
}

export function loadLastGps(): WhenLocation | null {
  try {
    const raw = localStorage.getItem(LAST_GPS_KEY);
    if (!raw) return null;
    const row = JSON.parse(raw) as Partial<WhenLocation>;
    if (typeof row.lat !== 'number' || typeof row.lng !== 'number') return null;
    return {
      lat: row.lat,
      lng: row.lng,
      source: 'last',
      accuracyM: typeof row.accuracyM === 'number' ? row.accuracyM : null,
      altitudeM: typeof row.altitudeM === 'number' ? row.altitudeM : null,
      at: typeof row.at === 'string' ? row.at : '',
    };
  } catch {
    return null;
  }
}

/** 촬영 순간 위치입니다. GPS → 마지막 GPS → 지도 위치 순서로 씁니다(와이파이 아이패드 등). */
export function locateForWhen(mapPlace: { lat: number; lng: number }): Promise<WhenLocation> {
  const fallback = (): WhenLocation =>
    loadLastGps() ?? { lat: mapPlace.lat, lng: mapPlace.lng, source: 'map', accuracyM: null, altitudeM: null, at: new Date().toISOString() };
  if (!navigator.geolocation) return Promise.resolve(fallback());
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy, altitude } = position.coords;
        rememberGps(latitude, longitude, accuracy ?? null, altitude ?? null);
        resolve({ lat: latitude, lng: longitude, source: 'gps', accuracyM: accuracy ?? null, altitudeM: altitude ?? null, at: new Date().toISOString() });
      },
      () => resolve(fallback()),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 },
    );
  });
}

export function locationSourceText(location: WhenLocation): string {
  if (location.source === 'gps') return location.accuracyM ? `GPS(±${Math.round(location.accuracyM)}m)` : 'GPS';
  if (location.source === 'last') return 'GPS를 못 받아 마지막 저장 위치';
  return 'GPS를 못 받아 지도 위치';
}
