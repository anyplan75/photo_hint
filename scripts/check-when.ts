import assert from 'node:assert/strict';
import { SearchMoonPhase } from 'astronomy-engine';
import { alarmTrigger, buildIcsCalendar } from '../src/ics';
import { skyPosition } from '../src/sky';
import { cameraHeading, cameraPitch } from '../src/use-device-aim';
import { whenCalendarEvent, whenIcs } from '../src/when-calendar';
import { MOON_SHAPES, azimuthDelta, findWhen, moonMatchesShape, moonShape } from '../src/when-search';
import { whenTips } from '../src/when-tips';

const JEJU = { lat: 33.4507, lng: 126.5706, elevationM: 20 };
const from = new Date('2027-01-01T00:00:00+09:00');
const DAY = 24 * 60 * 60 * 1000;

assert.equal(azimuthDelta(359, 1), -2);
assert.equal(azimuthDelta(1, 359), 2);

// 해: 2027-02-15 17:50 KST의 실제 해 자리를 목표로 주면, 그 무렵(앞뒤 며칠)이 첫 후보로 나와야 합니다.
const sunTarget = new Date('2027-02-15T17:50:00+09:00');
const sunAt = skyPosition('sun', sunTarget, JEJU.lat, JEJU.lng, JEJU.elevationM);
const sun = findWhen({ body: 'sun', ...JEJU, azimuth: sunAt.azimuth, altitude: sunAt.altitude, from });
assert.ok(sun.candidates.length >= 1 && sun.candidates.length <= 3, 'sun candidates 1~3');
const first = sun.candidates[0];
assert.ok(Math.abs(first.azimuthError) <= 1.5 && Math.abs(first.altitudeError) <= 1.5, 'sun within tolerance');
assert.ok(Math.abs(first.peak.getTime() - sunTarget.getTime()) < 8 * DAY && first.peak.getTime() <= sunTarget.getTime() + DAY, `sun first near target: ${first.peak.toISOString()}`);
assert.ok(first.start <= first.peak && first.peak <= first.end, 'sun window ordered');
for (let index = 1; index < sun.candidates.length; index += 1) {
  assert.ok(sun.candidates[index].peak.getTime() - sun.candidates[index - 1].peak.getTime() > 6 * 60 * 60 * 1000, 'sun passes are distinct and ascending');
}

// 달: 2027년 첫 보름 밤의 달 자리를 목표로 보름달을 찾으면 밝기 95% 이상만 나와야 합니다.
const full = SearchMoonPhase(180, from, 40);
assert.ok(full, 'full moon found');
let fullNight = new Date(full.date.getTime());
while (skyPosition('moon', fullNight, JEJU.lat, JEJU.lng, JEJU.elevationM).altitude < 15) fullNight = new Date(fullNight.getTime() + 30 * 60 * 1000);
const moonAt = skyPosition('moon', fullNight, JEJU.lat, JEJU.lng, JEJU.elevationM);
{
  const moon = findWhen({ body: 'moon', moonShape: 'full', ...JEJU, azimuth: moonAt.azimuth, altitude: moonAt.altitude, from });
  assert.ok(moon.candidates.length >= 1, 'moon candidates');
  for (const candidate of moon.candidates) {
    assert.ok((candidate.litPercent ?? 0) >= 94, `full moon lit ${candidate.litPercent}`);
    assert.ok(Math.abs(candidate.azimuthError) <= 1.5 && Math.abs(candidate.altitudeError) <= 1.5, 'moon within tolerance');
  }
}

// 달 모양 구간: 원문 규칙(보름 95~100, 상·하현 45~55, 초승·그믐 3~20)과 차는/기우는 구분.
const ranges = Object.fromEntries(MOON_SHAPES.map((shape) => [shape.id, [shape.minLit, shape.maxLit]]));
assert.deepEqual(ranges.full, [95, 100]);
assert.deepEqual(ranges['first-quarter'], [45, 55]);
assert.deepEqual(ranges['last-quarter'], [45, 55]);
assert.deepEqual(ranges.crescent, [3, 20]);
assert.deepEqual(ranges['old-crescent'], [3, 20]);
assert.equal(moonMatchesShape(moonShape('crescent')!, 12, 40), true);
assert.equal(moonMatchesShape(moonShape('crescent')!, 12, 320), false);
assert.equal(moonMatchesShape(moonShape('old-crescent')!, 12, 320), true);
assert.equal(moonMatchesShape(moonShape('full')!, 97, 185), true);

