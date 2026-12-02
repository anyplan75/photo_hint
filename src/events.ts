import {
  AngleBetween,
  Body,
  DefineStar,
  EclipseKind,
  Equator,
  GeoVector,
  Horizon,
  Illumination,
  KM_PER_AU,
  MoonPhase,
  NextLocalSolarEclipse,
  NextLunarEclipse,
  Observer,
  SearchLocalSolarEclipse,
  SearchLunarEclipse,
  SearchMoonPhase,
  SearchRiseSet,
  Seasons,
  type AstroTime,
} from 'astronomy-engine';
import { JEJU_SPOTS, type Spot, type SpotKind } from './region-places';
import { getDaySky } from './sky';
import { galacticEquator } from './sky-scene';
import type { ShootPoint } from './shoot-points';
import { formatClock, formatRange, formatSeoulClock, seoulDateString, seoulParts } from './time';

/** 앞으로 몇 일까지 이벤트를 모을지입니다. */
export const EVENT_HORIZON_DAYS = 120;

/** 보름달이 지구에 이만큼보다 가깝면 슈퍼문으로 봅니다(km). */
const SUPERMOON_KM = 360_000;

/** 맨눈 행성 접근(합)으로 볼 최대 각거리(도). */
const CONJUNCTION_DEG = 5;

export type ShootEventKind =
  | 'supermoon'
  | 'blue-moon'
  | 'blood-moon'
  | 'lunar-eclipse'
  | 'solar-eclipse'
  | 'full-moon'
  | 'new-moon'
  | 'quarter-moon'
  | 'solstice'
  | 'equinox'
  | 'golden-hour'
  | 'blue-hour'
  | 'meteor'
  | 'conjunction'
  | 'galactic-center'
  | 'star-rise'
  | 'sunrise-extreme'
  | 'sunset-extreme';

export interface EventPlace {
  name: string;
  lat: number;
  lng: number;
  osm?: string;
  source: 'jeju-osm' | 'saved';
  reason: string;
}

export interface ShootEvent {
  id: string;
  kind: ShootEventKind;
  name: string;
  /** 사건 시각(또는 창의 대표 시각). */
  at: Date;
  windowStart: Date;
  windowEnd: Date;
  why: string;
  places: EventPlace[];
  /** 목록에 짧게 보이는 시간 창 문장. */
  windowLabel: string;
  whenLabel: string;
}

const JEJU = { lat: 33.390542, lng: 126.556513, elevationM: 50 };

/** AR 화면과 같은 이름 있는 별입니다. 적경은 시(hour). */
const NAMED_STARS: { name: string; raHours: number; dec: number; body: Body }[] = [
  { name: '시리우스', raHours: 6.7525, dec: -16.7161, body: Body.Star1 },
  { name: '베가', raHours: 18.6156, dec: 38.7837, body: Body.Star2 },
  { name: '베텔게우스', raHours: 5.9195, dec: 7.4071, body: Body.Star3 },
  { name: '아크투루스', raHours: 14.261, dec: 19.1824, body: Body.Star4 },
  { name: '안타레스', raHours: 16.4901, dec: -26.432, body: Body.Star5 },
  { name: '데네브', raHours: 20.6905, dec: 45.2803, body: Body.Star6 },
  { name: '알데바란', raHours: 4.5987, dec: 16.5093, body: Body.Star7 },
  { name: '스피카', raHours: 13.4199, dec: -11.1613, body: Body.Star8 },
];

/**
 * 큰 유성우의 극대일입니다. 활동 기간은 sky-scene과 같고,
 * 극대만 촬영 일정으로 올립니다(해마다 반복되는 실제 달력).
 */
const METEOR_PEAKS: { name: string; month: number; day: number; why: string }[] = [
  { name: '사분의자리 유성우', month: 1, day: 3, why: '새해 초 밤하늘에서 가장 강한 유성우 극대입니다.' },
  { name: '거문고자리 유성우', month: 4, day: 22, why: '봄밤 거문고자리 방향 유성우 극대입니다.' },
  { name: '물병자리 에타 유성우', month: 5, day: 6, why: '새벽 물병자리 방향 유성우 극대입니다.' },
  { name: '페르세우스자리 유성우', month: 8, day: 12, why: '한여름 밤 가장 잘 알려진 유성우 극대입니다.' },
  { name: '오리온자리 유성우', month: 10, day: 21, why: '가을 새벽 오리온자리 방향 유성우 극대입니다.' },
  { name: '사자자리 유성우', month: 11, day: 17, why: '사자자리 방향 유성우 극대입니다.' },
  { name: '쌍둥이자리 유성우', month: 12, day: 14, why: '한겨울 밤 가장 풍부한 유성우 극대입니다.' },
  { name: '작은곰자리 유성우', month: 12, day: 22, why: '연말 작은곰자리 방향 유성우 극대입니다.' },
];

