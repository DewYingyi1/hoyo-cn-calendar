import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('站点图标、虚数之树首图与游戏场景使用本地素材', async () => {
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  const css = await fs.readFile(new URL('../site/style.css', import.meta.url), 'utf8');
  assert.match(html, /<img class="brand-icon" src="assets\/site-avatar\.png"/);
  assert.doesNotMatch(html, /class="brand-icon"[^>]*>日/);
  assert.match(html, /rel="icon" href="assets\/favicon\.ico"/);
  assert.match(html, /rel="apple-touch-icon"/);
  assert.match(html, /<h1 id="hero-title">虚树之外<\/h1>/);
  for (const name of ['imaginary-tree.webp', 'worlds.webp']) {
    assert.ok(css.includes('assets/' + name));
    const image = await fs.readFile(new URL('../site/assets/' + name, import.meta.url));
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
  }
  for (const name of ['site-avatar.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png']) {
    const image = await fs.readFile(new URL('../site/assets/' + name, import.meta.url));
    assert.deepEqual([...image.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(image.readUInt32BE(16), image.readUInt32BE(20));
  }
  const ico = await fs.readFile(new URL('../site/assets/favicon.ico', import.meta.url));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 2);
});