// 성능: 해가 절대 오지 않는 자리(북쪽 고도 89°)는 1년을 다 훑고 빈 결과여야 하며, 몇 초 안에 끝나야 합니다.
const never = findWhen({ body: 'sun', ...JEJU, azimuth: 0, altitude: 89, from, years: 1 });
assert.equal(never.candidates.length, 0, 'impossible sun has no result');
assert.ok(never.tookMs < 4000, `1-year scan took ${never.tookMs}ms`);
const neverTwo = findWhen({ body: 'moon', moonShape: 'full', ...JEJU, azimuth: 0, altitude: 85, from, years: 2 });
assert.equal(neverTwo.candidates.length, 0, 'impossible moon has no result');
assert.ok(neverTwo.until.getTime() - from.getTime() === 2 * 365 * DAY, '2-year range');

// 달력: 제목·메모·알림(1일 전, 2시간 전, 30분 전)이 .ics에 들어가야 합니다.
assert.equal(alarmTrigger(1440), '-P1D');
assert.equal(alarmTrigger(120), '-PT2H');
assert.equal(alarmTrigger(30), '-PT30M');
const tips = whenTips({ body: 'sun', candidate: first, ...JEJU, distanceM: 2400, subjectHeightM: 30 });
assert.ok(tips.light.length > 0 && tips.setup.length > 0 && tips.field.length > 0, 'tips filled');
assert.ok(tips.setup.some((line) => line.includes('역광')), 'sun backlight tip');
const event = whenCalendarEvent({
  targetLabel: '해',
  candidate: first,
  lat: JEJU.lat,
  lng: JEJU.lng,
  azimuth: sunAt.azimuth,
  altitude: sunAt.altitude,
  toleranceDeg: 1.5,
  tips,
  alarmMinutes: [30, 1440, 120],
});
assert.equal(event.title, '[촬영] 해 구도');
assert.ok(event.end.getTime() - event.start.getTime() >= 15 * 60 * 1000, 'event at least 15 min');
assert.ok(event.notes.includes('방위각') && event.notes.includes('33.45070'), 'notes have aim and coords');
const ics = whenIcs(event);
assert.ok(ics.includes('BEGIN:VALARM') && ics.includes('TRIGGER:-P1D') && ics.includes('TRIGGER:-PT2H') && ics.includes('TRIGGER:-PT30M'), 'ics alarms');
assert.ok(ics.includes('SUMMARY:[촬영] 해 구도'), 'ics title');
assert.ok(ics.includes('TZID=Asia/Seoul'), 'ics seoul tz');
assert.ok(!buildIcsCalendar([{ uid: 'x', start: event.start, end: event.end, summary: 'a', description: 'b', location: 'c' }], 't').includes('VALARM'), 'no alarm when none chosen');

const nightMoon = whenTips({
  body: 'moon',
  candidate: { ...first, peak: new Date('2027-01-22T23:00:00+09:00'), start: new Date('2027-01-22T22:55:00+09:00'), end: new Date('2027-01-22T23:05:00+09:00') },
  ...JEJU,
  focalMm: 26,
});
assert.ok(nightMoon.setup[0].includes('삼각대가 필요'), 'night moon needs tripod');

// 카메라 조준: 세로·가로 어느 쪽으로 들어도 뒷면 카메라 축의 고도각·방위가 맞아야 합니다.
const near = (value: number | null, want: number, label: string) => assert.ok(value !== null && Math.abs(value - want) < 1e-6, `${label}: ${value}`);
near(cameraPitch(90, 0), 0, 'portrait level');
near(cameraPitch(120, 0), 30, 'portrait up 30');
near(cameraPitch(60, 0), -30, 'portrait down 30');
near(cameraPitch(90, 25), 0, 'portrait roll keeps level');
near(cameraPitch(0, 90), 0, 'landscape level');
near(cameraPitch(0, -90), 0, 'landscape other side level');
near(cameraPitch(180, 70), 20, 'landscape up 20');
near(cameraPitch(0, 70), -20, 'landscape down 20');
near(cameraHeading(30, 90, 0), 330, 'portrait heading = 360 - alpha');
near(cameraHeading(0, 0, 90), 270, 'landscape right-side-down faces west');
near(cameraHeading(0, 0, -90), 90, 'landscape left-side-down faces east');
assert.equal(cameraHeading(0, 180, 0), null, 'straight up has no heading');

console.log(`when checks passed · sun first ${first.peak.toISOString()} · 1yr empty scan ${never.tookMs}ms · 2yr moon scan ${neverTwo.tookMs}ms`);
