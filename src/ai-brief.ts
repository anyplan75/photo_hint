// 인공지능은 Cloud Functions만 통해 호출합니다.
// 프롬프트와 Gemini API 키는 서버에만 둡니다. 시크릿 이름: GEMINI_API_KEY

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
  detail:
    '인공지능이 연결되지 않았습니다. 계정 연결·로그인이 없거나 서버가 준비되지 않았습니다. 장면 점수·천문 계산 목록은 그대로 두고, AI 순서·문장은 만들지 않습니다.',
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
 * 이미 있는 자리만 지금 위치에서 가 볼 순서로 묻습니다.
 * 프롬프트는 서버 `advisePlaceOrder`에만 있습니다.
 */
export async function advisePlaces(places: AdvicePlace[], signal: AbortSignal): Promise<{ status: AiConnection; placeIds: string[] }> {
  if (signal.aborted) return { status: MISSING, placeIds: [] };
  if (!hasGeminiKey()) return { status: MISSING, placeIds: [] };
  const listed = places.slice(0, 12).map((place) => ({ id: place.id, name: place.name }));
  if (listed.length === 0) {
    return { status: emptyAfterRetry(), placeIds: [] };
  }
  try {
    const services = firebaseServices();
    if (!services?.functions) return { status: MISSING, placeIds: [] };
    const call = httpsCallable<{ places: { id: string; name: string }[] }, { order: string[]; detail: string }>(
      services.functions,
      'advisePlaceOrder',
    );
    const result = await call({ places: listed });
    if (signal.aborted) return { status: MISSING, placeIds: [] };
    const allowed = new Set(listed.map((place) => place.id));
    const placeIds = (result.data?.order ?? []).filter((id) => allowed.has(id));
    if (placeIds.length === 0) {
      return {
        status: {
          state: 'empty',
          detail: result.data?.detail || '인공지능 답의 이름이 지금 목록과 맞지 않습니다. 계산된 점수 목록을 그대로 둡니다.',
        },
        placeIds: [],
      };
    }
    return {
      status: {
        state: 'connected',
        detail: result.data?.detail || '인공지능이 연결되었습니다. 받아 둔 목록 안에서만 가 볼 순서를 골랐습니다.',
      },
      placeIds,
    };
  } catch (error) {
    if (signal.aborted) return { status: MISSING, placeIds: [] };
    return { status: rejectedFromError(error), placeIds: [] };
  }
}

/**
 * 이미 받아 온 글 주소만 고르게 합니다.
 * 프롬프트는 서버 `advisePublicNotes`에만 있습니다.
 */
export async function advisePosts(posts: AdvicePost[], signal: AbortSignal): Promise<{ status: AiConnection; postIds: string[] }> {
  if (signal.aborted) return { status: MISSING, postIds: [] };
  if (!hasGeminiKey()) return { status: MISSING, postIds: [] };
  const listed = posts.slice(0, 12).map((post) => ({ id: post.id, summary: post.summary }));
  if (listed.length === 0) {
    return { status: emptyAfterRetry(), postIds: [] };
  }
  try {
    const services = firebaseServices();
    if (!services?.functions) return { status: MISSING, postIds: [] };
    const call = httpsCallable<{ posts: { id: string; summary: string }[] }, { order: string[]; detail: string }>(
      services.functions,
      'advisePublicNotes',
    );
    const result = await call({ posts: listed });
    if (signal.aborted) return { status: MISSING, postIds: [] };
    const allowed = new Set(listed.map((post) => post.id));
    const postIds = (result.data?.order ?? []).filter((id) => allowed.has(id));
    if (postIds.length === 0) {
      return {
        status: {
          state: 'empty',
          detail: result.data?.detail || '인공지능 답의 글이 지금 목록과 맞지 않습니다.',
        },
        postIds: [],
      };
    }
    return {
      status: {
        state: 'connected',
        detail: result.data?.detail || '인공지능이 연결되었습니다.',
      },
      postIds,
    };
  } catch (error) {
    if (signal.aborted) return { status: MISSING, postIds: [] };
    return { status: rejectedFromError(error), postIds: [] };
  }
}

function emptyAfterRetry(): AiConnection {
  return {
    state: 'empty',
    detail: '인공지능에 물었지만 쓸 답이 없습니다. 계산된 점수 목록을 그대로 둡니다.',
  };
}

function rejectedFromError(error: unknown): AiConnection {
  const code =
    error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  if (code.includes('unauthenticated')) {
    return { state: 'missing', detail: '인공지능을 쓰려면 로그인이 필요합니다.' };
  }
  if (code.includes('failed-precondition')) {
    return { state: 'missing', detail: GEMINI_UNCONNECTED };
  }
  if (code.includes('resource-exhausted')) {
    return { state: 'rejected', detail: '포인트가 부족합니다.' };
  }
  const message =
    error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string'
      ? (error as { message: string }).message
      : '인공지능 서버에 연결하지 못했습니다. 추천은 만들지 않습니다.';
  return { state: 'rejected', detail: message };
}