const PLANET_PAIRS: { a: Body; b: Body; aName: string; bName: string }[] = [
  { a: Body.Venus, b: Body.Jupiter, aName: '금성', bName: '목성' },
  { a: Body.Venus, b: Body.Mars, aName: '금성', bName: '화성' },
  { a: Body.Venus, b: Body.Saturn, aName: '금성', bName: '토성' },
  { a: Body.Mars, b: Body.Jupiter, aName: '화성', bName: '목성' },
  { a: Body.Mars, b: Body.Saturn, aName: '화성', bName: '토성' },
  { a: Body.Jupiter, b: Body.Saturn, aName: '목성', bName: '토성' },
  { a: Body.Mercury, b: Body.Venus, aName: '수성', bName: '금성' },
];

let starsDefined = false;

function ensureStars(): void {
  if (starsDefined) return;
  for (const star of NAMED_STARS) {
    DefineStar(star.body, star.raHours, star.dec, 10);
  }
  starsDefined = true;
}

/** 제주 OSM 자리와(있을 때) 계정 저장 자리로 다가올 촬영 이벤트를 만듭니다. */
export function upcomingEvents(
  now = new Date(),
  saved: ShootPoint[] = [],
  horizonDays = EVENT_HORIZON_DAYS,
): ShootEvent[] {
  ensureStars();
  const end = new Date(now.getTime() + horizonDays * 24 * 60 * 60 * 1000);
  const events: ShootEvent[] = [];
  pushMoonPhases(events, now, end, saved);
  pushEclipses(events, now, end, saved);
  pushSeasons(events, now, end, saved);
  pushLightBands(events, now, saved);
  pushMeteors(events, now, end, saved);
  pushConjunctions(events, now, end, saved);
  pushGalacticSeason(events, now, end, saved);
  pushStarRises(events, now, end, saved);
  return events
    .filter((event) => event.windowEnd.getTime() >= now.getTime() && event.at.getTime() <= end.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

function pushMoonPhases(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const fulls: { time: Date; km: number; seoulMonth: number }[] = [];
  let cursor: Date | AstroTime = now;
  for (let i = 0; i < 8; i += 1) {
    const hit = SearchMoonPhase(180, cursor, 40);
    if (!hit) break;
    const time = hit.date;
    if (time.getTime() > end.getTime() + 40 * 24 * 60 * 60 * 1000) break;
    const km = GeoVector(Body.Moon, time, true).Length() * KM_PER_AU;
    const parts = seoulParts(time);
    fulls.push({ time, km, seoulMonth: parts.month });
    cursor = hit.AddDays(1);
  }

  const monthCounts = new Map<string, number>();
  for (const full of fulls) {
    const key = `${seoulParts(full.time).year}-${full.seoulMonth}`;
    monthCounts.set(key, (monthCounts.get(key) ?? 0) + 1);
  }
  const monthSeen = new Map<string, number>();

  for (const full of fulls) {
    if (full.time.getTime() < now.getTime() - 12 * 60 * 60 * 1000) continue;
    if (full.time.getTime() > end.getTime()) continue;
    const parts = seoulParts(full.time);
    const key = `${parts.year}-${parts.month}`;
    const order = (monthSeen.get(key) ?? 0) + 1;
    monthSeen.set(key, order);
    const isBlue = (monthCounts.get(key) ?? 0) >= 2 && order === 2;
    const isSuper = full.km <= SUPERMOON_KM;
    const window = moonNightWindow(full.time);
    if (isSuper && isBlue) {
      events.push(
        makeEvent({
          id: `supermoon-blue-${seoulDateString(full.time)}`,
          kind: 'supermoon',
          name: '슈퍼 블루문',
          at: full.time,
          ...window,
          why: `한 달에 두 번째 보름이면서 지구와의 거리가 약 ${Math.round(full.km).toLocaleString('ko-KR')}km로 가깝습니다. 달이 크게 보이는 밤입니다.`,
          places: pickPlaces('moon-large', saved, '달 뜨는 동쪽·남동 해안이 유리합니다.'),
        }),
      );
    } else if (isSuper) {
      events.push(
        makeEvent({
          id: `supermoon-${seoulDateString(full.time)}`,
          kind: 'supermoon',
          name: '슈퍼문',
          at: full.time,
          ...window,
          why: `보름달이 지구에 가까워(약 ${Math.round(full.km).toLocaleString('ko-KR')}km) 평소보다 크게 보입니다.`,
          places: pickPlaces('moon-large', saved, '달 뜨는 동쪽·남동 해안이 유리합니다.'),
        }),
      );
    } else if (isBlue) {
      events.push(
        makeEvent({
          id: `blue-moon-${seoulDateString(full.time)}`,
          kind: 'blue-moon',
          name: '블루문',
          at: full.time,
          ...window,
          why: '서울 달력 기준으로 같은 달에 두 번째 보름달입니다.',
          places: pickPlaces('moon-large', saved, '달 뜨는 동쪽·남동 해안이 유리합니다.'),
        }),
      );
    } else {
      events.push(
        makeEvent({
          id: `full-moon-${seoulDateString(full.time)}`,
          kind: 'full-moon',
          name: '보름달',
          at: full.time,
          ...window,
          why: '보름은 달빛 풍경과 월출·월몰 실루엣을 담기 좋은 밤입니다.',
          places: pickPlaces('moon-large', saved, '달 뜨는 동쪽·남동 해안이 유리합니다.'),
        }),
      );
    }
  }

  cursor = now;
  for (let i = 0; i < 5; i += 1) {
    const hit = SearchMoonPhase(0, cursor, 40);
    if (!hit) break;
    const time = hit.date;
    if (time.getTime() > end.getTime()) break;
    if (time.getTime() >= now.getTime() - 6 * 60 * 60 * 1000) {
      const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, time);
      const start = sky.blueEveningEnd ?? sky.sunset ?? time;
      const endWin = sky.blueMorningStart
        ? new Date(sky.blueMorningStart.getTime() + 24 * 60 * 60 * 1000)
        : new Date(start.getTime() + 6 * 60 * 60 * 1000);
      events.push(
        makeEvent({
          id: `new-moon-${seoulDateString(time)}`,
          kind: 'new-moon',
          name: '삭(어두운 달)',
          at: time,
          windowStart: start,
          windowEnd: endWin,
          why: '달이 거의 보이지 않아 은하수·유성·별자리 장노출에 유리합니다.',
          places: pickPlaces('dark-sky', saved, '빛공해가 적은 오름·남쪽 해안이 유리합니다.'),
        }),
      );
    }
    cursor = hit.AddDays(1);
  }

  for (const phase of [
    { lon: 90, name: '상현달', id: 'first-quarter' },
    { lon: 270, name: '하현달', id: 'last-quarter' },
  ] as const) {
    cursor = now;
    for (let i = 0; i < 4; i += 1) {
      const hit = SearchMoonPhase(phase.lon, cursor, 40);
      if (!hit) break;
      const time = hit.date;
      if (time.getTime() > end.getTime()) break;
      if (time.getTime() >= now.getTime() - 6 * 60 * 60 * 1000) {
        const window = moonNightWindow(time);
        events.push(
          makeEvent({
            id: `${phase.id}-${seoulDateString(time)}`,
            kind: 'quarter-moon',
            name: phase.name,
            at: time,
            ...window,
            why: '반달 무렵은 달 표면 그림자와 초승·그믐 사이 구도를 잡기 좋습니다.',
            places: pickPlaces('moon-large', saved, '달 뜨는 쪽 해안·절벽이 유리합니다.'),
          }),
        );
      }
      cursor = hit.AddDays(1);
    }
  }
}

function pushEclipses(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  let lunar = SearchLunarEclipse(now);
  for (let i = 0; i < 6; i += 1) {
    const peak = lunar.peak.date;
    if (peak.getTime() > end.getTime()) break;
    if (peak.getTime() >= now.getTime() - 3 * 60 * 60 * 1000 && lunar.kind !== EclipseKind.Penumbral) {
      const half = Math.max(lunar.sd_partial, lunar.sd_total, 30) * 60 * 1000;
      const isBlood = lunar.kind === EclipseKind.Total;
      events.push(
        makeEvent({
          id: `lunar-eclipse-${seoulDateString(peak)}`,
          kind: isBlood ? 'blood-moon' : 'lunar-eclipse',
          name: isBlood ? '블러드문(개기월식)' : '부분월식',
          at: peak,
          windowStart: new Date(peak.getTime() - half),
          windowEnd: new Date(peak.getTime() + half),
          why: isBlood
            ? '달이 지구 그림자에 들어가 붉게 보이는 개기월식입니다. 놓치기 쉬운 드문 밤입니다.'
            : '달이 지구 그림자에 일부 가려지는 부분월식입니다.',
          places: pickPlaces('eclipse-night', saved, '지평선이 트인 해안·오름이 유리합니다.'),
        }),
      );
    }
    lunar = NextLunarEclipse(lunar.peak);
  }

  const observer = new Observer(JEJU.lat, JEJU.lng, JEJU.elevationM);
  let solar = SearchLocalSolarEclipse(now, observer);
  for (let i = 0; i < 6; i += 1) {
    const peak = solar.peak.time.date;
    if (peak.getTime() > end.getTime()) break;
    const sunUp = solar.peak.altitude > -0.5;
    if (peak.getTime() >= now.getTime() - 2 * 60 * 60 * 1000 && sunUp) {
      const kindLabel =
        solar.kind === EclipseKind.Total ? '개기일식' : solar.kind === EclipseKind.Annular ? '금환일식' : '부분일식';
      events.push(
        makeEvent({
          id: `solar-eclipse-${seoulDateString(peak)}`,
          kind: 'solar-eclipse',
          name: kindLabel,
          at: peak,
          windowStart: solar.partial_begin.time.date,
          windowEnd: solar.partial_end.time.date,
          why: `제주에서 해가 보이는 동안 달이 해를 가립니다(가림 비율 약 ${Math.round(solar.obscuration * 100)}%). 눈 보호 없이 보지 마세요.`,
          places: pickPlaces('eclipse-day', saved, '해가 뜨는 쪽 열린 해안·들판이 유리합니다.'),
        }),
      );
    }
    solar = NextLocalSolarEclipse(solar.peak.time, observer);
  }
}

function pushSeasons(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const years = new Set([seoulParts(now).year, seoulParts(end).year]);
  for (const year of years) {
    const seasons = Seasons(year);
    const rows: { time: Date; kind: ShootEventKind; name: string; why: string; placeKind: PlaceBias }[] = [
      {
        time: seasons.mar_equinox.date,
        kind: 'equinox',
        name: '춘분 · 일출·일몰 균형',
        why: '낮과 밤 길이가 비슷해지고, 해 뜨고 지는 방위가 정동·정서에 가깝습니다.',
        placeKind: 'sunrise',
      },
      {
        time: seasons.jun_solstice.date,
        kind: 'solstice',
        name: '하지 · 가장 이른 일출·늦은 일몰',
        why: '한 해 중 낮이 가장 깁니다. 일출은 가장 이르고 일몰은 가장 늦습니다.',
        placeKind: 'sunset',
      },
      {
        time: seasons.sep_equinox.date,
        kind: 'equinox',
        name: '추분 · 일출·일몰 균형',
        why: '가을로 넘어가며 해 뜨고 지는 방위가 다시 정동·정서에 가깝습니다.',
        placeKind: 'sunset',
      },
      {
        time: seasons.dec_solstice.date,
        kind: 'solstice',
        name: '동지 · 가장 늦은 일출·이른 일몰',
        why: '한 해 중 낮이 가장 짧습니다. 일출은 가장 늦고 일몰은 가장 이릅니다.',
        placeKind: 'sunrise',
      },
    ];
    for (const row of rows) {
      if (row.time.getTime() < now.getTime() - 12 * 60 * 60 * 1000) continue;
      if (row.time.getTime() > end.getTime()) continue;
      const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, row.time);
      const isSunriseBias = row.placeKind === 'sunrise';
      const windowStart = isSunriseBias
        ? sky.blueMorningStart ?? sky.sunrise ?? row.time
        : sky.goldenEveningStart ?? sky.sunset ?? row.time;
      const windowEnd = isSunriseBias
        ? sky.goldenMorningEnd ?? sky.sunrise ?? row.time
        : sky.blueEveningEnd ?? sky.sunset ?? row.time;
      events.push(
        makeEvent({
          id: `${row.kind}-${seoulDateString(row.time)}`,
          kind: row.kind === 'solstice' ? (isSunriseBias ? 'sunrise-extreme' : 'sunset-extreme') : row.kind,
          name: row.name,
          at: row.time,
          windowStart,
          windowEnd,
          why: row.why,
          places: pickPlaces(row.placeKind, saved, isSunriseBias ? '동·남동 해안이 유리합니다.' : '서·남서 해안이 유리합니다.'),
        }),
      );
    }
  }
}

