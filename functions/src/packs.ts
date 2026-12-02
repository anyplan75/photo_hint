/** 웹 `src/point-packs.ts` 와 같은 지급 표. 스토어는 base만 팔고 보너스는 여기서 가산합니다. */
export type PackCredit = {
  productId: string;
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
};

export const PACKS: readonly PackCredit[] = [
  {
    productId: 'com.anyplan75.geuttae.points.10',
    basePoints: 10,
    bonusPoints: 0,
    totalPoints: 10,
  },
  {
    productId: 'com.anyplan75.geuttae.points.100',
    basePoints: 100,
    bonusPoints: 10,
    totalPoints: 110,
  },
  {
    productId: 'com.anyplan75.geuttae.points.1000',
    basePoints: 1000,
    bonusPoints: 100,
    totalPoints: 1100,
  },
] as const;

export function packForProduct(productId: string): PackCredit | undefined {
  return PACKS.find((pack) => pack.productId === productId);
}
