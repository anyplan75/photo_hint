import { useEffect, useState } from 'react';
import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  Timestamp,
  type Firestore,
} from 'firebase/firestore';
import { firebaseServices } from './firebase-app';

/**
 * AI 일정 분석 포인트(토큰).
 * 가격 판단: Gemini Flash급 유료 원가는 입력·출력 합쳐 장소 1회 분석이 대략 수 원(1~5원대).
 * 그래서 1회 분석 = 1포인트 = 100원으로 두고 마진을 확보한다.
 */
export const ANALYSIS_POINT_COST = 1;
export const POINT_WON = 100;

/** [photo_hint]_ AI 포인트. 규칙 문법이 한글·대괄호를 경로로 받지 않아 영문 말머리를 씁니다. */
export const POINTS_COLLECTION = 'photo_hint_ai_points';

export const PRICE_LABEL = `1회 분석 = ${ANALYSIS_POINT_COST}포인트 · ${POINT_WON}원`;

export type PointGate =
  | { kind: 'free'; detail: string }
  | { kind: 'need-login'; detail: string }
  | { kind: 'insufficient'; detail: string; balance: number }
  | { kind: 'error'; detail: string }
  | { kind: 'reserved'; balanceAfterReserve: number };

function pointsRef(db: Firestore, uid: string) {
  return doc(db, POINTS_COLLECTION, uid);
}

function readBalance(data: Record<string, unknown> | undefined): { balance: number; held: number } {
  const balance = typeof data?.balance === 'number' && Number.isFinite(data.balance) ? Math.floor(data.balance) : 0;
  const held = typeof data?.held === 'number' && Number.isFinite(data.held) ? Math.floor(data.held) : 0;
  return { balance: Math.max(0, balance), held: Math.max(0, held) };
}

/** 로그인 사용자 잔액을 구독합니다. 문서가 없으면 0으로 봅니다. */
export function useAiPoints(uid: string | null): { ready: boolean; balance: number | null } {
  const [ready, setReady] = useState(!uid);
  const [balance, setBalance] = useState<number | null>(uid ? null : null);

  useEffect(() => {
    if (!uid) {
      setReady(true);
      setBalance(null);
      return;
    }
    const services = firebaseServices();
    if (!services) {
      setReady(true);
      setBalance(null);
      return;
    }
    setReady(false);
    return onSnapshot(
      pointsRef(services.db, uid),
      (snap) => {
        if (!snap.exists()) setBalance(0);
        else setBalance(readBalance(snap.data() as Record<string, unknown>).balance);
        setReady(true);
      },
      () => {
        setBalance(null);
        setReady(true);
      },
    );
  }, [uid]);

  return { ready, balance };
}

/**
 * AI 호출 직전에 1포인트를 held로 옮깁니다.
 * 문서가 없으면 balance 0으로 만들고 부족으로 돌립니다(일반 유저는 잔액을 올릴 수 없음).
 */
export async function reserveAnalysisPoint(uid: string): Promise<PointGate> {
  const services = firebaseServices();
  if (!services) return { kind: 'error', detail: '계정 연결이 없어 포인트를 확인할 수 없습니다.' };
  const ref = pointsRef(services.db, uid);
  try {
    return await runTransaction(services.db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        tx.set(ref, { balance: 0, held: 0, updatedAt: Timestamp.now() });
        return {
          kind: 'insufficient' as const,
          balance: 0,
          detail: `포인트가 부족합니다. AI 일정 분석은 ${PRICE_LABEL}입니다. 잔액 0포인트.`,
        };
      }
      const { balance, held } = readBalance(snap.data() as Record<string, unknown>);
      if (balance < ANALYSIS_POINT_COST) {
        return {
          kind: 'insufficient' as const,
          balance,
          detail: `포인트가 부족합니다. AI 일정 분석은 ${PRICE_LABEL}입니다. 잔액 ${balance}포인트.`,
        };
      }
      const nextBalance = balance - ANALYSIS_POINT_COST;
      tx.update(ref, {
        balance: nextBalance,
        held: held + ANALYSIS_POINT_COST,
        updatedAt: Timestamp.now(),
      });
      return { kind: 'reserved' as const, balanceAfterReserve: nextBalance };
    });
  } catch {
    return { kind: 'error', detail: '포인트 차감에 실패했습니다. 잠시 뒤 다시 시도해 주세요.' };
  }
}

/** AI 분석이 성공했을 때 held만 내려 소비를 확정합니다. */
export async function commitReservedPoint(uid: string): Promise<void> {
  const services = firebaseServices();
  if (!services) return;
  const ref = pointsRef(services.db, uid);
  await runTransaction(services.db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const { balance, held } = readBalance(snap.data() as Record<string, unknown>);
    if (held < ANALYSIS_POINT_COST) return;
    tx.update(ref, {
      balance,
      held: held - ANALYSIS_POINT_COST,
      updatedAt: Timestamp.now(),
    });
  });
}

/** AI 분석이 실패·중단됐을 때 held를 잔액으로 되돌립니다. */
export async function releaseReservedPoint(uid: string): Promise<void> {
  const services = firebaseServices();
  if (!services) return;
  const ref = pointsRef(services.db, uid);
  await runTransaction(services.db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const { balance, held } = readBalance(snap.data() as Record<string, unknown>);
    if (held < ANALYSIS_POINT_COST) return;
    tx.update(ref, {
      balance: balance + ANALYSIS_POINT_COST,
      held: held - ANALYSIS_POINT_COST,
      updatedAt: Timestamp.now(),
    });
  });
}

/** 한 번만 읽어 잔액을 확인합니다(검사·시드 확인용). */
export async function readPointBalance(uid: string): Promise<number | null> {
  const services = firebaseServices();
  if (!services) return null;
  const snap = await getDoc(pointsRef(services.db, uid));
  if (!snap.exists()) return 0;
  return readBalance(snap.data() as Record<string, unknown>).balance;
}