function pushLightBands(events: ShootEvent[], now: Date, saved: ShootPoint[]): void {
  for (const dayOffset of [0, 1]) {
    const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, dayOffset, now);
    const dayTag = dayOffset === 0 ? '오늘' : '내일';
    const dateKey = seoulDateString(sky.dayStart);
    if (sky.sunrise && sky.goldenMorningEnd) {
      events.push(
        makeEvent({
          id: `golden-am-${dateKey}`,
          kind: 'golden-hour',
          name: `${dayTag} 아침 골든아워`,
          at: sky.sunrise,
          windowStart: sky.sunrise,
          windowEnd: sky.goldenMorningEnd,
          why: '해가 낮게 있어 따뜻한 빛과 긴 그림자를 담기 좋습니다.',
          places: pickPlaces('sunrise', saved, '동·남동 해안이 유리합니다.'),
        }),
      );
    }
    if (sky.blueMorningStart && sky.sunrise) {
      events.push(
        makeEvent({
          id: `blue-am-${dateKey}`,
          kind: 'blue-hour',
          name: `${dayTag} 아침 블루아워`,
          at: sky.blueMorningStart,
          windowStart: sky.blueMorningStart,
          windowEnd: sky.sunrise,
          why: '해가 뜨기 전 파란 하늘과 잔잔한 빛을 담는 짧은 창입니다.',
          places: pickPlaces('sunrise', saved, '동·남동 해안이 유리합니다.'),
        }),
      );
    }
    if (sky.goldenEveningStart && sky.sunset) {
      events.push(
        makeEvent({
          id: `golden-pm-${dateKey}`,
          kind: 'golden-hour',
          name: `${dayTag} 저녁 골든아워`,
          at: sky.goldenEveningStart,
          windowStart: sky.goldenEveningStart,
          windowEnd: sky.sunset,
          why: '일몰 직전 따뜻한 빛으로 풍경과 실루엣을 담기 좋습니다.',
          places: pickPlaces('sunset', saved, '서·남서 해안이 유리합니다.'),
        }),
      );
    }
    if (sky.sunset && sky.blueEveningEnd) {
      events.push(
        makeEvent({
          id: `blue-pm-${dateKey}`,
          kind: 'blue-hour',
          name: `${dayTag} 저녁 블루아워`,
          at: sky.sunset,
          windowStart: sky.sunset,
          windowEnd: sky.blueEveningEnd,
          why: '해가 진 뒤 파란 하늘과 가로등이 어울리는 짧은 창입니다.',
          places: pickPlaces('sunset', saved, '서·남서 해안·항구가 유리합니다.'),
        }),
      );
    }
  }
}

