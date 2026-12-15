/** 서버에만 두는 Gemini 시스템·유저 프롬프트입니다. 클라이언트에 복사하지 않습니다. */

export const PLACE_ORDER_SYSTEM =
  '너는 촬영 자리 안내자다. 사용자가 준 이름만 순서를 정한다. 새 장소와 그림 주소는 만들지 마라. JSON만 써라. 키는 order.';

export const PLACE_SCHEDULE_SYSTEM =
  '너는 사진 촬영 일정 도우미다. 사용자가 저장한 구도 의도를 읽고, 준 후보 id만 골라 시간대와 촬영 노하우를 안내한다. 새 장소와 가짜 시각은 만들지 않는다. JSON만 쓴다.';

export const ORDER_SCHEMA = {
  type: 'OBJECT',
  properties: { order: { type: 'ARRAY', items: { type: 'STRING' } } },
  required: ['order'],
} as const;

export const SCHEDULE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    picks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          factId: { type: 'STRING' },
          title: { type: 'STRING' },
          why: { type: 'STRING' },
        },
        required: ['factId', 'title', 'why'],
      },
    },
  },
  required: ['picks'],
} as const;

export type ScheduleFactInput = {
  id: string;
  label: string;
  startIso: string;
  endIso: string;
  body: string;
  azimuth: number | null;
  altitude: number | null;
  note: string;
};

export function placeOrderScript(names: string[]): { script: string; shorter: string } {
  const listed = names.slice(0, 12);
  return {
    script: ['지금 위치 주변의 아래 자리만 가 볼 순서로 정렬하라.', 'JSON 하나만. 키는 order. 값은 아래 이름만.', ...listed].join(
      '\n',
    ),
    shorter: ['이름만 순서 JSON. 키는 order.', ...listed].join('\n'),
  };
}

export function publicNotesScript(posts: { id: string; summary: string }[]): { script: string; shorter: string } {
  const listed = posts.slice(0, 12);
  return {
    script: [
      '아래 공개 글만 지금 위치 주변 자리와 관련 있는 순서로 골라라.',
      'posts 배열에는 아래 id만 넣어라. 그림 주소는 넣지 마라.',
      ...listed.map((post) => `- id: ${post.id} | 문장: ${post.summary}`),
    ].join('\n'),
    shorter: `글 주소만 순서 JSON. 키는 order.\n${listed.map((post) => post.id).join('\n')}`,
  };
}

export function placeScheduleScript(input: {
  placeName: string;
  lat: number;
  lng: number;
  ridgeNote: string | null;
  intent: string | null;
  facts: ScheduleFactInput[];
}): string {
  const facts = input.facts.slice(0, 40);
  return [
    `자리 이름: ${input.placeName}`,
    `좌표: ${input.lat.toFixed(5)}, ${input.lng.toFixed(5)} (Asia/Seoul)`,
    input.ridgeNote
      ? `능선: ${input.ridgeNote}`
      : '능선: 맵박스 지형을 읽지 못했거나 막힘이 확인되지 않음. 능선을 지어 내지 말 것.',
    input.intent
      ? `저장된 구도 의도: ${input.intent} 이 의도에 맞는 시간대(빛 방향·고도·화각)와 짧은 촬영 노하우를 why에 적어라.`
      : '저장된 구도 없음. 좌표·해·달·능선만으로 고른다.',
    '아래 후보만 골라 3~5개 일정 JSON을 만들어라. picks 배열. 각 항목은 factId(아래 id만), title(짧은 한국어), why(해·달·별·능선 + 구도 의도·촬영 노하우).',
    '새 장소 이름·가짜 날짜·목록에 없는 factId는 넣지 마라.',
    ...facts.map(
      (fact) =>
        `- id:${fact.id} | ${fact.label} | ${fact.startIso}~${fact.endIso} | ${fact.body} | 방위 ${fact.azimuth ?? '-'} 고도 ${fact.altitude ?? '-'} | ${fact.note}`,
    ),
  ].join('\n');
}
