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

type AskGeminiRequest = {
  system?: string;
  script?: string;
  schema?: Record<string, unknown> | null;
};

type AskGeminiResponse = {
  text: string;
  detail: string;
};

/**
 * 클라이언트는 Generative Language를 직접 부르지 않습니다.
 * 로그인 사용자의 질문만 서버 시크릿으로 Gemini에 전달합니다.
 */
export const askGeminiJson = onCall(
  {
    enforceAppCheck: false,
    cors: true,
    secrets: [geminiApiKey],
    timeoutSeconds: 60,
  },
  async (request: CallableRequest<AskGeminiRequest>): Promise<AskGeminiResponse> => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
    }
    const system = typeof request.data?.system === 'string' ? request.data.system : '';
    const script = typeof request.data?.script === 'string' ? request.data.script : '';
    const schema =
      request.data?.schema && typeof request.data.schema === 'object' ? request.data.schema : null;
    const apiKey = geminiApiKey.value().trim();
    if (!apiKey) {
      throw new HttpsError('failed-precondition', '서버에 인공지능 암호(GEMINI_API_KEY)가 없습니다.');
    }
    const result = await generateGeminiJson({ apiKey, system, script, schema });
    if (result.kind === 'text') {
      return { text: result.text, detail: '인공지능이 연결되었습니다.' };
    }
    if (result.kind === 'empty') {
      return { text: '', detail: '인공지능 답 본문이 비었습니다.' };
    }
    throw new HttpsError('unavailable', result.detail);
  },
);

export const creditAiPointsPurchase = onCall(
  {
    enforceAppCheck: false,
    cors: true,
  },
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
