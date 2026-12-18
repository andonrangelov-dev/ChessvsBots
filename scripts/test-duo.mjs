// End-to-end tests of "Two players" (two people on one device) and of the 27 languages, in headless Chromium.
//   node scripts/test-duo.mjs        (SHOTS=dir to save screenshots)
import http from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); } catch (_) {}
  return require(require.resolve('playwright', { paths: [execSync('npm root -g').toString().trim()] }));
}
const { chromium } = loadPlaywright();
const WWW = path.resolve('www');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!f.startsWith(WWW) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); return res.end('nope'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(readFileSync(f));
});
await new Promise(r => server.listen(0, r));
const URL_ = 'http://localhost:' + server.address().port + '/index.html';
const SHOTS = process.env.SHOTS || ''; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
let passed = 0; const ok = n => { passed++; console.log('  ok -', n); };
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 390, height: 844 }, deviceScaleFactor: opts.dpr || 1, locale: opts.locale || 'en-US', colorScheme: opts.scheme || 'dark' });
  if (!opts.tour) await ctx.addInitScript(() => { try { localStorage.setItem('chessvsbots_tourDone', 'true'); } catch (_) {} });
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push('console: ' + m.text()); });
  page.ctx = ctx; return page;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const sqXY = async (page, sq) => {
  const box = await page.locator('#duoBoardSvg').boundingBox();
  const vb = await page.evaluate(() => { const v = document.getElementById('duoBoardSvg').viewBox.baseVal; return { x: v.x, y: v.y, w: v.width, h: v.height }; });
  const orient = await page.evaluate(() => __cvb.duoBoard().getOrientation());
  const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
  const gx = orient === 'white' ? f : 7 - f, gy = orient === 'white' ? 7 - r : r;
  return [box.x + (gx + 0.5 - vb.x) / vb.w * box.width, box.y + (gy + 0.5 - vb.y) / vb.h * box.height];
};
async function move(page, from, to) {
  const a = await sqXY(page, from); await page.mouse.click(a[0], a[1]); await page.waitForTimeout(40);
  const b = await sqXY(page, to); await page.mouse.click(b[0], b[1]); await page.waitForTimeout(60);
}
const hist = page => page.evaluate(() => __cvb.D.chess.history());
const panel = (page, pos) => page.evaluate(p => document.getElementById(p).innerText, pos);
const act = (page, pos, a) => page.click('#' + pos + ' button[data-act="' + a + '"]');
const noErrors = page => assert.deepEqual(page.errors.filter(e => !/Failed to load resource/.test(e)), []);