function pushMeteors(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const startYear = seoulParts(now).year;
  const endYear = seoulParts(end).year;
  for (let year = startYear; year <= endYear; year += 1) {
    for (const shower of METEOR_PEAKS) {
      const at = seoulNoon(year, shower.month, shower.day);
      if (at.getTime() < now.getTime() - 12 * 60 * 60 * 1000) continue;
      if (at.getTime() > end.getTime()) continue;
      const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, at);
      const start = sky.blueEveningEnd ?? new Date(at.getTime() - 4 * 60 * 60 * 1000);
      const endWin = sky.blueMorningStart
        ? new Date(sky.blueMorningStart.getTime() + 24 * 60 * 60 * 1000)
        : new Date(at.getTime() + 8 * 60 * 60 * 1000);
      events.push(
        makeEvent({
          id: `meteor-${shower.name}-${year}`,
          kind: 'meteor',
          name: `${shower.name} 극대`,
          at,
          windowStart: start,
          windowEnd: endWin,
          why: shower.why,
          places: pickPlaces('dark-sky', saved, '달빛이 적을수록, 빛공해가 적은 오름·해안이 유리합니다.'),
        }),
      );
    }
  }
}

function pushConjunctions(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const dayMs = 24 * 60 * 60 * 1000;
  const observer = new Observer(JEJU.lat, JEJU.lng, JEJU.elevationM);
  for (const pair of PLANET_PAIRS) {
    let prev = 999;
    let climbing = false;
    let valley: { time: Date; deg: number } | null = null;
    for (let t = now.getTime(); t <= end.getTime(); t += dayMs) {
      const date = new Date(t + 12 * 60 * 60 * 1000);
      const lightA = Illumination(pair.a, date);
      const lightB = Illumination(pair.b, date);
      if (lightA.mag > 3.5 || lightB.mag > 3.5) {
        prev = 999;
        climbing = false;
        valley = null;
        continue;
      }
      const deg = AngleBetween(GeoVector(pair.a, date, true), GeoVector(pair.b, date, true));
      if (deg < prev) {
        climbing = false;
        if (deg < CONJUNCTION_DEG) valley = { time: date, deg };
      } else if (!climbing && valley) {
        climbing = true;
        const eqA = Equator(pair.a, valley.time, observer, true, true);
        const eqB = Equator(pair.b, valley.time, observer, true, true);
        const horA = Horizon(valley.time, observer, eqA.ra, eqA.dec, 'normal');
        const horB = Horizon(valley.time, observer, eqB.ra, eqB.dec, 'normal');
        if (horA.altitude > -5 || horB.altitude > -5) {
          events.push(
            makeEvent({
              id: `conjunction-${pair.aName}-${pair.bName}-${seoulDateString(valley.time)}`,
              kind: 'conjunction',
              name: `${pair.aName}·${pair.bName} 접근`,
              at: valley.time,
              windowStart: new Date(valley.time.getTime() - 2 * 60 * 60 * 1000),
              windowEnd: new Date(valley.time.getTime() + 2 * 60 * 60 * 1000),
              why: `맨눈으로 두 행성이 약 ${valley.deg.toFixed(1)}°까지 가깝게 보입니다.`,
              places: pickPlaces('dark-sky', saved, '서쪽 또는 동쪽 지평선이 트인 해안이 유리합니다.'),
            }),
          );
        }
        valley = null;
      }
      prev = deg;
    }
  }
}

