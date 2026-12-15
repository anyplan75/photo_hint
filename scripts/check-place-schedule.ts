import { buildIcs, googleCalendarUrl, type PlaceScheduleResult } from '../src/place-schedule';

let failed = false;
function assert(condition: boolean, message: string) {
  if (!condition) {
    failed = true;
    console.error(`FAIL ${message}`);
  }
}

const sample: PlaceScheduleResult = {
  pointId: 'p1',
  placeName: '협재 해수욕장',
  lat: 33.395112,
  lng: 126.24028,
  status: { state: 'missing', detail: '미연결' },
  billingNote: '오프라인·미연결 폴백 · 포인트 차감 없음(천문·좌표로 계산한 후보만)',
  aiCharged: false,
  ridgeNote: null,
  facts: [],
  slots: [
    {
      id: 'golden-pm-2026-12-02',
      title: '협재 해수욕장 · 저녁 골든아워',
      start: new Date('2026-12-02T08:00:00Z'),
      end: new Date('2026-12-02T08:40:00Z'),
      why: '일몰 직전 해 방위 서남.',
      factId: 'golden-pm-2026-12-02',
    },
  ],
  builtAt: '2026-12-02T03:00:00.000Z',
};

const ics = buildIcs(sample);
assert(ics.includes('BEGIN:VCALENDAR'), 'ics calendar');
assert(ics.includes('TZID=Asia/Seoul'), 'ics seoul tz');
assert(ics.includes('협재'), 'ics place name');
assert(!ics.includes('예시장소'), 'no invented place');

const link = googleCalendarUrl(sample, sample.slots[0]);
assert(link.includes('calendar.google.com'), 'google link');
assert(link.includes('ctz=Asia%2FSeoul'), 'google seoul');

if (failed) process.exit(1);
console.log('check-place-schedule ok');
