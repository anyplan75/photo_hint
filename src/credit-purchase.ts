import { httpsCallable } from 'firebase/functions';
import { firebaseServices } from './firebase-app';
import { packByProductId } from './point-packs';

export type CreditResult = {
  ok: true;
  productId: string;
  transactionId: string;
  creditedPoints: number;
  balance: number;
  alreadyProcessed: boolean;
};

export type CreditError = {
  ok: false;
  detail: string;
};

/**
 * 네이티브 구매 JWS를 Cloud Function에 넘겨 잔액을 올립니다.
 * 클라이언트는 잔액을 직접 올리지 못합니다(Firestore 규칙).
 */
export async function creditAiPointsPurchase(input: {
  productId: string;
  transactionId: string;
  signedTransaction: string;
}): Promise<CreditResult | CreditError> {
  const pack = packByProductId(input.productId);
  if (!pack) return { ok: false, detail: '알 수 없는 상품입니다.' };
  const services = firebaseServices();
  if (!services?.functions) {
    return { ok: false, detail: '계정 연결이 없어 구매를 반영할 수 없습니다.' };
  }
  try {
    const call = httpsCallable<
      { signedTransaction: string; productId: string; transactionId: string },
      { productId: string; transactionId: string; creditedPoints: number; balance: number; alreadyProcessed: boolean }
    >(services.functions, 'creditAiPointsPurchase');
    const result = await call({
      signedTransaction: input.signedTransaction,
      productId: input.productId,
      transactionId: input.transactionId,
    });
    return {
      ok: true,
      productId: result.data.productId,
      transactionId: result.data.transactionId,
      creditedPoints: result.data.creditedPoints,
      balance: result.data.balance,
      alreadyProcessed: result.data.alreadyProcessed,
    };
  } catch (caught) {
    const message =
      caught && typeof caught === 'object' && 'message' in caught
        ? String((caught as { message: unknown }).message)
        : '구매 반영에 실패했습니다.';
    return { ok: false, detail: message };
  }
}
