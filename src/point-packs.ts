/**
 * AI 포인트 App Store 소모성(IAP) 팩 정의.
 * 스토어 상품은 기본 개수만 팔고, 지급 시 앱·서버가 보너스를 가산합니다.
 * 단가 기준: 1포인트 = 100원 → 표기 가격 10=1,000원, 100=10,000원, 1000=100,000원 상당.
 * 실제 청구액은 App Store 가격 티어(가까운 원화)입니다.
 */
export type PointPack = {
  /** App Store Product ID (번들 com.anyplan75.geuttae 규칙) */
  productId: string;
  /** 스토어가 파는 기본 포인트 */
  basePoints: number;
  /** 서버/클라이언트가 가산하는 보너스(스토어 상품에 포함되지 않음) */
  bonusPoints: number;
  /** 실제 지급량 = base + bonus */
  totalPoints: number;
  /** 화면 짧은 이름 */
  title: string;
  /** 보너스 안내 (없으면 빈 문자열) */
  bonusLabel: string;
  /** 표기용 원화(티어가 다를 수 있음) */
  listPriceWon: number;
};

export const POINT_PACKS: readonly PointPack[] = [
  {
    productId: 'com.anyplan75.geuttae.points.10',
    basePoints: 10,
    bonusPoints: 0,
    totalPoints: 10,
    title: '10포인트',
    bonusLabel: '',
    listPriceWon: 1_000,
  },
  {
    productId: 'com.anyplan75.geuttae.points.100',
    basePoints: 100,
    bonusPoints: 10,
    totalPoints: 110,
    title: '100포인트',
    bonusLabel: '+10% 보너스 (총 110)',
    listPriceWon: 10_000,
  },
  {
    productId: 'com.anyplan75.geuttae.points.1000',
    basePoints: 1000,
    bonusPoints: 100,
    totalPoints: 1100,
    title: '1000포인트',
    bonusLabel: '+10% 보너스 (총 1100)',
    listPriceWon: 100_000,
  },
] as const;

export function packByProductId(productId: string): PointPack | undefined {
  return POINT_PACKS.find((pack) => pack.productId === productId);
}

export function formatWon(won: number): string {
  return `${won.toLocaleString('ko-KR')}원`;
}
