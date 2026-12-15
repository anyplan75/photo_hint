import { readFileSync } from 'fs';
import { join } from 'path';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  Environment,
  SignedDataVerifier,
  type JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library';
import { generateGeminiJson } from './gemini';
import { packForProduct } from './packs';
import {
  ORDER_SCHEMA,
  PLACE_ORDER_SYSTEM,
  PLACE_SCHEDULE_SYSTEM,
  SCHEDULE_SCHEMA,
  placeOrderScript,
  placeScheduleScript,
  publicNotesScript,
  type ScheduleFactInput,
} from './prompts';

initializeApp();

setGlobalOptions({
  region: 'asia-northeast3',
  maxInstances: 10,
});

/** Gemini API 키. 값은 Secret Manager에만 둡니다. 이름: GEMINI_API_KEY */
const geminiApiKey = defineSecret('GEMINI_API_KEY');

/** 촬영 지점·포인트와 같은 서울 DB */
const DATABASE_ID = 'geuttae-places';
const POINTS_COLLECTION = 'photo_hint_ai_points';
/** 이미 지급한 트랜잭션(위조·중복 방지) */
const IAP_TX_COLLECTION = 'photo_hint_iap_transactions';
const BUNDLE_ID = 'com.anyplan75.geuttae';
const APP_APPLE_ID = 6824320241;
const ANALYSIS_POINT_COST = 1;

const callableOpts = {
  enforceAppCheck: true,
  cors: true,
};

const geminiCallableOpts = {
  enforceAppCheck: true,
  cors: true,
  secrets: [geminiApiKey],
  timeoutSeconds: 60,
};

type CreditRequest = {
  signedTransaction?: string;
  productId?: string;
  transactionId?: string;
};

type CreditResponse = {
  productId: string;
  transactionId: string;
  creditedPoints: number;
  balance: number;
  alreadyProcessed: boolean;
};

function loadAppleRoot(): Buffer {
  return readFileSync(join(__dirname, '..', 'certs', 'AppleRootCA-G3.pem'));
}

function makeVerifier(environment: Environment): SignedDataVerifier {
  return new SignedDataVerifier(
    [loadAppleRoot()],
    true,
    environment,
    BUNDLE_ID,
    APP_APPLE_ID,
  );
}

async function decodeTransaction(signedTransaction: string): Promise<JWSTransactionDecodedPayload> {
  const rootsNote = 'Apple Root CA - G3';
  try {
    return await makeVerifier(Environment.PRODUCTION).verifyAndDecodeTransaction(signedTransaction);
  } catch (prodError) {
    try {
      return await makeVerifier(Environment.SANDBOX).verifyAndDecodeTransaction(signedTransaction);
    } catch (sandboxError) {
      const detail = [
        rootsNote,
        `production: ${prodError instanceof Error ? prodError.message : String(prodError)}`,
        `sandbox: ${sandboxError instanceof Error ? sandboxError.message : String(sandboxError)}`,
      ].join(' | ');
      throw new HttpsError('invalid-argument', `Apple 거래 서명을 확인하지 못했습니다. ${detail}`);
    }
  }
}

function requireUid(request: CallableRequest<unknown>): string {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
  }
  return request.auth.uid;
}

function requireGeminiKey(): string {
  const apiKey = geminiApiKey.value().trim();
  if (!apiKey) {
    throw new HttpsError('failed-precondition', '서버에 인공지능 암호(GEMINI_API_KEY)가 없습니다.');
  }
  return apiKey;
}

