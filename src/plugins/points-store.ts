import { Capacitor, registerPlugin } from '@capacitor/core';

export type StoreProductInfo = {
  productId: string;
  title: string;
  description: string;
  /** StoreKit이 알려 주는 지역 가격 문자열 (예: ₩1,200) */
  priceLabel: string;
  price: number;
};

export type PurchaseResult = {
  productId: string;
  transactionId: string;
  /** StoreKit 2 JWS — 서버에서 검증 후 포인트 지급 */
  signedTransaction: string;
};

type PointsStorePlugin = {
  getProducts(options: { productIds: string[] }): Promise<{ products: StoreProductInfo[] }>;
  purchase(options: { productId: string }): Promise<PurchaseResult>;
  restore(): Promise<{ purchases: PurchaseResult[] }>;
};

const NativePointsStore = registerPlugin<PointsStorePlugin>('PointsStore');

/** iOS(및 맥에서 연 아이폰 앱)에서만 네이티브 결제가 됩니다. 웹·순수 맥 셸은 false. */
export function canUseNativeIap(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
}

export async function loadStoreProducts(productIds: string[]): Promise<StoreProductInfo[]> {
  if (!canUseNativeIap()) return [];
  const { products } = await NativePointsStore.getProducts({ productIds });
  return products;
}

export async function purchaseStoreProduct(productId: string): Promise<PurchaseResult> {
  if (!canUseNativeIap()) {
    throw new Error('포인트 구매는 아이폰·아이패드 앱(앱 스토어)에서만 할 수 있습니다.');
  }
  return NativePointsStore.purchase({ productId });
}

export async function restoreStorePurchases(): Promise<PurchaseResult[]> {
  if (!canUseNativeIap()) return [];
  const { purchases } = await NativePointsStore.restore();
  return purchases;
}
