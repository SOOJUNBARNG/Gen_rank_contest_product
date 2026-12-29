// 화면과 테스트가 함께 쓰는 순수 계산 모듈. DOM과 네트워크를 쓰지 않는다.

export const RULES = {
  jpTaxRate: 0.1,
  jpMinExTax: 5000, // 같은 매장, 같은 날, 세금 제외 금액 기준
  krAllowanceUsd: 800,
  krRates: { clothing: 0.18, shoes: 0.18, bag: 0.15, watch: 0.15, jewelry: 0.15, other: 0.15 },
  // 고가품은 품목별 기준을 넘는 금액에만 높은 세율이 붙는다.
  krLuxuryOver: { bag: 1_923_000, watch: 1_923_000, jewelry: 4_808_000 },
  krLuxuryRate: 0.45,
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
  const over = RULES.krLuxuryOver[category] ?? Infinity;
  const base = RULES.krRates[category] ?? RULES.krRates.other;
  return Math.min(value, over) * base + Math.max(0, value - over) * RULES.krLuxuryRate;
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
 * 매장별 최소 금액과 면세 한도 때문에 상품별 이득을 단순히 더할 수 없어 조합을 따라가며 찾되,
 * "환급을 전부 받고 세금이 더 늘지 않는다"는 낙관적 한계로도 가망 없는 가지는 버린다.
 * 탐색 상한에 걸리면 exact가 false이고, 그때는 그때까지 찾은 최선이다.
 */
export function cheapestBreakEven(items, opts, maxVisits = 200_000) {
  const refundShare = (1 - 1 / (1 + RULES.jpTaxRate)) * (1 - (opts.refundFee ?? 0));
  const cost = opts.krwPerJpy * (1 + (opts.cardFee ?? 0) - refundShare);
  const pool = items
    .map((it) => ({ it, gain: it.krw - it.jpy * cost }))
    .filter((x) => x.gain > 0)
    .sort((a, b) => b.gain / b.it.jpy - a.gain / a.it.jpy);
  const airfare = opts.airfare ?? 0;

  let visits = 0;
  const search = (prune, better) => {
    let best = null;
    const pick = [];
    const visit = (i, gain) => {
      if (++visits > maxVisits) return;
      if (pick.length) {
        const result = settle(pick, opts);
        if (better(result, best)) best = { items: [...pick], result };
        // 물건을 더 담아도 세금은 줄지 않으므로 지금 세금을 한계에서 뺀다.
        gain -= result.duty;
      }
      if (i === pool.length || prune(i, gain, pick, best)) return;
      const raw = pick.length ? gain + settle(pick, opts).duty : gain;
      pick.push(pool[i].it);
      visit(i + 1, raw + pool[i].gain);
      pick.pop();
      visit(i + 1, raw);
    };
    visit(0, 0);
    return best;
  };

  const spent = (pick) => pick.reduce((s, it) => s + it.jpy, 0);
  const cheapest = search((i, gain, pick, best) => {
    // 남은 상품을 이득률 순으로(마지막은 쪼개서) 담는 것이 가장 싸게 채우는 방법이다.
    let need = airfare - gain;
    let jpy = spent(pick);
    for (let k = i; need > 0; k++) {
      if (k === pool.length) return true;
      const part = Math.min(1, need / pool[k].gain);
      jpy += part * pool[k].it.jpy;
      need -= part * pool[k].gain;
    }
    return best != null && jpy >= best.result.jpy;
  }, (r, best) => r.left <= 0 && (!best || r.jpy < best.result.jpy));
  if (cheapest) return { reached: true, exact: visits <= maxVisits, ...cheapest };

  const capped = visits > maxVisits;
  visits = 0;
  const most = search((i, gain, _pick, best) => {
    let bound = gain;
    for (let k = i; k < pool.length; k++) bound += pool[k].gain;
    return best != null && bound <= best.result.saved;
  }, (r, best) => r.saved > 0 && (!best || r.saved > best.result.saved));
  return most ? { reached: false, exact: !capped && visits <= maxVisits, ...most } : null;
}
