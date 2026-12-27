// 記事の題に合うイラストを1枚選んで、本文の先頭とアイキャッチに入れる（2026-12-27 masa指示「画像が付かない不具合を直して」）。
// 使うのは src/article-images.json に登録した自前のイラスト（CMSの画像置き場に登録済み）だけ。
// CMSの画像一覧から無作為に選ばないこと: チラシ・お客様の写真・姿勢写真が混ざっていて、関係ない記事に出てしまう。
import fs from 'fs';
import path from 'path';

const POOL = JSON.parse(fs.readFileSync(new URL('./article-images.json', import.meta.url), 'utf8'));
const USED_FILE = path.resolve('posts/image-used.json'); // posts/ は .gitignore 済み
const BASE = 'https://body-salon-truth.com/common/upload_data/body-salon-truthcom/image/';
const KEEP = 12; // 直近この本数で使った絵は後回し

function loadUsed() {
  try { return JSON.parse(fs.readFileSync(USED_FILE, 'utf8')); } catch { return []; }
}

export function pickArticleImage(title, keywords = '', used = loadUsed()) {
  const kw = Array.isArray(keywords) ? keywords.join(' ') : String(keywords || '');
  const scored = POOL.map((p, i) => {
    // 長い語が当たるほど題に近い。題は本命、キーワードは補助
    const score = p.tags.reduce((s, t) => s + (title.includes(t) ? 2 + t.length : 0) + (kw.includes(t) ? 1 : 0), 0);
    const last = used.lastIndexOf(p.file);
    return { p, i, score, recent: last < 0 ? 0 : last + 1 };
  });
  const recentSet = new Set(used.slice(-KEEP));
  const hit = scored.filter(x => x.score > 0);
  const fresh = hit.filter(x => !recentSet.has(x.p.file));
  // 合う絵が全部直近に使われていたら、その中で一番前に使ったもの。題に当たる語が無ければ全体から
  const by = fresh.length ? (a, b) => b.score - a.score || a.recent - b.recent || a.i - b.i
    : (a, b) => a.recent - b.recent || b.score - a.score || a.i - b.i;
  const { p } = (fresh.length ? fresh : hit.length ? hit : scored).sort(by)[0];
  return { filename: p.file, url: BASE + p.file, w: p.w, h: p.h };
}

export function markImageUsed(filename) {
  const used = [...loadUsed(), filename].slice(-200);
  fs.mkdirSync(path.dirname(USED_FILE), { recursive: true });
  fs.writeFileSync(USED_FILE, JSON.stringify(used));
}

export function withLeadImage(bodyHtml, image, title) {
  if (/<img\b/i.test(bodyHtml)) return bodyHtml;
  const alt = `${title.replace(/[｜|].*$/, '')}のイメージ`.replace(/[<>"&]/g, '');
  return `<p><img src="${image.url}" alt="${alt}" width="${image.w}" height="${image.h}" style="max-width:100%;height:auto;"></p>\n${bodyHtml}`;
}