try {
  // ── 1. setup, names, clock, face to face, moves, clocks ─────────────────────
  {
    const page = await newPage();
    await page.goto(URL_); await page.waitForSelector('#duoBtn');
    assert.equal(await page.textContent('#duoBtn'), '👥 Two players');
    await page.click('#duoBtn'); await page.waitForSelector('#duoSetupScreen.active');
    await page.fill('#duoNameW', 'Anna'); await page.fill('#duoNameB', 'Boris');
    await page.click('#duoMinutes button[data-min="5"]'); await page.click('#duoBonus button[data-inc="2"]');
    assert.ok(await page.isVisible('#duoClockNote'));
    await shot(page, 'd01_setup');
    await page.click('#duoStartBtn'); await page.waitForSelector('#duoScreen.active');
    assert.ok(await page.evaluate(() => document.getElementById('duoScreen').classList.contains('face')));
    assert.match(await panel(page, 'duoBot'), /Anna[\s\S]*5:00[\s\S]*Your move/);
    assert.match(await panel(page, 'duoTop'), /Boris[\s\S]*5:00/);
    const rot = await page.evaluate(() => getComputedStyle(document.getElementById('duoTop')).transform);
    assert.ok(/matrix\(-1/.test(rot), 'the top panel is turned to the other player: ' + rot);
    await move(page, 'e2', 'e4'); await move(page, 'e7', 'e5');
    assert.deepEqual(await hist(page), ['e4', 'e5']);
    assert.match(await panel(page, 'duoTop'), /Boris/);
    await page.waitForTimeout(1300);
    const left = await page.evaluate(() => ({ w: __cvb.D.run, ms: __cvb.D.rem.w - (Date.now() - __cvb.D.since) }));
    assert.equal(left.w, 'w', 'White’s clock runs after both first moves');
    assert.ok(left.ms < 299000 && left.ms > 290000, 'clock running: ' + left.ms);
    await shot(page, 'd02_play');
    await move(page, 'g1', 'f3');
    const remW = await page.evaluate(() => __cvb.D.rem.w);
    assert.ok(remW > 300000 && remW < 302000, 'bonus +2 s after the move: ' + remW);
    assert.equal(await page.evaluate(() => __cvb.D.run), 'b');
    ok('setup with names, 5+2 clock, face to face, moves and running clocks');

    // ── 2. take-back needs the other player’s consent ─────────────────────────
    await act(page, 'duoBot', 'undo');                        // White asks
    assert.match(await panel(page, 'duoTop'), /Anna asks to take back a move/);
    assert.match(await panel(page, 'duoBot'), /Waiting for Boris/);
    assert.equal(await page.evaluate(() => __cvb.D.run), null, 'clocks pause while a request is open');
    await shot(page, 'd03_ask_undo');
    await act(page, 'duoTop', 'decline');
    assert.match(await panel(page, 'duoBot'), /Boris declined the take-back/);
    assert.equal((await hist(page)).length, 3);
    await act(page, 'duoBot', 'undo'); await act(page, 'duoTop', 'accept');
    assert.deepEqual(await hist(page), ['e4', 'e5']);
    const back = await page.evaluate(() => ({ turn: __cvb.D.chess.turn(), clk: __cvb.D.clk.length }));
    assert.deepEqual(back, { turn: 'w', clk: 3 });
    // Black asks to take back while White is to move: Black's last move only
    await act(page, 'duoTop', 'undo'); await act(page, 'duoBot', 'accept');
    assert.deepEqual(await hist(page), ['e4']);
    ok('take-back: asked on one panel, accepted / declined on the other');

    // ── 3. draw offer declined, then resign with confirmation on the own panel ──
    await move(page, 'e7', 'e5'); await move(page, 'd1', 'h5'); await move(page, 'b8', 'c6'); await move(page, 'f1', 'c4'); await move(page, 'g8', 'f6');
    await act(page, 'duoTop', 'draw');
    assert.match(await panel(page, 'duoBot'), /Boris offers a draw/);
    await act(page, 'duoBot', 'decline');
    assert.match(await panel(page, 'duoTop'), /Anna declined the draw/);
    assert.ok(!(await page.isVisible('#duoTop button[data-act="hint"]')) && !(await page.isVisible('#hintBtn')), 'no hints');
    await move(page, 'h5', 'f7');                               // Scholar's mate
    await page.waitForSelector('#gameOverlay[style*="flex"]', { timeout: 4000 });
    assert.equal(await page.textContent('#goTitle'), 'Anna wins!');
    assert.equal(await page.textContent('#goReason'), 'Checkmate by Anna.');
    assert.equal(await page.textContent('#goRematch'), 'Rematch (swap colours)');
    await shot(page, 'd04_mate');
    assert.equal(await page.evaluate(() => localStorage.getItem('chessvsbots_duo')), null, 'finished game removed');
    // review: both names, clocks
    await page.click('#goReview'); await page.waitForSelector('#reviewScreen.active');
    await page.waitForSelector('#reviewBody:not([style*="none"])', { timeout: 60000 });
    const head = await page.textContent('#revHead');
    assert.match(head, /Anna — Boris · 1-0/);
    assert.match(await page.textContent('#revBottom'), /Anna/);
    await shot(page, 'd05_review');
    const imp = await page.evaluate(() => __cvb.stats.imports[0]);
    assert.ok(imp.duo && imp.wName === 'Anna' && imp.clocks && imp.clocks.initialMs === 300000);
    ok('draw offer declined, checkmate, game-over card and review with both names');
    // rematch swaps the names
    await page.goto(URL_); await page.waitForSelector('#duoBtn'); await page.click('#duoBtn');
    assert.equal(await page.inputValue('#duoNameW'), 'Anna');
    await page.click('#duoSwap');
    assert.equal(await page.inputValue('#duoNameW'), 'Boris');
    await page.click('#duoSwap');
    await page.click('#duoStartBtn'); await page.waitForSelector('#duoScreen.active');
    await act(page, 'duoTop', 'resign');
    assert.match(await panel(page, 'duoTop'), /Resign this game\?/);
    await act(page, 'duoTop', 'confirmNo');
    assert.ok(!(await page.evaluate(() => __cvb.D.over)));
    await act(page, 'duoTop', 'resign'); await act(page, 'duoTop', 'resignYes');
    await page.waitForSelector('#gameOverlay[style*="flex"]', { timeout: 4000 });
    assert.equal(await page.textContent('#goReason'), 'Boris resigned.');
    await page.click('#goRematch'); await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => [__cvb.D.w, __cvb.D.b]), ['Boris', 'Anna'], 'rematch swaps the colours');
    ok('resign with confirmation, rematch swaps colours');
    noErrors(page);
    await page.ctx.close();
  }

  // ── 4. saved game survives a restart (moves + clocks), timeout ─────────────
  {
    const page = await newPage();
    await page.goto(URL_); await page.waitForSelector('#duoBtn'); await page.click('#duoBtn');
    await page.fill('#duoNameW', 'Ivan'); await page.fill('#duoNameB', 'Mira');
    await page.click('#duoMinutes button[data-min="1"]'); await page.click('#duoBonus button[data-inc="0"]');
    await page.click('#duoStartBtn'); await page.waitForSelector('#duoScreen.active');
    await move(page, 'd2', 'd4'); await move(page, 'd7', 'd5'); await page.waitForTimeout(1100); await move(page, 'c2', 'c4');
    const remBefore = await page.evaluate(() => __cvb.D.rem.w);
    await page.reload(); await page.waitForSelector('#duoContinueBtn');
    assert.ok(await page.isVisible('#duoContinueBtn'));
    assert.equal(await page.textContent('#duoContinueBtn'), '▶ Continue Ivan – Mira');
    await page.click('#duoContinueBtn'); await page.waitForSelector('#duoScreen.active');
    assert.deepEqual(await hist(page), ['d4', 'd5', 'c4']);
    assert.equal(await page.evaluate(() => __cvb.D.rem.w), remBefore, 'clock restored');
    // Black's clock runs out; White still has mating material → White wins on time
    await page.evaluate(() => { __cvb.D.rem.b = 300; if (__cvb.D.run === 'b') __cvb.D.since = Date.now(); });
    await page.waitForSelector('#gameOverlay[style*="flex"]', { timeout: 5000 });
    assert.equal(await page.textContent('#goTitle'), 'Ivan wins!');
    assert.equal(await page.textContent('#goReason'), 'Mira ran out of time.');
    ok('saved two-player game resumes after a restart; loss on time');
    noErrors(page);
    await page.ctx.close();
  }

  // ── 5. pass the phone: the board turns to the player to move ───────────────
  {
    const page = await newPage({ scheme: 'light' });
    await page.goto(URL_); await page.waitForSelector('#duoBtn'); await page.click('#duoBtn');
    await page.click('#duoSeat button[data-seat="pass"]');
    assert.match(await page.textContent('#duoSeatNote'), /board turns/);
    await page.click('#duoMinutes button[data-min="0"]');
    assert.ok(!(await page.isVisible('#duoBonusWrap')));
    await page.click('#duoStartBtn'); await page.waitForSelector('#duoScreen.active');
    assert.equal(await page.evaluate(() => __cvb.duoBoard().getOrientation()), 'white');
    assert.ok(!(await page.isVisible('#duoClockBot')), 'no clock');
    await move(page, 'e2', 'e4');
    assert.equal(await page.evaluate(() => __cvb.duoBoard().getOrientation()), 'black');
    const rot = await page.evaluate(() => getComputedStyle(document.getElementById('duoTop')).transform);
    assert.equal(rot, 'none');
    await shot(page, 'd06_pass_light');
    await move(page, 'c7', 'c5');
    assert.equal(await page.evaluate(() => __cvb.duoBoard().getOrientation()), 'white');
    ok('pass the phone: board turns after every move, no clock');
    noErrors(page);
    await page.ctx.close();
  }

  // ── 6. 27 languages: detected from the device, two-player texts translated ─
  {
    const langs = { 'ja': 'ja', 'ko': 'ko', 'zh-TW': 'zh', 'zh-CN': 'zh-CN', 'sv': 'sv', 'uk': 'uk', 'ru': 'ru', 'pl': 'pl', 'tr': 'tr', 'de': 'de', 'bg': 'bg', 'pt-BR': 'pt' };
    for (const [loc, code] of Object.entries(langs)) {
      const page = await newPage({ locale: loc });
      await page.goto(URL_); await page.waitForSelector('#duoBtn');
      assert.equal(await page.evaluate(() => window._cvbLang), code, 'language for ' + loc);
      const btn = await page.textContent('#duoBtn');
      assert.ok(btn && btn !== '👥 Two players' || code === 'en', 'translated two-player button in ' + code + ': ' + btn);
      const opts = await page.$$eval('#langSel option', o => o.length);
      assert.equal(opts, 27);
      await page.click('#duoBtn'); await page.waitForSelector('#duoSetupScreen.active');
      await page.click('#duoStartBtn'); await page.waitForSelector('#duoScreen.active');
      const txt = await page.evaluate(() => document.body.innerText);
      assert.ok(!/\{[a-z]+\}|duo[A-Z]/.test(txt), 'no raw keys / placeholders in ' + code);
      if (['ja', 'ru', 'zh'].includes(code)) await shot(page, 'd07_' + code);
      await page.click('#duoBack'); await page.click('#playBtn'); await page.waitForSelector('#botsScreen.active');
      const bots = await page.evaluate(() => document.body.innerText);
      assert.ok(!/\{[a-z]+\}/.test(bots));
      noErrors(page);
      await page.ctx.close();
    }
    ok('27 languages: detection (zh-TW → 繁體中文, zh-CN → 简体中文), translated texts, no raw keys');
  }
  console.log('\nPASS: ' + passed + ' groups');
} catch (e) {
  console.error('\nTEST FAILED:', e);
  process.exitCode = 1;
} finally {
  await browser.close(); server.close();
}
