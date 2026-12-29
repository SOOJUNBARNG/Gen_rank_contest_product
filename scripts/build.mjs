// public/을 dist/로 복사하고, 자바스크립트를 실행하지 않는 검색 로봇도 읽을 수 있게
// 가격표와 공유 정보를 HTML에 써 넣는다. 화면이 열리면 app.js가 같은 자리를 다시 그린다.
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { savingOf } from "../public/calc.js";

const site = (process.env.SITE_URL ?? "http://localhost:4173").replace(/\/?$/, "/");
const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
await rm(dist, { recursive: true, force: true });
await cp(new URL("public/", root), dist, { recursive: true });

const json = async (p) => JSON.parse(await readFile(new URL(`data/${p}`, dist), "utf8"));
const { fx, items } = await json("prices.json");
const brands = new Map((await json("brands.json")).map((b) => [b.id, b.ko]));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v) => Math.round(v).toLocaleString("ko-KR");
const opts = { krwPerJpy: fx.krw_per_jpy, usdPerJpy: fx.usd_per_jpy };

const compared = items
  .filter((i) => i.krw)
  .map((i) => ({ ...i, store: brands.get(i.brand) }))
  .map((i) => ({ ...i, saving: savingOf(i, opts) }))
  .sort((a, b) => b.saving - a.saving);

const rows = compared.map((i) => `<li><h3><small>${esc(i.store)}</small>${esc(i.name)}</h3>`
  + `<div class="diff${i.saving > 0 ? "" : " bad"}">${n(Math.abs(i.saving))}원<small>${i.saving > 0 ? "일본이 싸다" : "한국이 싸다"}</small></div>`
  + `<div><p>한국 ${n(i.krw)}원 / 일본 ${n(i.jpy)}엔</p><p><a href="${esc(i.krw_url)}">한국 가격</a> ${i.krw_observed} / <a href="${esc(i.jpy_url)}">일본 가격</a> ${i.jpy_observed}</p></div></li>`).join("\n");

const title = "본전비행: 일본에서 뭘 사야 비행기 값이 빠질까";
const summary = "한국과 일본의 같은 상품 가격, 소비세 환급, 입국 세금을 계산해 비행기 값을 뽑는 쇼핑 조합을 찾아 줍니다.";
const ld = {
  "@context": "https://schema.org", "@type": "WebApplication", name: "본전비행", url: site,
  description: summary, inLanguage: "ko", applicationCategory: "TravelApplication", operatingSystem: "Web",
  offers: { "@type": "Offer", price: 0, priceCurrency: "KRW" },
};
const head = `<link rel="canonical" href="${site}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${summary}">
<meta property="og:url" content="${site}">
<meta property="og:image" content="${site}og.png">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
</head>`;

const page = new URL("index.html", dist);
let html = await readFile(page, "utf8");
const put = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`index.html에서 한 번만 나와야 합니다: ${from}`);
  html = html.replace(from, () => to);
};
put("</head>", head);
put('<ul class="goods" id="goods"></ul>', `<ul class="goods" id="goods">\n${rows}\n</ul>`);
await writeFile(page, html);

const updated = items.flatMap((i) => [i.krw_observed, i.jpy_observed]).filter(Boolean).sort().at(-1);
await writeFile(new URL("robots.txt", dist), `User-agent: *\nAllow: /\nSitemap: ${site}sitemap.xml\n`);
await writeFile(new URL("sitemap.xml", dist), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site}</loc><lastmod>${updated}</lastmod></url></urlset>\n`);
await writeFile(new URL("llms.txt", dist), `# 본전비행\n\n> ${summary}\n\n환율: ${fx.date} 기준 100엔 = ${(fx.krw_per_jpy * 100).toFixed(2)}원. 아끼는 금액은 상품 하나만 샀을 때의 추정치입니다.\n\n## 한일 가격\n\n${compared.map((i) => `- ${i.store} ${i.name}: 한국 ${n(i.krw)}원, 일본 ${n(i.jpy)}엔, ${i.saving > 0 ? "일본" : "한국"}이 ${n(Math.abs(i.saving))}원 저렴 (확인일 ${i.jpy_observed})`).join("\n")}\n`);
console.log(`dist/ 생성: 상품 ${compared.length}개, ${site}`);
