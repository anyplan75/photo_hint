// 인공지능은 Cloud Functions(askGeminiJson)만 통해 호출합니다.
// 클라이언트에 Gemini API 키를 두지 않습니다. 서버 시크릿 이름은 GEMINI_API_KEY 입니다.

import { httpsCallable } from 'firebase/functions';
import { firebaseServices } from './firebase-app';

export type AiState = 'missing' | 'checking' | 'connected' | 'rejected' | 'empty';

export interface AiConnection {
  state: AiState;
  detail: string;
}

export interface AdvicePlace {
  id: string;
  name: string;
  distanceKm: number | null;
  score: number;
}

export interface AdvicePost {
  id: string;
  summary: string;
}

const MISSING: AiConnection = {
  state: 'missing',
  detail: '인공지능이 연결되지 않았습니다. 계정 연결이 없거나 로그인이 필요합니다. 자리와 사진 글은 만들지 않습니다.',
};

/** 일정·자리 분석에 쓸 짧은 미연결 안내입니다. */
export const GEMINI_UNCONNECTED = '미연결';

/** Firebase가 준비됐고 로그인돼 있으면 서버 Gemini를 부를 수 있습니다. */
export function hasGeminiKey(): boolean {
  const services = firebaseServices();
  return Boolean(services?.auth.currentUser && services.functions);
}

/** 호출 전에 화면에 적을 연결 상태입니다. */
export function aiAvailability(): AiConnection {
  const services = firebaseServices();
  if (!services) {
    return {
      state: 'missing',
      detail: '인공지능 서버(계정)가 설정되지 않았습니다. 자리와 사진 글은 만들지 않습니다.',
    };
  }
  if (!services.auth.currentUser) {
    return {
      state: 'missing',
      detail: '인공지능을 쓰려면 로그인이 필요합니다. 자리와 사진 글은 만들지 않습니다.',
    };
  }
  return { state: 'checking', detail: '인공지능 서버에 연결을 확인하는 중입니다.' };
}

/**
 * JSON 스키마로 한 번 묻습니다. 서버 시크릿으로만 Gemini를 호출합니다.
 * 일정처럼 이미 계산된 후보만 고르게 할 때 씁니다.
 */
export async function askGeminiJson(
  system: string,
  script: string,
  schema: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ status: AiConnection; text: string }> {
  if (signal.aborted) return { status: MISSING, text: '' };
  if (!hasGeminiKey()) {
    return { status: { state: 'missing', detail: GEMINI_UNCONNECTED }, text: '' };
  }
  try {
    const text = await callAskGemini(system, script, schema);
    if (signal.aborted) return { status: MISSING, text: '' };
    if (text.trim()) {
      return { status: { state: 'connected', detail: '인공지능이 연결되었습니다.' }, text };
    }
    return { status: emptyAfterRetry(), text: '' };
  } catch (error) {
    if (signal.aborted) return { status: MISSING, text: '' };
    return { status: rejectedFromError(error), text: '' };
  }
}

/**
 * 이미 있는 자리만 지금 위치에서 가 볼 순서로 묻습니다.
 * 답에 없는 이름은 버립니다. 새 자리는 만들지 않습니다.
 * 본문이 비면 짧은 질문으로 한 번만 다시 묻습니다.
 */
export async function advisePlaces(places: AdvicePlace[], signal: AbortSignal): Promise<{ status: AiConnection; placeIds: string[] }> {
  const listed = places.slice(0, 12);
  const script = [
    '지금 위치 주변의 아래 자리만 가 볼 순서로 정렬하라.',
    'JSON 하나만. 키는 order. 값은 아래 이름만.',
    ...listed.map((place) => place.name),
  ].join('\n');
  const shorter = ['이름만 순서 JSON. 키는 order.', ...listed.map((place) => place.name)].join('\n');
  return ask(script, shorter, listed.map((place) => ({ id: place.id, name: place.name })), signal);
}

/**
 * 이미 받아 온 글 주소만 고르게 합니다.
 * 그림 주소와 새 글은 받지 않습니다.
 */
export async function advisePosts(posts: AdvicePost[], signal: AbortSignal): Promise<{ status: AiConnection; postIds: string[] }> {
  const script = [
    '아래 공개 글만 지금 위치 주변 자리와 관련 있는 순서로 골라라.',
    'posts 배열에는 아래 id만 넣어라. 그림 주소는 넣지 마라.',
    ...posts.slice(0, 12).map((post) => `- id: ${post.id} | 문장: ${post.summary}`),
  ].join('\n');
  const listed = posts.slice(0, 12).map((post) => ({ id: post.id, name: post.id }));
  const result = await ask(script, `글 주소만 순서 JSON. 키는 order.\n${listed.map((post) => post.id).join('\n')}`, listed, signal);
  return { status: result.status, postIds: result.placeIds };
}