function pushGalacticSeason(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const dayMs = 24 * 60 * 60 * 1000;
  let best: { time: Date; alt: number } | null = null;
  const observer = new Observer(JEJU.lat, JEJU.lng, JEJU.elevationM);
  for (let t = now.getTime(); t <= end.getTime(); t += dayMs) {
    const parts = seoulParts(new Date(t));
    const sample = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 23 - 9, 30, 0));
    const phase = ((MoonPhase(sample) % 360) + 360) % 360;
    const nearNew = phase < 40 || phase > 320;
    const eq = galacticEquator(0, 0);
    const horizontal = horizontalFromRaDeg(sample, observer, eq.ra, eq.dec);
    if (horizontal.altitude > 12 && nearNew) {
      if (!best || horizontal.altitude > best.alt) best = { time: sample, alt: horizontal.altitude };
    } else if (best) {
      pushGalactic(events, best, saved);
      best = null;
    }
  }
  if (best) pushGalactic(events, best, saved);
}

function pushGalactic(events: ShootEvent[], best: { time: Date; alt: number }, saved: ShootPoint[]): void {
  events.push(
    makeEvent({
      id: `galactic-${seoulDateString(best.time)}`,
      kind: 'galactic-center',
      name: '은하 중심 시즌(어두운 달)',
      at: best.time,
      windowStart: new Date(best.time.getTime() - 2 * 60 * 60 * 1000),
      windowEnd: new Date(best.time.getTime() + 3 * 60 * 60 * 1000),
      why: `달이 어두운 밤에 은하 중심이 제주 하늘에서 고도 약 ${Math.round(best.alt)}°까지 올라옵니다.`,
      places: pickPlaces('dark-sky', saved, '남쪽 하늘이 트인 오름·해안이 유리합니다.'),
    }),
  );
}

