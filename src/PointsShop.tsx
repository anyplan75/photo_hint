import { useEffect, useState } from 'react';
import { creditAiPointsPurchase } from './credit-purchase';
import { formatWon, POINT_PACKS, type PointPack } from './point-packs';
import {
  canUseNativeIap,
  loadStoreProducts,
  purchaseStoreProduct,
  restoreStorePurchases,
  type StoreProductInfo,
} from './plugins/points-store';

type ShopStatus = { kind: 'idle' } | { kind: 'busy'; detail: string } | { kind: 'ok'; detail: string } | { kind: 'error'; detail: string };

/**
 * AI 포인트 팩 목록.
 * 네이티브(iOS 셸)에서는 StoreKit 구매 → 서버 검증 후 잔액 반영.
 * 웹에서는 잔액·안내만 보이고 결제는 앱으로 안내합니다.
 */
export function PointsShop({ loggedIn }: { loggedIn: boolean }) {
  const native = canUseNativeIap();
  const [storeById, setStoreById] = useState<Record<string, StoreProductInfo>>({});
  const [status, setStatus] = useState<ShopStatus>({ kind: 'idle' });

  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    void (async () => {
      try {
        const products = await loadStoreProducts(POINT_PACKS.map((pack) => pack.productId));
        if (cancelled) return;
        const next: Record<string, StoreProductInfo> = {};
        for (const product of products) next[product.productId] = product;
        setStoreById(next);
      } catch (caught) {
        if (!cancelled) {
          setStatus({
            kind: 'error',
            detail: caught instanceof Error ? caught.message : '스토어 상품을 불러오지 못했습니다.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [native]);

  async function buy(pack: PointPack) {
    if (!loggedIn) {
      setStatus({ kind: 'error', detail: '로그인 후 구매할 수 있습니다.' });
      return;
    }
    if (!native) {
      setStatus({
        kind: 'error',
        detail: '포인트 결제는 아이폰·아이패드 앱(App Store)에서만 됩니다. 웹에서는 잔액만 볼 수 있습니다.',
      });
      return;
    }
    setStatus({ kind: 'busy', detail: '구매 중…' });
    try {
      const purchase = await purchaseStoreProduct(pack.productId);
      setStatus({ kind: 'busy', detail: '구매 확인·포인트 지급 중…' });
      const credited = await creditAiPointsPurchase(purchase);
      if (!credited.ok) {
        setStatus({ kind: 'error', detail: credited.detail });
        return;
      }
      setStatus({
        kind: 'ok',
        detail: credited.alreadyProcessed
          ? `이미 반영된 구매입니다. 잔액 ${credited.balance}포인트.`
          : `${credited.creditedPoints}포인트가 추가되었습니다. 잔액 ${credited.balance}포인트.`,
      });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : '구매에 실패했습니다.';
      if (message.includes('취소')) {
        setStatus({ kind: 'idle' });
        return;
      }
      setStatus({ kind: 'error', detail: message });
    }
  }

  async function restore() {
    if (!native || !loggedIn) return;
    setStatus({ kind: 'busy', detail: '구매 복원 중…' });
    try {
      const purchases = await restoreStorePurchases();
      if (purchases.length === 0) {
        setStatus({ kind: 'ok', detail: '복원할 미완료 구매가 없습니다. (소모성 포인트는 보통 복원 대상이 아닙니다.)' });
        return;
      }
      let lastBalance = 0;
      let creditedAny = false;
      for (const purchase of purchases) {
        const credited = await creditAiPointsPurchase(purchase);
        if (credited.ok) {
          lastBalance = credited.balance;
          if (!credited.alreadyProcessed) creditedAny = true;
        }
      }
      setStatus({
        kind: 'ok',
        detail: creditedAny
          ? `미반영 구매를 잔액에 넣었습니다. 잔액 ${lastBalance}포인트.`
          : `확인한 구매는 이미 반영되어 있습니다. 잔액 ${lastBalance || '—'}포인트.`,
      });
    } catch (caught) {
      setStatus({
        kind: 'error',
        detail: caught instanceof Error ? caught.message : '복원에 실패했습니다.',
      });
    }
  }

  return (
    <div className="points-shop" data-points-shop={native ? 'native' : 'web'}>
      <ul className="points-pack-list packs-row">
        {POINT_PACKS.map((pack) => {
          const store = storeById[pack.productId];
          const priceText = store?.priceLabel ?? `약 ${formatWon(pack.listPriceWon)}`;
          const featured = Boolean(pack.bonusLabel && pack.basePoints === 100);
          return (
            <li
              key={pack.productId}
              className={featured ? 'points-pack featured' : 'points-pack'}
              data-product={pack.productId}
            >
              <div>
                <strong>{pack.totalPoints} P</strong>
                {pack.bonusLabel ? <span className="points-bonus">{pack.bonusLabel}</span> : null}
                <span className="points-price">{priceText}</span>
              </div>
              <button
                type="button"
                className={featured ? 'field-btn good' : 'field-btn'}
                data-buy={pack.productId}
                disabled={!loggedIn || status.kind === 'busy' || !native}
                onClick={() => void buy(pack)}
              >
                {!native ? '앱에서' : '구매'}
              </button>
            </li>
          );
        })}
      </ul>
      {!native && (
        <p className="ko-store-badge" data-web-store-note>
          웹에서는 결제 없음 · 아이폰·아이패드 앱에서만 충전
        </p>
      )}
      {native && loggedIn && (
        <button type="button" className="ghost slim" data-restore-purchases disabled={status.kind === 'busy'} onClick={() => void restore()}>
          구매 복원
        </button>
      )}
      {status.kind === 'busy' && <p className="note">{status.detail}</p>}
      {status.kind === 'ok' && <p className="note" data-shop-ok>{status.detail}</p>}
      {status.kind === 'error' && <p className="note error" data-shop-error>{status.detail}</p>}
      <p className="note">부가세 포함 가격은 스토어 표시를 따릅니다.</p>
    </div>
  );
}
