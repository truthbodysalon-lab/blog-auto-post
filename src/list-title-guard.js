// =====================================
// 記事一覧に同じタイトルが並ばないようにする
//   2026-12-29 masa指示「同じタイトルが上がっているからコレは避けて」
//
// 管理画面の一覧に出るのは長いSEOタイトルではなく naviName（20字前後の短い名前）。
// それまでの重複チェックは長いタイトルしか比べていなかったので、短い名前は素通りだった。
//  - 出す前に、直近の公開記事の一覧タイトル（公開ページの og:title）と投稿履歴の naviName に照らす
//  - 直近数日に同じ名前がある → 同じ題材の書き直しなので出さない
//  - 前に同じ名前がある     → この記事のSEOタイトルから別の名前にする
//  - 送り直しの前に、管理画面の一覧に「同じ名前・同じ公開日時」が無いか確かめる（URLに -2 が付く二重登録の防止）
// =====================================
import fs from 'node:fs';
import path from 'node:path';

const SITEMAP_URL = 'https://body-salon-truth.com/sitemap/xml/';
// このサイトは HeadlessChrome を名乗る読み取りを403にする
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CACHE_FILE = () => path.resolve(process.env.BLOG_LIST_TITLE_CACHE || 'posts/list-titles-cache.json');
const HISTORY_FILE = () => path.resolve(process.env.BLOG_HISTORY_FILE || 'posts/history.json');
const DAY = 86400000;
const SIMILAR = 0.8;
export const LOOKBACK = 200;        // 直近何本の公開記事と比べるか（約3週間分）
export const SAME_SUBJECT_DAYS = 3; // この日数以内に同じ名前があれば出さない

export function listKey(title) {
  return String(title || '').normalize('NFKC')
    .replace(/長岡市?(?:で|の)?/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .replace(/(?:について|とは)$/, '')
    .replace(/の/g, '')
    .toLowerCase();
}

function bigrams(s) {
  const m = new Map();
  for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1);
  return m;
}

export function sameListTitle(a, b) {
  const x = listKey(a), y = listKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length < 2 || y.length < 2) return false;
  const bx = bigrams(x), by = bigrams(y);
  let common = 0;
  for (const [g, n] of bx) common += Math.min(n, by.get(g) || 0);
  return (2 * common) / (x.length - 1 + y.length - 1) >= SIMILAR;
}

// この記事の一覧タイトルを決める。existing = [{ title, at(ms) }]
export function chooseListTitle(article, existing, now = Date.now()) {
  const navi = article.naviName || article.title;
  const hits = existing.filter(e => sameListTitle(navi, e.title));
  if (!hits.length) return { naviName: navi };
  if (hits.some(e => now - e.at < SAME_SUBJECT_DAYS * DAY)) {
    return { problem: `タイトル重複チェック: 一覧タイトル「${navi}」と同じものが直近${SAME_SUBJECT_DAYS}日にある` };
  }
  const title = String(article.title || '').trim();
  const alt = [title.split(/[｜|]/)[0].trim(), title]
    .find(c => c && !existing.some(e => sameListTitle(c, e.title)));
  return alt
    ? { naviName: alt, renamedFrom: navi }
    : { problem: `タイトル重複チェック: 一覧タイトル「${navi}」は過去にあり、別の名前も作れない` };
}

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

const unescapeHtml = s => s
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function parseSitemap(xml) {
  return [...xml.matchAll(/<loc>([^<]*\/detail\/[^<]*)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)]
    .map(m => ({ url: unescapeHtml(m[1]), at: Date.parse(m[2]) }))
    .filter(e => Number.isFinite(e.at))
    .sort((a, b) => b.at - a.at);
}

export function parseOgTitle(html) {
  const m = html.match(/property="og:title"\s+content="([^"]*)"/);
  return m ? unescapeHtml(m[1]).trim() : '';
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function historyTitles() {
  return readJson(HISTORY_FILE(), [])
    .filter(h => h?.naviName)
    .map(h => ({ title: h.naviName, at: Date.parse(h.savedAt) || 0 }));
}

// 直近の一覧タイトル（公開ページ＋投稿履歴）。公開ページが読めない日は履歴だけで照らす
export async function loadListTitles({ fetcher = get, onWarn = () => {} } = {}) {
  const cache = readJson(CACHE_FILE(), {});
  let listed = [];
  try {
    const entries = parseSitemap(await fetcher(SITEMAP_URL)).slice(0, LOOKBACK);
    const missing = entries.filter(e => !cache[e.url]);
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < missing.length) {
        const e = missing[next++];
        try {
          const title = parseOgTitle(await fetcher(e.url));
          if (title) cache[e.url] = title;
        } catch {}
      }
    }));
    listed = entries.filter(e => cache[e.url]).map(e => ({ title: cache[e.url], at: e.at }));
    const keep = Object.fromEntries(entries.filter(e => cache[e.url]).map(e => [e.url, cache[e.url]]));
    fs.mkdirSync(path.dirname(CACHE_FILE()), { recursive: true });
    fs.writeFileSync(CACHE_FILE(), JSON.stringify(keep, null, 1));
  } catch (e) {
    onWarn(`公開記事の一覧タイトルを読めない（投稿履歴だけで照合）: ${e.message}`);
  }
  return [...listed, ...historyTitles()];
}

// 管理画面の一覧に「同じ名前・同じ公開日時」の行があるか。true / false / null（一覧が読めない）
export async function alreadyRegistered(page, article) {
  if (!article.publishAt) return false;
  await page.goto(new URL('blogs/', process.env.ADMIN_URL).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const rows = await page.locator('tr').allInnerTexts();
  if (!rows.some(r => r.includes('公開設定'))) return null;
  const navi = String(article.naviName || article.title).trim();
  return rows.some(r => r.includes(article.publishAt) && r.split(/[\t\n]+/).some(c => c.trim() === navi));
}