function readOrderIds(text: string, allowed: string[]): string[] {
  const byId = new Map(allowed.map((id) => [id, id]));
  const byName = new Map(allowed.map((id) => [id.trim().toLowerCase().replace(/\s+/g, ''), id]));
  const match = text.match(/\{[\s\S]*\}/);
  const source = match?.[0] ?? text;
  let raw: string[] = [];
  try {
    const parsed = JSON.parse(source) as unknown;
    if (Array.isArray(parsed)) {
      raw = parsed.filter((item): item is string => typeof item === 'string');
    } else if (parsed && typeof parsed === 'object') {
      for (const key of ['order', 'places', 'posts']) {
        const list = (parsed as Record<string, unknown>)[key];
        if (Array.isArray(list)) {
          raw = raw.concat(list.filter((item): item is string => typeof item === 'string'));
        }
      }
    }
  } catch {
    raw = [];
  }
  const ids: string[] = [];
  for (const item of raw) {
    const id = byId.get(item) ?? byName.get(item.trim().toLowerCase().replace(/\s+/g, ''));
    if (!id || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

async function askWithRetry(
  apiKey: string,
  system: string,
  script: string,
  shorter: string,
  schema: Record<string, unknown>,
): Promise<{ text: string; detail: string }> {
  const first = await generateGeminiJson({ apiKey, system, script, schema });
  if (first.kind === 'text' && first.text.trim()) {
    return { text: first.text, detail: '인공지능이 연결되었습니다.' };
  }
  const second = await generateGeminiJson({ apiKey, system, script: shorter, schema });
  if (second.kind === 'text' && second.text.trim()) {
    return { text: second.text, detail: '인공지능이 연결되었습니다.' };
  }
  if (first.kind === 'fail') throw new HttpsError('unavailable', first.detail);
  if (second.kind === 'fail') throw new HttpsError('unavailable', second.detail);
  return { text: '', detail: '인공지능 답 본문이 비었습니다.' };
}

type AdvisePlacesRequest = { places?: { id?: string; name?: string }[] };
type AdvisePostsRequest = { posts?: { id?: string; summary?: string }[] };

/** 자리 이름 목록만 받아 서버 프롬프트로 순서를 정합니다. */
export const advisePlaceOrder = onCall(
  geminiCallableOpts,
  async (request: CallableRequest<AdvisePlacesRequest>): Promise<{ order: string[]; detail: string }> => {
    requireUid(request);
    const places = (request.data?.places ?? [])
      .map((place) => ({
        id: typeof place.id === 'string' ? place.id.trim() : '',
        name: typeof place.name === 'string' ? place.name.trim() : '',
      }))
      .filter((place) => place.id && place.name)
      .slice(0, 12);
    if (places.length === 0) {
      return { order: [], detail: '줄 세울 자리가 없습니다.' };
    }
    const { script, shorter } = placeOrderScript(places.map((place) => place.name));
    const asked = await askWithRetry(
      requireGeminiKey(),
      PLACE_ORDER_SYSTEM,
      script,
      shorter,
      ORDER_SCHEMA as unknown as Record<string, unknown>,
    );
    const tokens = readOrderIds(
      asked.text,
      places.flatMap((place) => [place.id, place.name]),
    );
    const merged: string[] = [];
    for (const token of tokens) {
      const hit = places.find((place) => place.id === token || place.name === token);
      if (!hit || merged.includes(hit.id)) continue;
      merged.push(hit.id);
    }
    return {
      order: merged,
      detail:
        merged.length > 0
          ? '인공지능이 연결되었습니다. 받아 둔 목록 안에서만 가 볼 순서를 골랐습니다.'
          : asked.detail,
    };
  },
);

/** 공개 글 id만 받아 서버 프롬프트로 순서를 정합니다. */
export const advisePublicNotes = onCall(
  geminiCallableOpts,
  async (request: CallableRequest<AdvisePostsRequest>): Promise<{ order: string[]; detail: string }> => {
    requireUid(request);
    const posts = (request.data?.posts ?? [])
      .map((post) => ({
        id: typeof post.id === 'string' ? post.id.trim() : '',
        summary: typeof post.summary === 'string' ? post.summary.trim() : '',
      }))
      .filter((post) => post.id)
      .slice(0, 12);
    if (posts.length === 0) {
      return { order: [], detail: '줄 세울 글이 없습니다.' };
    }
    const { script, shorter } = publicNotesScript(posts);
    const asked = await askWithRetry(
      requireGeminiKey(),
      PLACE_ORDER_SYSTEM,
      script,
      shorter,
      ORDER_SCHEMA as unknown as Record<string, unknown>,
    );
    const order = readOrderIds(
      asked.text,
      posts.map((post) => post.id),
    );
    return {
      order,
      detail:
        order.length > 0
          ? '인공지능이 연결되었습니다. 받아 둔 목록 안에서만 순서를 골랐습니다.'
          : asked.detail,
    };
  },
);

type AnalyzeScheduleRequest = {
  placeName?: string;
  lat?: number;
  lng?: number;
  ridgeNote?: string | null;
  intent?: string | null;
  facts?: ScheduleFactInput[];
};

type SchedulePick = { factId: string; title: string; why: string };

type AnalyzeScheduleResponse = {
  picks: SchedulePick[];
  detail: string;
  charged: boolean;
  balance: number;
  billingNote: string;
};

function parseSchedulePicks(text: string, allowed: Set<string>): SchedulePick[] {
  const match = text.match(/\{[\s\S]*\}/);
  const source = match?.[0] ?? text;
  try {
    const parsed = JSON.parse(source) as { picks?: unknown };
    if (!Array.isArray(parsed.picks)) return [];
    const out: SchedulePick[] = [];
    for (const row of parsed.picks) {
      if (!row || typeof row !== 'object') continue;
      const factId = typeof (row as { factId?: unknown }).factId === 'string' ? (row as { factId: string }).factId : '';
      const title = typeof (row as { title?: unknown }).title === 'string' ? (row as { title: string }).title.trim() : '';
      const why = typeof (row as { why?: unknown }).why === 'string' ? (row as { why: string }).why.trim() : '';
      if (!factId || !allowed.has(factId) || !title || !why) continue;
      if (out.some((item) => item.factId === factId)) continue;
      out.push({ factId, title: title.slice(0, 80), why: why.slice(0, 400) });
      if (out.length >= 5) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function adjustPoints(uid: string, deltaBalance: number, deltaHeld: number): Promise<number> {
  const db = getFirestore(DATABASE_ID);
  const ref = db.collection(POINTS_COLLECTION).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() ?? {};
    const balance = typeof data.balance === 'number' ? Math.floor(data.balance) : 0;
    const held = typeof data.held === 'number' ? Math.floor(data.held) : 0;
    const nextBalance = Math.max(0, balance + deltaBalance);
    const nextHeld = Math.max(0, held + deltaHeld);
    if (snap.exists) {
      tx.update(ref, { balance: nextBalance, held: nextHeld, updatedAt: FieldValue.serverTimestamp() });
    } else {
      tx.set(ref, { balance: nextBalance, held: nextHeld, updatedAt: FieldValue.serverTimestamp() });
    }
    return nextBalance;
  });
}

/**
 * 포인트 차감과 Gemini 일정 분석을 서버에서 한 번에 처리합니다.
 * 프롬프트는 서버에만 있고, 실패 시 잔액을 환급합니다.
 */
export const analyzePlaceSchedule = onCall(
  geminiCallableOpts,
  async (request: CallableRequest<AnalyzeScheduleRequest>): Promise<AnalyzeScheduleResponse> => {
    const uid = requireUid(request);
    const placeName = typeof request.data?.placeName === 'string' ? request.data.placeName.trim() : '';
    const lat = typeof request.data?.lat === 'number' ? request.data.lat : NaN;
    const lng = typeof request.data?.lng === 'number' ? request.data.lng : NaN;
    const ridgeNote = typeof request.data?.ridgeNote === 'string' ? request.data.ridgeNote : null;
    const intent = typeof request.data?.intent === 'string' ? request.data.intent : null;
    const facts = Array.isArray(request.data?.facts) ? request.data!.facts!.slice(0, 40) : [];
    if (!placeName || !Number.isFinite(lat) || !Number.isFinite(lng) || facts.length === 0) {
      throw new HttpsError('invalid-argument', '자리·좌표·후보 사실이 필요합니다.');
    }

    const db = getFirestore(DATABASE_ID);
    const walletRef = db.collection(POINTS_COLLECTION).doc(uid);
    const reserved = await db.runTransaction(async (tx) => {
      const snap = await tx.get(walletRef);
      const data = snap.data() ?? {};
      const balance = typeof data.balance === 'number' ? Math.floor(data.balance) : 0;
      const held = typeof data.held === 'number' ? Math.floor(data.held) : 0;
      if (balance < ANALYSIS_POINT_COST) {
        throw new HttpsError(
          'resource-exhausted',
          `포인트가 부족합니다. AI 일정 분석은 1회 1포인트입니다. 잔액 ${balance}포인트.`,
        );
      }
      const nextBalance = balance - ANALYSIS_POINT_COST;
      const nextHeld = held + ANALYSIS_POINT_COST;
      if (snap.exists) {
        tx.update(walletRef, {
          balance: nextBalance,
          held: nextHeld,
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        tx.set(walletRef, {
          balance: nextBalance,
          held: nextHeld,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return nextBalance;
    });

    const apiKey = requireGeminiKey();
    const script = placeScheduleScript({ placeName, lat, lng, ridgeNote, intent, facts });
    let asked;
    try {
      asked = await generateGeminiJson({
        apiKey,
        system: PLACE_SCHEDULE_SYSTEM,
        script,
        schema: SCHEDULE_SCHEMA as unknown as Record<string, unknown>,
      });
    } catch (error) {
      await adjustPoints(uid, ANALYSIS_POINT_COST, -ANALYSIS_POINT_COST);
      throw error;
    }

    const allowed = new Set(facts.map((fact) => fact.id).filter((id) => typeof id === 'string'));
    const picks =
      asked.kind === 'text' ? parseSchedulePicks(asked.text, allowed) : [];

    if (picks.length === 0) {
      const balance = await adjustPoints(uid, ANALYSIS_POINT_COST, -ANALYSIS_POINT_COST);
      return {
        picks: [],
        detail: asked.kind === 'fail' ? asked.detail : '인공지능 답에서 유효한 일정을 고르지 못했습니다.',
        charged: false,
        balance,
        billingNote: 'AI 분석 실패 · 포인트 환급',
      };
    }

    const balance = await adjustPoints(uid, 0, -ANALYSIS_POINT_COST);
    return {
      picks,
      detail: '인공지능이 연결되었습니다.',
      charged: true,
      balance: balance || reserved,
      billingNote: 'AI 분석 1회 · 1포인트 차감',
    };
  },
);

export const creditAiPointsPurchase = onCall(
  callableOpts,
  async (request: CallableRequest<CreditRequest>): Promise<CreditResponse> => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
    }
    const uid = request.auth.uid;
    const signedTransaction = request.data?.signedTransaction?.trim();
    const claimedProductId = request.data?.productId?.trim();
    if (!signedTransaction) {
      throw new HttpsError('invalid-argument', 'signedTransaction이 없습니다.');
    }

    const decoded = await decodeTransaction(signedTransaction);
    const productId = decoded.productId;
    const transactionId = decoded.transactionId;
    if (!productId || !transactionId) {
      throw new HttpsError('invalid-argument', '거래에 상품·거래 번호가 없습니다.');
    }
    if (claimedProductId && claimedProductId !== productId) {
      throw new HttpsError('invalid-argument', '요청 상품과 영수증 상품이 다릅니다.');
    }
    if (decoded.bundleId && decoded.bundleId !== BUNDLE_ID) {
      throw new HttpsError('permission-denied', '이 앱의 구매가 아닙니다.');
    }

    const pack = packForProduct(productId);
    if (!pack) {
      throw new HttpsError('failed-precondition', `지원하지 않는 상품입니다: ${productId}`);
    }

    const db = getFirestore(DATABASE_ID);
    const txRef = db.collection(IAP_TX_COLLECTION).doc(transactionId);
    const walletRef = db.collection(POINTS_COLLECTION).doc(uid);

    return db.runTransaction(async (tx) => {
      const existing = await tx.get(txRef);
      if (existing.exists) {
        const data = existing.data() ?? {};
        if (data.uid && data.uid !== uid) {
          throw new HttpsError('already-exists', '이미 다른 계정에 반영된 거래입니다.');
        }
        const wallet = await tx.get(walletRef);
        const balance = typeof wallet.data()?.balance === 'number' ? wallet.data()!.balance : 0;
        return {
          productId,
          transactionId,
          creditedPoints: pack.totalPoints,
          balance,
          alreadyProcessed: true,
        };
      }

      const wallet = await tx.get(walletRef);
      const prevBalance =
        wallet.exists && typeof wallet.data()?.balance === 'number' ? Math.floor(wallet.data()!.balance) : 0;
      const prevHeld =
        wallet.exists && typeof wallet.data()?.held === 'number' ? Math.floor(wallet.data()!.held) : 0;
      const nextBalance = prevBalance + pack.totalPoints;

      tx.set(txRef, {
        uid,
        productId,
        basePoints: pack.basePoints,
        bonusPoints: pack.bonusPoints,
        creditedPoints: pack.totalPoints,
        originalTransactionId: decoded.originalTransactionId ?? transactionId,
        environment: decoded.environment ?? null,
        createdAt: FieldValue.serverTimestamp(),
      });

      if (wallet.exists) {
        tx.update(walletRef, {
          balance: nextBalance,
          held: Math.max(0, prevHeld),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        tx.set(walletRef, {
          balance: nextBalance,
          held: 0,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      return {
        productId,
        transactionId,
        creditedPoints: pack.totalPoints,
        balance: nextBalance,
        alreadyProcessed: false,
      };
    });
  },
);
