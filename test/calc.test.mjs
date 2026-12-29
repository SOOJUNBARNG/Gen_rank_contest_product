import test from "node:test";
import assert from "node:assert/strict";
import { taxRefundJpy, krDuty, settle, cheapestBreakEven } from "../public/calc.js";

const fx = { krwPerJpy: 10, usdPerJpy: 0.01 };
const item = (o) => ({ store: "a", category: "clothing", jpy: 11000, krw: 150000, ...o });

test("세금 제외 5,000엔부터 환급한다", () => {
  assert.equal(Math.round(taxRefundJpy([item({ jpy: 5500 })])), 500);
  assert.equal(taxRefundJpy([item({ jpy: 5489 })]), 0);
});

test("같은 매장은 합산하고 다른 매장은 합산하지 않는다", () => {
  const half = item({ jpy: 3300 });
  assert.equal(Math.round(taxRefundJpy([half, half])), 600);
  assert.equal(taxRefundJpy([half, { ...half, store: "b" }]), 0);
});

test("800달러까지는 세금이 없고 초과분에만 붙는다", () => {
  assert.equal(krDuty([item({ jpy: 80000 })], fx), 0);
  // 1,000달러 → 200달러(20만원) 초과, 가방 15% = 3만원, 자진신고 30% 감면 = 2.1만원
  const bag = [item({ jpy: 100000, category: "bag" })];
  assert.equal(Math.round(krDuty(bag, { ...fx, declare: false })), 30000);
  assert.equal(Math.round(krDuty(bag, fx)), 21000);
});

test("고가 가방은 초과 구간에 45%, 감면은 20만원까지", () => {
  const bag = [item({ jpy: 380000, category: "bag" })]; // 과세분 300만원
  const raw = 288450 + (3000000 - 1923000) * 0.45;
  assert.equal(Math.round(krDuty(bag, { ...fx, declare: false })), Math.round(raw));
  assert.equal(Math.round(krDuty(bag, fx)), Math.round(raw - 200000));
});

test("손익 합계", () => {
  const r = settle([item()], { ...fx, airfare: 100000 });
  assert.equal(Math.round(r.saved), 50000);
  assert.equal(Math.round(r.left), 50000);
});

test("비행기 값을 넘기는 가장 적은 지출을 고른다", () => {
  const items = [
    item({ id: 1, jpy: 11000, krw: 150000 }),
    item({ id: 2, store: "b", jpy: 33000, krw: 400000 }),
    item({ id: 3, store: "c", jpy: 22000, krw: 100000 }),
  ];
  const r = cheapestBreakEven(items, { ...fx, airfare: 90000 });
  assert.equal(r.reached, true);
  assert.deepEqual(r.items.map((i) => i.id), [2]);
  assert.equal(cheapestBreakEven(items, { ...fx, airfare: 9e6 }).reached, false);
  assert.equal(cheapestBreakEven([items[2]], { ...fx, airfare: 1 }), null);
});

test("가지치기한 탐색이 모든 조합을 계산한 답과 같다", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cats = ["clothing", "shoes", "bag", "other"];
  for (let round = 0; round < 200; round++) {
    const items = Array.from({ length: 9 }, (_, id) => {
      const jpy = Math.round(1000 * 10 ** (rnd() * 2.3));
      return { id, store: "s" + Math.floor(rnd() * 4), category: cats[Math.floor(rnd() * 4)], jpy, krw: Math.round(jpy * (8.5 + rnd() * 5)) };
    });
    const opts = { ...fx, airfare: Math.round(rnd() * 500000), refundFee: rnd() * 0.2, cardFee: rnd() * 0.02 };
    let min = Infinity, max = 0;
    for (let mask = 1; mask < 512; mask++) {
      const r = settle(items.filter((_, i) => mask & (1 << i)), opts);
      if (r.left <= 0) min = Math.min(min, r.jpy);
      max = Math.max(max, r.saved);
    }
    const got = cheapestBreakEven(items, opts);
    if (min < Infinity) assert.equal(got.result.jpy, min);
    else if (max > 0) assert.ok(!got.reached && Math.abs(got.result.saved - max) < 0.01);
    else assert.equal(got, null);
  }
});

test("주얼리와 시계는 45% 구간이 시작되는 금액이 다르다", () => {
  const duty = (category) => krDuty([item({ jpy: 580000, category })], { ...fx, declare: false }); // 과세분 500만원
  assert.equal(Math.round(duty("jewelry")), Math.round(721200 + (5000000 - 4808000) * 0.45));
  assert.equal(Math.round(duty("watch")), Math.round(288450 + (5000000 - 1923000) * 0.45));
});