function pushStarRises(events: ShootEvent[], now: Date, end: Date, saved: ShootPoint[]): void {
  const observer = new Observer(JEJU.lat, JEJU.lng, JEJU.elevationM);
  for (const star of NAMED_STARS) {
    let cursor: Date | AstroTime = now;
    for (let i = 0; i < 3; i += 1) {
      const rise = SearchRiseSet(star.body, observer, +1, cursor, 40);
      if (!rise) break;
      const time = rise.date;
      if (time.getTime() > end.getTime()) break;
      if (time.getTime() >= now.getTime()) {
        // 같은 별의 매일 출몰은 너무 많으니, 계절 첫 새벽·저녁 출몰만: 해가 진 뒤 또는 뜨기 전
        const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, time);
        const afterSunset = sky.sunset != null && time.getTime() > sky.sunset.getTime();
        const beforeSunrise = sky.sunrise != null && time.getTime() < sky.sunrise.getTime();
        if (afterSunset || beforeSunrise) {
          events.push(
            makeEvent({
              id: `star-rise-${star.name}-${seoulDateString(time)}`,
              kind: 'star-rise',
              name: `${star.name} 출몰`,
              at: time,
              windowStart: time,
              windowEnd: new Date(time.getTime() + 40 * 60 * 1000),
              why: `이름 있는 밝은 별 ${star.name}이(가) 지평선 위로 올라옵니다.`,
              places: pickPlaces('star-rise', saved, '별이 뜨는 쪽 지평선이 트인 해안·오름이 유리합니다.'),
            }),
          );
          break; // 별마다 기간 안 첫 야간 출몰만
        }
      }
      cursor = rise.AddDays(0.6);
    }
  }
}

