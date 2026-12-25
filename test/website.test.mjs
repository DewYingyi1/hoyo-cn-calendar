import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as sources from '../lib/sources.mjs';
import { selectSource, isWebsiteInput } from '../lib/selection.mjs';
import { GAMES, validateEvent } from '../lib/calendar.mjs';
import { parsePost } from '../lib/parser.mjs';

const configs = JSON.parse(await fs.readFile(new URL('../sources/games.json', import.meta.url), 'utf8'));

test('采集配置只保留官网字段，不暴露米游社采集适配器', () => {
  assert.deepEqual(Object.keys(configs), ['bh3', 'genshin', 'starrail', 'zzz', 'planet']);
  assert.deepEqual(Object.keys(configs), Object.keys(GAMES));
  for (const config of Object.values(configs)) {
    assert.deepEqual(Object.keys(config), ['website']);
    assert.ok(Object.keys(config.website).every(key => ['base', 'fallbackBases', 'app', 'channel', 'urlBase'].includes(key)));
    for (const base of [config.website.base, ...(config.website.fallbackBases ?? [])]) {
      assert.equal(new URL(base).protocol, 'https:');
      assert.ok(new URL(base).hostname.endsWith('.mihoyo.com'));
    }
  }
  assert.equal(sources.fetchForum, undefined);
  assert.equal(sources.normalizeForum, undefined);
});

test('各官网采集入口都配置同服务备用域名并支持切换', async () => {
  for (const [game, config] of Object.entries(configs)) {
    assert.deepEqual(config.website.fallbackBases, ['https://api-takumi-static.mihoyo.com']);
    const requests = [];
    const result = await sources.fetchWebsite(game, config, async url => {
      requests.push(url);
      if (requests.length === 1) throw new Error('primary unavailable');
      return { iTotal: 1, list: [{ iInfoId: 8, sTitle: `${game}官网公告`, sContent: '<p>正文</p>', dtStartTime: '2026-10-03 10:00:00' }] };
    });
    assert.deepEqual(requests.map(url => new URL(url).origin), [config.website.base, config.website.fallbackBases[0]]);
    assert.equal(result.endpoint, config.website.fallbackBases[0]);
  }
});

test('崩坏3开放时间和星布谷地秒级截止可进入日历，图片补给及季卡分段保持待审', () => {
  const format = (game, title, text, images = []) => ({
    game, title, text, images, official: true, source: 'website', id: '123',
    published: '2026-12-11T02:00:00Z', url: configs[game].website.urlBase + '123',
  });
  const supply = format('bh3', '角色补给限时开启', '【开放时间】2026年12月12日12:00~2027年1月8日12:00');
  const activity = format('planet', '「星海唤舟」限时上新', '⭐活动时间⭐\n2026年12月4日 公测开服后 - 2027年2月24日 5:29:59 (UTC+8)\n⭐参与条件⭐');
  const first = parsePost(supply).event;
  const second = parsePost(activity).event;
  assert.equal(first.start, '2026-12-12T12:00:00+08:00');
  assert.equal(first.category, 'banner');
  assert.equal(second.start, null);
  assert.equal(second.startText, '2026年12月4日 公测开服后');
  assert.equal(second.end, '2027-02-24T05:29:59+08:00');
  for (const event of [first, second]) {
    const record = { ...event, modified: supply.published, sequence: 0 };
    assert.doesNotThrow(() => validateEvent(record));
    assert.throws(() => validateEvent({ ...record, url: event.url + (event.game === 'planet' ? '&detail=321' : '?detail=321') }), /官方出处/);
  }
  assert.ok(parsePost({ ...supply, images: ['https://fastcdn.mihoyo.com/supply.png'] }).review);
  assert.ok(parsePost(format('planet', '旅行季卡', '可购买时间：2026年12月11日06:00 - 2027年2月22日02:59:59\n季卡生效时间：2026年12月11日06:00 - 2027年2月22日05:59:59')).review);
});

test('所有官网服务入口失败，仍不调用米游社或B站，不受旧开关影响', async () => {
  for (const websiteOnly of [undefined, false, true]) {
    const requests = [];
    let retiredRequests = 0;
    await assert.rejects(selectSource('zzz', configs.zzz, {
      website: (game, config) => sources.fetchWebsite(game, config, async url => { requests.push(url); throw new Error('offline'); }),
      forum: async () => { retiredRequests++; return { posts: ['fallback'] }; },
      bilibili: async () => { retiredRequests++; return { posts: ['supplement'] }; },
      websiteOnly,
    }), /act-api-takumi-static\.mihoyo\.com.*source-invalid.*api-takumi-static\.mihoyo\.com.*source-invalid/);
    assert.equal(retiredRequests, 0);
    assert.deepEqual(requests.map(url => new URL(url).origin), [configs.zzz.website.base, ...configs.zzz.website.fallbackBases]);
  }
});

test('模型输入只接受官网原始来源，允许历史米游社canonical身份', () => {
  const post = { game: 'genshin', source: 'website', id: '456', official: true, url: configs.genshin.website.urlBase + '456', canonical: 'genshin:miyoushe:123' };
  assert.equal(isWebsiteInput(post, configs), true);
  for (const source of ['miyoushe', 'bilibili', undefined]) assert.equal(isWebsiteInput({ ...post, source }, configs), false);
  for (const url of ['https://www.miyoushe.com/ys/article/123', 'https://www.bilibili.com/video/BV123', post.url + '?redirect=1']) assert.equal(isWebsiteInput({ ...post, url }, configs), false);
  assert.equal(isWebsiteInput({ ...post, official: false }, configs), false);
  assert.equal(isWebsiteInput({ ...post, game: 'unknown' }, configs), false);
});

test('更新与审核入口均无旧补源调用，清理旧状态且过滤本机审核缓存', async () => {
  const update = await fs.readFile(new URL('../scripts/update.mjs', import.meta.url), 'utf8');
  const review = await fs.readFile(new URL('../scripts/review.mjs', import.meta.url), 'utf8');
  for (const script of [update, review]) assert.doesNotMatch(script, /fetchForum|fetchBilibili|bilibili\.json|WEBSITE_ONLY/);
  assert.match(update, /delete status\.supplemental;/);
  assert.match(update, /preserveProvenance\(event, canonicalOld\.get\(event\.id\)\)/);
  assert.match(review, /inputs = inputs\.filter\(post => isWebsiteInput\(post, games\)\);/);
  for (const file of ['../lib/bilibili.mjs', '../test/bilibili.test.mjs', '../sources/bilibili.json']) {
    await assert.rejects(fs.access(new URL(file, import.meta.url)), { code: 'ENOENT' });
  }
});
