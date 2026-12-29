// 가격 데이터 점검: 출처 없는 가격과 오래된 가격을 걸러낸다.
import { readFile } from "node:fs/promises";
const read = async (p) => JSON.parse(await readFile(new URL(`../public/data/${p}`, import.meta.url), "utf8"));
const { items } = await read("prices.json");
const brands = new Set((await read("brands.json")).map((b) => b.id));
const errors = [];
const ids = new Set();
for (const i of items) {
  if (ids.has(i.id)) errors.push(`${i.id}: id 중복`);
  ids.add(i.id);
  if (!brands.has(i.brand)) errors.push(`${i.id}: 모르는 브랜드 ${i.brand}`);
  if (!["clothing", "shoes", "bag", "watch", "jewelry", "other"].includes(i.category)) errors.push(`${i.id}: 모르는 종류 ${i.category}`);
  if (i.jpy == null) errors.push(`${i.id}: 일본 가격 없음`);
  for (const side of ["krw", "jpy"]) {
    if (i[side] == null) continue;
    if (!(i[side] > 0) || !/^https:\/\//.test(i[`${side}_url`] ?? "") || !/^\d{4}-\d\d-\d\d$/.test(i[`${side}_observed`] ?? "")) {
      errors.push(`${i.id}: ${side} 가격, 출처, 확인일 중 빠진 것이 있음`);
      continue;
    }
    const days = (Date.now() - Date.parse(i[`${side}_observed`])) / 864e5;
    if (days > 90) console.warn(`${i.id}: ${side} 가격이 ${Math.floor(days)}일 지났습니다`);
  }
}
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
console.log(`상품 ${items.length}개 이상 없음`);