type PlaceBias = 'sunrise' | 'sunset' | 'moon-large' | 'dark-sky' | 'eclipse-night' | 'eclipse-day' | 'star-rise';

function pickPlaces(bias: PlaceBias, saved: ShootPoint[], reason: string): EventPlace[] {
  const scored = JEJU_SPOTS.map((spot) => ({ spot, score: scoreSpot(spot, bias) }))
    .sort((a, b) => b.score - a.score || a.spot.name.localeCompare(b.spot.name, 'ko'))
    .slice(0, 3)
    .map((row) => ({
      name: row.spot.name,
      lat: row.spot.lat,
      lng: row.spot.lng,
      osm: row.spot.osm,
      source: 'jeju-osm' as const,
      reason,
    }));

  const savedHits = saved
    .filter((point) => point.lat >= 33.1 && point.lat <= 33.7 && point.lng >= 126.0 && point.lng <= 127.1)
    .slice(0, 2)
    .map((point) => ({
      name: point.name,
      lat: point.lat,
      lng: point.lng,
      source: 'saved' as const,
      reason: '계정에 저장한 자리입니다.',
    }));

  return [...scored, ...savedHits].slice(0, 4);
}

function scoreSpot(spot: Spot, bias: PlaceBias): number {
  const seaward = spot.seaward ?? 180;
  const kindBonus = (kinds: SpotKind[]) => (kinds.includes(spot.kind) ? 20 : 0);
  switch (bias) {
    case 'sunrise':
    case 'eclipse-day':
      return kindBonus(['coast', 'cliff', 'oreum']) + eastness(seaward);
    case 'sunset':
      return kindBonus(['coast', 'cliff', 'harbor']) + westness(seaward);
    case 'moon-large':
      return kindBonus(['coast', 'cliff']) + eastness(seaward);
    case 'dark-sky':
    case 'eclipse-night':
    case 'star-rise':
      return kindBonus(['oreum', 'coast', 'cliff', 'field']) + (spot.kind === 'street' ? -30 : 0) + (spot.kind === 'harbor' ? -10 : 0);
  }
}

function eastness(bearing: number): number {
  const d = Math.min(Math.abs(bearing - 90), 360 - Math.abs(bearing - 90));
  return 40 - d / 3;
}

function westness(bearing: number): number {
  const d = Math.min(Math.abs(bearing - 270), 360 - Math.abs(bearing - 270));
  return 40 - d / 3;
}

function moonNightWindow(fullTime: Date): { windowStart: Date; windowEnd: Date } {
  const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, fullTime);
  const start = sky.moonrise ?? sky.sunset ?? new Date(fullTime.getTime() - 2 * 60 * 60 * 1000);
  const end = sky.moonset ?? new Date(start.getTime() + 6 * 60 * 60 * 1000);
  return { windowStart: start, windowEnd: end.getTime() > start.getTime() ? end : new Date(start.getTime() + 4 * 60 * 60 * 1000) };
}

function makeEvent(input: {
  id: string;
  kind: ShootEventKind;
  name: string;
  at: Date;
  windowStart: Date;
  windowEnd: Date;
  why: string;
  places: EventPlace[];
}): ShootEvent {
  return {
    ...input,
    whenLabel: formatSeoulClock(input.at),
    windowLabel: `${formatSeoulClock(input.windowStart)} – ${formatClock(input.windowEnd)}`,
  };
}