async function ask(
  script: string,
  shorter: string,
  places: { id: string; name: string }[],
  signal: AbortSignal,
): Promise<{ status: AiConnection; placeIds: string[] }> {
  if (!hasGeminiKey()) return { status: MISSING, placeIds: [] };
  if (places.length === 0) return { status: emptyAfterRetry(), placeIds: [] };
  const system =
    '너는 촬영 자리 안내자다. 사용자가 준 이름만 순서를 정한다. 새 장소와 그림 주소는 만들지 마라. JSON만 써라. 키는 order.';
  const schema = {
    type: 'OBJECT',
    properties: { order: { type: 'ARRAY', items: { type: 'STRING' } } },
    required: ['order'],
  };
  const first = await askGeminiJson(system, script, schema, signal);
  if (signal.aborted) return { status: MISSING, placeIds: [] };
  let text = first.text;
  let failure = first.status.state === 'connected' ? null : first.status;
  if (!text.trim()) {
    const second = await askGeminiJson(system, shorter, schema, signal);
    if (signal.aborted) return { status: MISSING, placeIds: [] };
    text = second.text;
    if (second.status.state !== 'connected') failure = second.status;
  }
  if (!text.trim()) return { status: failure ?? emptyAfterRetry(), placeIds: [] };
  const ids = readOrder(text, places);
  if (ids.length === 0) {
    return {
      status: {
        state: 'empty',
        detail: '인공지능 답의 이름이 지금 목록과 맞지 않습니다. 새 자리는 만들지 않고 계산된 점수 목록을 그대로 둡니다.',
      },
      placeIds: [],
    };
  }
  return {
    status: { state: 'connected', detail: '인공지능이 연결되었습니다. 받아 둔 목록 안에서만 가 볼 순서를 골랐습니다.' },
    placeIds: ids,
  };
}

async function callAskGemini(
  system: string,
  script: string,
  schema: Record<string, unknown> | null,
): Promise<string> {
  const services = firebaseServices();
  if (!services?.functions || !services.auth.currentUser) {
    throw new AdviceError(MISSING);
  }
  const call = httpsCallable<
    { system: string; script: string; schema: Record<string, unknown> | null },
    { text: string; detail: string }
  >(services.functions, 'askGeminiJson');
  const result = await call({ system, script, schema });
  return typeof result.data?.text === 'string' ? result.data.text : '';
}

class AdviceError extends Error {
  status: AiConnection;
  constructor(status: AiConnection) {
    super(status.detail);
    this.status = status;
  }
}

function emptyAfterRetry(): AiConnection {
  return {
    state: 'empty',
    detail: '인공지능에 두 번 물었지만 답 본문이 비었습니다. 계산된 점수 목록을 그대로 둡니다.',
  };
}

function rejectedFromError(error: unknown): AiConnection {
  if (error instanceof AdviceError) return error.status;
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  if (code.includes('unauthenticated')) {
    return { state: 'missing', detail: '인공지능을 쓰려면 로그인이 필요합니다.' };
  }
  if (code.includes('failed-precondition')) {
    return { state: 'missing', detail: GEMINI_UNCONNECTED };
  }
  const message =
    error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string'
      ? (error as { message: string }).message
      : '인공지능 서버에 연결하지 못했습니다. 추천은 만들지 않습니다.';
  return { state: 'rejected', detail: message };
}

/** 모델 답에서 허용된 id만 꺼냅니다. 없는 id는 버립니다. */
export function readIds(text: string, keyName: 'places' | 'posts', allowed: Set<string>): string[] {
  return readOrder(
    text,
    [...allowed].map((id) => ({ id, name: id })),
  ).filter((id) => {
    const list = extractList(text, keyName);
    return list.includes(id);
  });
}

/** 답의 order, places, posts 안에서 이미 있는 자리만 순서로 고릅니다. */
export function readOrder(text: string, places: { id: string; name: string }[]): string[] {
  const byId = new Map(places.map((place) => [place.id, place.id]));
  const byName = new Map(places.map((place) => [norm(place.name), place.id]));
  const raw = extractList(text, 'order').concat(extractList(text, 'places'), extractList(text, 'posts'));
  const ids: string[] = [];
  for (const item of raw) {
    const id = byId.get(item) ?? byName.get(norm(item));
    if (!id || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

function extractList(text: string, keyName: string): string[] {
  const match = text.match(/\{[\s\S]*\}/);
  const source = match?.[0] ?? text;
  try {
    const parsed = JSON.parse(source) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string');
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (parsed as Record<string, unknown>)[keyName];
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '');
}
