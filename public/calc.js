// 화면과 테스트가 함께 쓰는 순수 계산 모듈. DOM과 네트워크를 쓰지 않는다.

export const RULES = {
  jpTaxRate: 0.1,
  jpMinExTax: 5000, // 같은 매장, 같은 날, 세금 제외 금액 기준
  krAllowanceUsd: 800,
  krRates: { clothing: 0.18, shoes: 0.18, bag: 0.15, other: 0.15 },
  krLuxuryBag: { over: 1_923_000, rate: 0.45 },
  declareDiscount: 0.3,
  declareDiscountCap: 200_000,
};

export const exTax = (jpy) => jpy / (1 + RULES.jpTaxRate);

/** 매장별로 묶어 일본 소비세 환급액(엔)을 구한다. */
export function taxRefundJpy(items, feeRate = 0) {
  const stores = new Map();
  for (const it of items) stores.set(it.store, (stores.get(it.store) ?? 0) + it.jpy);
  let refund = 0;
  for (const total of stores.values()) {
    // 부동소수 오차로 정확히 5,000엔인 경우가 탈락하지 않도록 반올림한다.
    if (Math.round(exTax(total)) >= RULES.jpMinExTax) refund += total - exTax(total);
  }
  return refund * (1 - feeRate);
}

function dutyFor(category, value) {
  const { over, rate } = RULES.krLuxuryBag;
  const base = RULES.krRates[category] ?? RULES.krRates.other;
  if (category === "bag" && value > over) return over * base + (value - over) * rate;
  return value * base;
}

/**
 * 한국 입국 시 예상 세금(원). 면세 한도를 품목 가격 비율대로 나눠 빼는 추정치다.
 * 실제 공제 순서와 세율 분류는 세관이 정한다.
 */
export function krDuty(items, { krwPerJpy, usdPerJpy, declare = true }) {
  const totalJpy = items.reduce((s, it) => s + it.jpy, 0);
  const totalUsd = totalJpy * usdPerJpy;
  if (totalUsd <= RULES.krAllowanceUsd) return 0;
  const taxableShare = 1 - RULES.krAllowanceUsd / totalUsd;
  const duty = items.reduce(
    (s, it) => s + dutyFor(it.category, it.jpy * krwPerJpy * taxableShare), 0);
  if (!declare) return duty;
  return duty - Math.min(duty * RULES.declareDiscount, RULES.declareDiscountCap);
}

/** 장바구니 전체의 손익. */
export function settle(items, opts) {
  const { krwPerJpy, cardFee = 0, refundFee = 0, airfare = 0 } = opts;
  const jpy = items.reduce((s, it) => s + it.jpy, 0);
  const korea = items.reduce((s, it) => s + it.krw, 0);
  const paid = jpy * krwPerJpy * (1 + cardFee);
  const refund = taxRefundJpy(items, refundFee) * krwPerJpy;
  const duty = krDuty(items, opts);
  const saved = korea - paid + refund - duty;
  return { jpy, korea, paid, refund, duty, saved, left: airfare - saved };
}

/** 이 상품 하나만 샀을 때 아끼는 금액(음수면 한국이 싸다). */
export const savingOf = (item, opts) => settle([item], opts).saved;

/**
 * 비행기 값을 넘기는 조합 중 일본에서 쓰는 돈이 가장 적은 것을 찾는다.
 * 매장별 최소 금액과 면세 한도 때문에 상품별 이득을 단순히 더할 수 없어 조합을 모두 본다.
 */
export function cheapestBreakEven(items, opts, maxItems = 14) {
  const pool = items
    .map((it) => ({ it, s: savingOf(it, opts) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, maxItems)
    .map((x) => x.it);
  let best = null;
  let fallback = null;
  for (let mask = 1; mask < 1 << pool.length; mask++) {
    const pick = pool.filter((_, i) => mask & (1 << i));
    const r = settle(pick, opts);
    if (r.left <= 0 && (!best || r.jpy < best.result.jpy)) best = { items: pick, result: r };
    if (!fallback || r.saved > fallback.result.saved) fallback = { items: pick, result: r };
  }
  if (best) return { reached: true, ...best };
  return fallback ? { reached: false, ...fallback } : null;
}
