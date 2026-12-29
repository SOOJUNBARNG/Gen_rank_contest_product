import { settle, savingOf, cheapestBreakEven } from "./calc.js";

const $ = (id) => document.getElementById(id);
const won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const yen = (n) => `${Math.round(n).toLocaleString("ko-KR")}엔`;
const num = (s) => { const n = Number(String(s).replace(/[,\s]/g, "")); return Number.isFinite(n) && n >= 0 ? n : 0; };

// 사용자가 입력한 글자가 HTML로 해석되지 않도록 화면은 모두 이 함수로 만든다.
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null));
  return el;
}

const load = (path) => fetch(path).then((r) => { if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json(); });
const saved = (() => { try { return JSON.parse(localStorage.getItem("bonjeon")) ?? {}; } catch { return {}; } })();

const [prices, brandList, genrank] = await Promise.all(
  ["data/prices.json", "data/brands.json", "data/genrank.json"].map(load));
const brands = new Map(brandList.map((b) => [b.id, b]));
const state = {
  custom: saved.custom ?? [],
  cart: new Set(saved.cart ?? []),
  filter: "all",
  usdPerJpy: prices.fx.usd_per_jpy,
};

const listed = prices.items.filter((p) => p.krw).map((p) => ({ ...p, store: brands.get(p.brand).ko }));
const japanOnly = prices.items.filter((p) => !p.krw);
const all = () => [...state.custom, ...listed];
const options = () => ({
  krwPerJpy: num($("fx").value) / 100,
  usdPerJpy: state.usdPerJpy,
  cardFee: num($("cardFee").value) / 100,
  refundFee: Math.min(num($("refundFee").value) / 100, 1),
  airfare: num($("airfare").value),
});

/** 두 지수에 모두 있는 가장 좁은 카테고리에서 비교한다. 점수는 지수끼리 비교할 수 없어 순위만 쓴다. */
function ranks(brandId) {
  const r = genrank.brands[brandId];
  if (!r) return null;
  const pick = (cats) => [...cats].sort((a, b) => b.level - a.level || a.rank - b.rank)[0];
  const ko = r.ko?.categories ?? [];
  const ja = r.ja?.categories ?? [];
  const shared = pick(ko.filter((c) => ja.some((j) => j.key === c.key)));
  const cat = shared ?? pick(ja) ?? pick(ko);
  if (!cat) return null;
  return { cat, ko: ko.find((c) => c.key === cat.key), ja: ja.find((c) => c.key === cat.key), slugs: { ko: r.ko?.slug, ja: r.ja?.slug } };
}
const hotterInJapan = (id) => { const r = ranks(id); return !!r?.ja && (!r.ko || r.ja.rank < r.ko.rank); };

function rankLine(brandId) {
  const r = ranks(brandId);
  if (!r) return null;
  const side = (label, row, lang, path) => row
    ? h("a", { href: `https://www.genrank.com/${path}/e/${encodeURIComponent(r.slugs[lang])}` }, `${label} ${row.rank}위`)
    : `${label} 순위 없음`;
  return h("p", {}, `AI 추천 ${r.cat.name}: `, side("한국", r.ko, "ko", "ko-kr"), " / ", side("일본", r.ja, "ja", "ja-jp"));
}

function row(item, opts) {
  const s = savingOf(item, opts);
  const inCart = state.cart.has(item.id);
  const brand = brands.get(item.brand);
  const sources = item.krw_url && h("p", {},
    h("a", { href: item.krw_url }, "한국 가격"), ` ${item.krw_observed} / `,
    h("a", { href: item.jpy_url }, "일본 가격"), ` ${item.jpy_observed}`);
  const toggle = h("button", { type: "button", onclick: () => { inCart ? state.cart.delete(item.id) : state.cart.add(item.id); render(); } }, inCart ? "빼기" : "담기");
  toggle.setAttribute("aria-label", `${item.name} ${inCart ? "빼기" : "담기"}`);
  const remove = !brand && h("button", { type: "button", onclick: () => {
    state.custom = state.custom.filter((c) => c.id !== item.id); state.cart.delete(item.id); render();
  } }, "삭제");
  return h("li", { className: inCart ? "in" : "" },
    h("h3", {}, h("small", {}, brand?.ko ?? item.store), item.name),
    h("div", { className: `diff${s > 0 ? "" : " bad"}` }, won(Math.abs(s)), h("small", {}, s > 0 ? "일본이 싸다" : "한국이 싸다")),
    h("div", {}, h("p", {}, `한국 ${won(item.krw)} / 일본 ${yen(item.jpy)}`), brand && rankLine(item.brand), sources || null, item.note ? h("p", {}, item.note) : null),
    h("div", {}, toggle, remove || null));
}

/** 한국 가격을 아직 확인하지 못한 상품. 누르면 아래 입력 칸을 채워 준다. */
function pendingRow(item) {
  const brand = brands.get(item.brand);
  const fill = h("button", { type: "button", onclick: () => {
    const f = $("add").elements;
    f.name.value = item.name; f.store.value = brand.ko; f.jpy.value = item.jpy; f.category.value = item.category;
    f.krw.focus();
  } }, "한국 가격 넣기");
  fill.setAttribute("aria-label", `${item.name} 한국 가격 넣기`);
  return h("li", {},
    h("h3", {}, h("small", {}, brand.ko), item.name), h("div", { className: "diff" }, yen(item.jpy)),
    h("div", {}, rankLine(item.brand), h("p", {}, h("a", { href: item.jpy_url }, "일본 가격"), ` ${item.jpy_observed}`), item.note ? h("p", {}, item.note) : null),
    h("div", {}, fill));
}

