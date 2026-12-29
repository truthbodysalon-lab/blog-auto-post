// list-title-guard.js と反応型の題材選びのテスト（通信・投稿なし。読み書きは一時フォルダだけ）
// 実行: node test/list-title-guard.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'list-title-'));
process.env.BLOG_LIST_TITLE_CACHE = path.join(TMP, 'cache.json');
process.env.BLOG_HISTORY_FILE = path.join(TMP, 'history.json');
process.env.BLOG_REJECT_FILE = path.join(TMP, 'rejected.json');
process.env.ADMIN_URL = 'https://example.test/admin/';

const G = await import('../src/list-title-guard.js');
const DAY = 86400000;
const NOW = Date.parse('2026-12-29T15:00:00+09:00');
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log(`  PASS ${name}`); } catch (e) { fail++; console.log(`  FAIL ${name}: ${e.message}`); } };
const old = (title, days) => ({ title, at: NOW - days * DAY });

await t('同じ・ほぼ同じは同じとみなす', () => {
  for (const [a, b] of [['頭痛と納豆の関係', '頭痛と納豆の関係について'], ['長岡市O脚改善の整体', '長岡市O脚改善の整体'], ['長岡市 O脚改善整体', '長岡市O脚改善の整体'], ['頭痛とお茶の関係', 'お茶と頭痛の関係'.replace('お茶と頭痛', '頭痛とお茶')]])
    assert.ok(G.sameListTitle(a, b), `${a} / ${b}`);
});
await t('題材が違えば別とみなす', () => {
  for (const [a, b] of [['頭痛と納豆の関係', '頭痛と生姜の関係'], ['肩こりとマッサージの違い', '肩こりと整体の違い'], ['長岡市の冷え性と骨盤の関係', '長岡市の便秘と骨盤の関係'], ['骨盤の左右差と症状について', '座り方と骨盤の歪みについて']])
    assert.ok(!G.sameListTitle(a, b), `${a} / ${b}`);
});
await t('直近3日に同じ名前があれば出さない', () => {
  const r = G.chooseListTitle({ naviName: '頭痛と納豆の関係について', title: '納豆の話' }, [old('頭痛と納豆の関係', 0.01)], NOW);
  assert.match(r.problem, /タイトル重複/);
});
await t('前に同じ名前があるだけならSEOタイトルから別の名前にする', () => {
  const r = G.chooseListTitle({ naviName: '肩こりとマッサージの違い', title: '肩こりは揉むと戻る？通い方を整理｜長岡市' }, [old('肩こりとマッサージの違い', 17)], NOW);
  assert.equal(r.naviName, '肩こりは揉むと戻る？通い方を整理');
  assert.equal(r.renamedFrom, '肩こりとマッサージの違い');
});
await t('重ならなければそのまま', () => {
  assert.equal(G.chooseListTitle({ naviName: '頭痛と梅干しの関係', title: 'x' }, [old('頭痛と納豆の関係', 0)], NOW).naviName, '頭痛と梅干しの関係');
});
await t('公開ページと履歴の両方を読み、読めないページは飛ばす', async () => {
  fs.writeFileSync(process.env.BLOG_HISTORY_FILE, JSON.stringify([{ title: 'a', naviName: '履歴の名前', savedAt: '2026-12-29T00:00:00Z' }, { title: 'b' }]));
  const xml = '<url><loc>https://x/detail/a/</loc><lastmod>2026-12-29T13:00:00+09:00</lastmod></url><url><loc>https://x/detail/b/</loc><lastmod>2026-12-28T13:00:00+09:00</lastmod></url>';
  const pages = { 'https://body-salon-truth.com/sitemap/xml/': xml, 'https://x/detail/a/': '<meta property="og:title" content="Q&amp;A 頭痛" />' };
  const list = await G.loadListTitles({ fetcher: async u => { if (!(u in pages)) throw new Error('404'); return pages[u]; } });
  assert.deepEqual(list.map(e => e.title), ['Q&A 頭痛', '履歴の名前']);
});
await t('公開ページが読めない日は履歴だけで照合する', async () => {
  let warned = '';
  const list = await G.loadListTitles({ fetcher: async () => { throw new Error('down'); }, onWarn: m => { warned = m; } });
  assert.deepEqual(list.map(e => e.title), ['履歴の名前']);
  assert.match(warned, /down/);
});
const page = rows => ({ goto: async () => {}, waitForTimeout: async () => {}, locator: () => ({ allInnerTexts: async () => rows }) });
const head = 'タイトル\t日時\t公開設定\t編集\t削除';
const row = '長岡市O脚改善の整体\t2026/12/29 13:34\t公開\t編集\t削除';
await t('一覧に同じ名前・同じ日時があれば登録済み', async () => {
  assert.equal(await G.alreadyRegistered(page([head, row]), { naviName: '長岡市O脚改善の整体', publishAt: '2026/12/29 13:34' }), true);
  assert.equal(await G.alreadyRegistered(page([head, row]), { naviName: '長岡市O脚改善の整体', publishAt: '2026/12/29 15:00' }), false);
  assert.equal(await G.alreadyRegistered(page(['ログイン']), { naviName: 'x', publishAt: '2026/12/29 13:34' }), null);
});
await t('題材を書き終えた後も、続けて選ぶと毎回違う題材', async () => {
  const { pickReactionTopic } = await import('../src/reaction-context.js');
  const history = JSON.parse(fs.readFileSync(new URL('../posts/history.json', import.meta.url)));
  const picked = [];
  for (let i = 0; i < 6; i++) {
    const r = pickReactionTopic('頭痛', { dayIndex: 500, headacheOrdinal: 1, history, rejections: {}, now: new Date(NOW) });
    picked.push(r.label);
    history.push({ title: `${r.label}と頭痛の関係` });
  }
  console.log(`       ${picked.join(' → ')}`);
  assert.equal(new Set(picked).size, 6);
});
await t('弾かれた題材は次に選ばない', async () => {
  const { pickReactionTopic } = await import('../src/reaction-context.js');
  const first = pickReactionTopic('頭痛', { history: [], rejections: {}, now: new Date(NOW) });
  const next = pickReactionTopic('頭痛', { history: [], rejections: { [first.id]: NOW }, now: new Date(NOW) });
  assert.notEqual(next.label, first.label);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`== 結果: PASS=${pass} FAIL=${fail} ==`);
process.exit(fail ? 1 : 0);
