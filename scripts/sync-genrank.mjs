// GenRank 한국·일본 지수를 읽어 public/data/genrank.json 으로 저장한다.
// API는 CORS를 지원하지 않고 키를 공개하면 안 되므로 화면이 아니라 여기서만 호출한다.
import { readFile, writeFile } from "node:fs/promises";

const BASE = "https://www.genrank.com/api/v2";
const KEY = process.env.GENRANK_API_KEY;
const GAP_MS = 6500; // 기본 키 한도(분당 10건)를 넘지 않는 간격
if (!KEY) {
  console.error("GENRANK_API_KEY가 없습니다. .env.example을 .env로 복사해 키를 넣어 주세요.");
  process.exit(1);
}

const file = (p) => new URL(`../public/data/${p}`, import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;

async function get(path, params) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await sleep(Math.max(0, last + GAP_MS - Date.now()));
    last = Date.now();
    const res = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${KEY}` },
    });
    if (res.ok) return res.json();
    const body = await res.json().catch(() => ({}));
    const retryable = body.code === "RATE_LIMITED" || res.status === 503;
    if (!retryable) throw new Error(`${res.status} ${body.code ?? ""} ${body.error ?? ""}`);
    await sleep((Number(res.headers.get("retry-after")) || 60) * 1000);
  }
  throw new Error(`${path}: 재시도 횟수를 넘었습니다`);
}

const norm = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

async function findEntity(brand, language) {
  const names = [brand[language], brand.en];
  const wanted = new Set([brand.ko, brand.ja, brand.en].map(norm));
  for (const q of names) {
    const { entities } = await get("/entities/search", { q, language, limit: 10 });
    // 비슷한 이름을 잘못 연결하지 않도록 이름이나 별칭이 정확히 같은 것만 쓴다.
    const hit = entities.find((e) => [e.name, ...(e.aliases ?? [])].some((n) => wanted.has(norm(n))));
    if (hit) return hit;
  }
  return null;
}

const brands = JSON.parse(await readFile(file("brands.json"), "utf8"));
const out = { source: "GenRank.com", synced_at: new Date().toISOString(), brands: {} };

for (const brand of brands) {
  out.brands[brand.id] = {};
  for (const language of ["ko", "ja"]) {
    const hit = await findEntity(brand, language);
    if (!hit) {
      out.brands[brand.id][language] = null;
      console.log(`${brand.ko} [${language}] 지수에 없음`);
      continue;
    }
    const o = await get(`/entities/${hit.id}/overview`, { language });
    out.brands[brand.id][language] = {
      slug: o.entity.slug,
      name: o.entity.name,
      methodology_version: o.meta?.methodology_version ?? null,
      week_start: o.trend?.[0]?.points?.at(-1)?.week_start ?? null,
      categories: o.categories.map((c) => ({
        key: c.key, name: c.name_ko, level: c.level, rank: c.rank, total: c.total, mentions: c.mentions_4w,
      })),
    };
    console.log(`${brand.ko} [${language}] ${o.entity.name}, 순위 있는 카테고리 ${o.categories.length}개`);
  }
}

await writeFile(file("genrank.json"), JSON.stringify(out, null, 2) + "\n");
console.log("public/data/genrank.json 저장 완료");