function renderFilters() {
  const synced = Object.keys(genrank.brands).length > 0;
  const defs = [["all", "전체"], ["cheaper", "일본이 싼 것"], ...(synced ? [["hot", "일본 AI가 더 추천하는 브랜드"]] : []), ["cart", "담은 것"]];
  $("filters").replaceChildren(...defs.map(([key, label]) => {
    const b = h("button", { type: "button", onclick: () => { state.filter = key; render(); } }, label);
    b.setAttribute("aria-pressed", state.filter === key);
    return b;
  }));
}

function render() {
  const opts = options();
  const items = all();
  const cart = items.filter((i) => state.cart.has(i.id));
  const r = settle(cart, opts);
  const tests = { all: () => true, cheaper: (i) => savingOf(i, opts) > 0, hot: (i) => hotterInJapan(i.brand), cart: (i) => state.cart.has(i.id) };
  const shown = items.filter(tests[state.filter]).sort((a, b) => savingOf(b, opts) - savingOf(a, opts));

  renderFilters();
  $("goods").replaceChildren(...(shown.length ? shown.map((i) => row(i, opts)) : [h("li", { className: "empty" }, "조건에 맞는 상품이 없습니다.")]));

  $("pending").replaceChildren(...japanOnly.map(pendingRow));

  const done = cart.length > 0 && r.left <= 0;
  const progress = opts.airfare > 0 ? Math.max(0, Math.min(1, r.saved / opts.airfare)) : Number(done);
  $("status").textContent = !cart.length ? `비행기 값 ${won(opts.airfare)}, 아직 담은 물건이 없습니다`
    : done ? `본전 이륙. 비행기 값을 빼고도 ${won(-r.left)} 이득`
    : r.saved < 0 ? `지금 조합은 한국에서 사는 편이 ${won(-r.saved)} 쌉니다`
    : `${won(r.saved)} 아낌, 본전까지 ${won(r.left)}`;
  $("fill").style.width = `${progress * 100}%`;
  $("plane").style.left = `${progress * 94 + 3}%`;
  document.querySelector(".runway").classList.toggle("off", done);

  const lines = [
    ["한국에서 살 때", won(r.korea)],
    [`일본 결제 (${yen(r.jpy)})`, `- ${won(r.paid)}`],
    ["일본 소비세 환급", `+ ${won(r.refund)}`],
    ["한국 입국 세금 추정", `- ${won(r.duty)}`],
    ["비행기 값", `- ${won(opts.airfare)}`],
  ];
  $("receipt").replaceChildren(
    ...lines.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]),
    h("dt", { className: "total" }, r.left <= 0 ? "남는 돈" : "모자란 돈"),
    h("dd", { className: "total" }, won(Math.abs(r.left))));

  try { localStorage.setItem("bonjeon", JSON.stringify({ custom: state.custom, cart: [...state.cart], airfare: $("airfare").value, cardFee: $("cardFee").value, refundFee: $("refundFee").value })); } catch { /* 저장이 막힌 브라우저에서도 계산은 된다 */ }
}

$("solve").onclick = () => {
  const found = cheapestBreakEven(all(), options());
  if (!found) {
    $("solve-note").textContent = "지금 환율에서는 일본이 더 싼 상품이 없습니다.";
    return;
  }
  state.cart = new Set(found.items.map((i) => i.id));
  $("solve-note").textContent = found.reached
    ? `${found.exact ? "가장 적게 쓰고 비행기 값을 넘기는 조합입니다" : "비행기 값을 넘기는 조합입니다"}. ${found.items.length}개, ${yen(found.result.jpy)}.`
    : `목록의 상품으로는 비행기 값에 못 미칩니다. ${found.exact ? "가장" : ""} 많이 아끼는 조합을 담았습니다.`;
  render();
};

$("add").onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const item = { id: `my-${crypto.randomUUID()}`, name: f.get("name").trim(), store: f.get("store").trim(), jpy: num(f.get("jpy")), krw: num(f.get("krw")), category: f.get("category") };
  if (!item.jpy || !item.krw) { e.target.elements[item.jpy ? "krw" : "jpy"].focus(); return; }
  state.custom.unshift(item);
  state.cart.add(item.id);
  e.target.reset();
  render();
};

$("trip").onsubmit = (e) => e.preventDefault();
$("trip").oninput = render;
$("airfare").onblur = () => { $("airfare").value = num($("airfare").value).toLocaleString("ko-KR"); };

for (const key of ["airfare", "cardFee", "refundFee"]) if (saved[key]) $(key).value = saved[key];
$("fx").value = (prices.fx.krw_per_jpy * 100).toFixed(2);
$("fx-note").textContent = `환율 ${prices.fx.date} 기준. 직접 고칠 수 있습니다.`;
$("synced").textContent = genrank.synced_at
  ? `GenRank 순위는 ${genrank.synced_at.slice(0, 10)}에 받았습니다. 한국 지수는 매주, 일본 지수는 매월 바뀝니다.`
  : "GenRank 순위를 아직 받지 않아 표시하지 않았습니다.";
render();

fetch("https://api.frankfurter.dev/v1/latest?base=JPY&symbols=KRW,USD")
  .then((r) => (r.ok ? r.json() : Promise.reject()))
  .then(({ date, rates }) => {
    state.usdPerJpy = rates.USD;
    // 그사이 사용자가 환율을 직접 고쳤으면 덮어쓰지 않는다.
    if ($("fx").value !== (prices.fx.krw_per_jpy * 100).toFixed(2)) return;
    $("fx").value = (rates.KRW * 100).toFixed(2);
    $("fx-note").textContent = `환율 ${date} 기준. 직접 고칠 수 있습니다.`;
    render();
  })
  .catch(() => {});
