import { upcomingEvents, eventKindLabel } from '../src/events';
import { JEJU_SPOTS } from '../src/region-places';

let failed = false;

function assert(condition: boolean, message: string) {
  if (!condition) {
    failed = true;
    console.error(`FAIL ${message}`);
  }
}

const now = new Date('2026-12-02T03:00:00Z');
const events = upcomingEvents(now);
assert(events.length >= 10, `enough upcoming events, got ${events.length}`);

const kinds = new Set(events.map((event) => event.kind));
for (const need of ['supermoon', 'meteor', 'golden-hour', 'blue-hour', 'sunrise-extreme', 'new-moon', 'star-rise'] as const) {
  assert(kinds.has(need), `includes ${need}`);
}

for (const event of events) {
  assert(event.name.length > 0, `${event.id} has name`);
  assert(event.why.length > 0, `${event.id} has why`);
  assert(event.places.length >= 1, `${event.id} has places`);
  assert(event.windowEnd.getTime() >= event.windowStart.getTime(), `${event.id} window order`);
  for (const place of event.places) {
    if (place.source === 'jeju-osm') {
      assert(
        JEJU_SPOTS.some((spot) => spot.name === place.name && spot.osm === place.osm),
        `${place.name} is a real Jeju OSM spot`,
      );
    }
  }
  assert(eventKindLabel(event.kind).length > 0, `${event.kind} label`);
}

const names = events.map((event) => event.name);
assert(!names.some((name) => name.includes('가짜') || name.includes('예시')), 'no invented placeholder names');

if (failed) {
  console.error('check-events failed');
  process.exit(1);
}
console.log(`check-events ok · ${events.length} events · kinds ${[...kinds].join(', ')}`);