function seoulNoon(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 12 - 9, 0, 0));
}

function horizontalFromRaDeg(date: Date, observer: Observer, raDeg: number, decDeg: number): { azimuth: number; altitude: number } {
  const horizontal = Horizon(date, observer, raDeg / 15, decDeg, 'normal');
  return { azimuth: horizontal.azimuth, altitude: horizontal.altitude };
}

/** 상세 화면에서 고른 날짜의 골든·블루아워를 다시 계산합니다. */
export function lightBandsForDay(day: Date, saved: ShootPoint[] = []): ShootEvent[] {
  const events: ShootEvent[] = [];
  const sky = getDaySky(JEJU.lat, JEJU.lng, JEJU.elevationM, 0, day);
  const dateKey = seoulDateString(sky.dayStart);
  if (sky.sunrise && sky.goldenMorningEnd) {
    events.push(
      makeEvent({
        id: `detail-golden-am-${dateKey}`,
        kind: 'golden-hour',
        name: '아침 골든아워',
        at: sky.sunrise,
        windowStart: sky.sunrise,
        windowEnd: sky.goldenMorningEnd,
        why: '해가 낮게 있어 따뜻한 빛과 긴 그림자를 담기 좋습니다.',
        places: pickPlaces('sunrise', saved, '동·남동 해안이 유리합니다.'),
      }),
    );
  }
  if (sky.blueMorningStart && sky.sunrise) {
    events.push(
      makeEvent({
        id: `detail-blue-am-${dateKey}`,
        kind: 'blue-hour',
        name: '아침 블루아워',
        at: sky.blueMorningStart,
        windowStart: sky.blueMorningStart,
        windowEnd: sky.sunrise,
        why: '해가 뜨기 전 파란 하늘 창입니다.',
        places: pickPlaces('sunrise', saved, '동·남동 해안이 유리합니다.'),
      }),
    );
  }
  if (sky.goldenEveningStart && sky.sunset) {
    events.push(
      makeEvent({
        id: `detail-golden-pm-${dateKey}`,
        kind: 'golden-hour',
        name: '저녁 골든아워',
        at: sky.goldenEveningStart,
        windowStart: sky.goldenEveningStart,
        windowEnd: sky.sunset,
        why: '일몰 직전 따뜻한 빛 창입니다.',
        places: pickPlaces('sunset', saved, '서·남서 해안이 유리합니다.'),
      }),
    );
  }
  if (sky.sunset && sky.blueEveningEnd) {
    events.push(
      makeEvent({
        id: `detail-blue-pm-${dateKey}`,
        kind: 'blue-hour',
        name: '저녁 블루아워',
        at: sky.sunset,
        windowStart: sky.sunset,
        windowEnd: sky.blueEveningEnd,
        why: '해가 진 뒤 파란 하늘 창입니다.',
        places: pickPlaces('sunset', saved, '서·남서 해안이 유리합니다.'),
      }),
    );
  }
  return events;
}

export function eventKindLabel(kind: ShootEventKind): string {
  switch (kind) {
    case 'supermoon':
      return '슈퍼문';
    case 'blue-moon':
      return '블루문';
    case 'blood-moon':
      return '블러드문';
    case 'lunar-eclipse':
      return '월식';
    case 'solar-eclipse':
      return '일식';
    case 'full-moon':
      return '보름';
    case 'new-moon':
      return '삭';
    case 'quarter-moon':
      return '반달';
    case 'solstice':
      return '지점';
    case 'equinox':
      return '분점';
    case 'golden-hour':
      return '골든아워';
    case 'blue-hour':
      return '블루아워';
    case 'meteor':
      return '유성우';
    case 'conjunction':
      return '행성 접근';
    case 'galactic-center':
      return '은하수';
    case 'star-rise':
      return '별 출몰';
    case 'sunrise-extreme':
      return '일출 극값';
    case 'sunset-extreme':
      return '일몰 극값';
  }
}

export function formatEventWindow(event: ShootEvent): string {
  return `${formatSeoulClock(event.windowStart)}–${formatClock(event.windowEnd)}`;
}

export function formatEventRange(event: ShootEvent): string {
  return formatRange(event.windowStart, event.windowEnd);
}
