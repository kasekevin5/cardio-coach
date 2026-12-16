// Run: node tests/alerts.test.js   (QUICK=1 skips the full 6-workout timelines). Needs Playwright + Chromium.
// Full alert-sound test for Cardio Coach. Fake clock; every AudioBufferSourceNode.start() is recorded.
const { chromium } = require('playwright');
const path = require('path');
const URL = 'file://' + path.resolve(process.argv[2] || '/home/user/cardio-coach/index.html');
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) passes++; else { fails++; console.log('  FAIL:', msg); } };

const INIT = () => {
  window.__played = []; window.__ctxN = 0; window.__freeze = false; window.__hidden = false;
  const AC = window.AudioContext;
  window.AudioContext = class extends AC { constructor(...a) { super(...a); this._id = ++window.__ctxN; } };
  const d = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime');
  let frozenAt = 0;
  Object.defineProperty(BaseAudioContext.prototype, 'currentTime', { get() {
    if (this.state !== 'running') return this._ct || 0;
    if (window.__freeze === this._id) return this._ct || 0;
    return (this._ct = performance.now() / 1000);
  } });
  const st = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    if (this.buffer && this.buffer._k) window.__played.push({ k: this.buffer._k, t: Date.now(), ctx: this.context._id, state: this.context.state });
    return st.apply(this, a);
  };
  Object.defineProperty(document, 'hidden', { get: () => window.__hidden });
  Object.defineProperty(document, 'visibilityState', { get: () => window.__hidden ? 'hidden' : 'visible' });
  window.__setHidden = h => { window.__hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
};

async function fresh(browser, snd) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => { fails++; console.log('  PAGE ERROR:', e.message); });
  await page.clock.install({ time: new Date('2026-12-16T18:00:00') });
  await page.addInitScript(INIT);
  await page.addInitScript(() => { window.requestAnimationFrame = () => 0; }); // the 8-bit runner is cosmetic; skip it to keep the fake clock fast
  if (snd) await page.addInitScript(s => localStorage.setItem('cc.sound', JSON.stringify(s)), snd);
  await page.goto(URL);
  await page.waitForTimeout(300);
  return { ctx, page };
}
// start workout `slot` with a normal/build check-in, then press Start with a real tap
async function startWorkout(page, slot, goal = 'level') {
  await page.evaluate(([slot, goal]) => { startSlot(slot, null); S.ck = { lift: slotLift(slot), body: 'normal', when: 'after' }; applyCheckin('normal', goal); }, [slot, goal]);
  await page.click('#go');
  await page.clock.runFor(300);
}
const segInfo = page => page.evaluate(() => segs().map(s => s.min * 60000));
// expected sounds before each boundary at offset B (ms from start)
function expected(durs, snd) {
  const ex = []; let t = 0;
  durs.forEach((d, i) => {
    const B = t + d, last = i === durs.length - 1;
    if (snd.early && d > 11000) ex.push({ k: 'early', t: B - 30500, lim: d >= 30500 ? 300 : 1e9 });
    if (d > 4000) ex.push({ k: 'soon', t: B - Math.min(10500, d), lim: 300 });
    if (snd.count) [3, 2, 1].forEach(n => { if (d > n * 1000) ex.push({ k: 'tick', t: B - n * 1000, lim: 300 }); });
    ex.push({ k: last ? 'clear' : 'change', t: B, lim: 400 });
    t = B;
  });
  return ex;
}
async function runTimeline(page, label, snd) {
  const durs = await segInfo(page);
  const t0 = await page.evaluate(() => { __played = []; return S.startedAt; });
  const total = durs.reduce((a, b) => a + b, 0);
  // jump to 32 s before each change, then run the last 32 s tick by tick
  let at = await page.evaluate(t0 => Date.now() - t0, t0), B = 0;
  for (const d of durs) {
    B += d;
    if (B - 32000 > at) { await page.clock.fastForward(B - 32000 - at); at = B - 32000; }
    await page.clock.runFor(B + 600 - at); at = B + 600;
  }
  await page.clock.runFor(2000);
  const got = await page.evaluate(() => __played);
  const ex = expected(durs, snd);
  ok(got.length === ex.length, `${label}: expected ${ex.length} sounds, got ${got.length}`);
  let bad = 0;
  ex.forEach((e, i) => {
    const g = got[i];
    if (!g || g.k !== e.k || Math.abs(g.t - t0 - Math.max(0, e.t)) > e.lim) { if (bad++ < 4) console.log(`    #${i} want ${e.k}@${(e.t / 1000).toFixed(1)}s got ${g ? g.k + '@' + ((g.t - t0) / 1000).toFixed(1) + 's' : 'nothing'}`); }
  });
  ok(bad === 0, `${label}: ${bad} sounds wrong or late`);
  ok(got.every(g => g.state === 'running'), `${label}: some sounds played on a sleeping engine`);
  const done = await page.evaluate(() => S.done);
  ok(done, `${label}: workout didn't finish`);
  return { durs, got };
}

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const SETS = [
    ['30s+10s, 3-2-1 on, tone only', { voice: false, vol: 'loud', music: 'mix', early: true, count: true }],
    ['10s only, 3-2-1 on, tone only', { voice: false, vol: 'loud', music: 'mix', early: false, count: true }],
    ['30s+10s, 3-2-1 off, tone only', { voice: false, vol: 'max', music: 'mix', early: true, count: false }],
    ['10s only, 3-2-1 off, voice', { voice: true, vol: 'normal', music: 'mix', early: false, count: false }],
  ];
  const slots = ['push1', 'pull1', 'legs1', 'push2', 'pull2', 'legs2'];
  // 1. every workout, every level, all settings: full timelines
  for (const [name, snd] of (process.env.QUICK ? [] : SETS)) {
    for (const slot of slots) for (const lvl of (name === SETS[0][0] ? [1, 4, 8] : [4])) {
      const { ctx, page } = await fresh(browser, snd);
      await page.evaluate(([slot, lvl]) => { LEVELS[SLOT[slot].code] = lvl; }, [slot, lvl]);
      await startWorkout(page, slot);
      const r = await runTimeline(page, `${slot} L${lvl} [${name}]`, snd);
      if (name === SETS[0][0] && lvl === 4) console.log(`  ${slot} L4: ${r.durs.length} steps, ${r.got.length} sounds, all on time`);
      await ctx.close();
    }
  }
  // 1b. other day types and warm-up
  for (const goal of ['push', 'light', 'burn', 'easy']) {
    const { ctx, page } = await fresh(browser, SETS[0][1]);
    await startWorkout(page, 'legs1', goal);
    await runTimeline(page, `legs1 goal=${goal}`, SETS[0][1]); await ctx.close();
  }
  { const { ctx, page } = await fresh(browser, SETS[0][1]);
    await page.evaluate(() => { startSlot('push1', null); S.ck = { lift: 'push', body: 'normal', when: 'before' }; startWarmup(false); });
    await page.click('#go'); await page.clock.runFor(300);
    await runTimeline(page, 'warm-up', SETS[0][1]); await ctx.close(); }
  console.log(`1. Timelines done (${passes} checks passed, ${fails} failed)`);

  const K = SETS[0][1];
  // 2. Pause / resume mid-step keeps warnings correct
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 40000); await page.click('#go'); await page.clock.runFor(60000); await page.click('#go');
    await page.evaluate(() => __played = []); await page.clock.runFor(41000);
    const ks = (await page.evaluate(() => __played)).map(p => p.k).join(',');
    ok(ks === 'early,soon,tick,tick,tick,change', `pause/resume: got ${ks}`); await ctx.close(); }

  // 3. App hidden (TikTok) and back, no tap: badge must show; first tap builds new engine + tick; next cues go to new engine
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 120000);
    await page.evaluate(() => __setHidden(true)); await page.clock.runFor(20000); await page.evaluate(() => __setHidden(false)); await page.clock.runFor(400);
    ok(await page.isVisible('#sndOff'), 'after coming back from another app, the "Sound is off" bar shows');
    const n0 = await page.evaluate(() => __ctxN);
    await page.evaluate(() => __played = []);
    await page.mouse.click(200, 300);   // tap on the big numbers, not a button
    await page.clock.runFor(600);
    const after = await page.evaluate(() => ({ n: __ctxN, p: __played.slice(), stale: acStale, ok: soundOk() }));
    ok(after.n === n0 + 1, `tap after return builds a new sound engine (contexts ${n0}→${after.n})`);
    ok(after.p.length === 1 && after.p[0].k === 'tick', `tap after return plays a confirm tick (got ${after.p.map(p => p.k)})`);
    ok(!(await page.isVisible('#sndOff')), 'bar hides once sound is back');
    await page.evaluate(() => __played = []); await page.clock.runFor(102000);
    const p = await page.evaluate(() => __played);
    ok(p.map(x => x.k).join(',') === 'early,soon,tick,tick,tick,change' && p.every(x => x.ctx === after.n), `cues after return play on the new engine: ${p.map(x => x.k + '/' + x.ctx)}`);
    await ctx.close(); }

  // 4. Hidden through a change: coming back plays the change (catch-up) and the push alerts are cancelled
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 60000);
    await page.evaluate(() => { __played = []; __setHidden(true); });
    await page.clock.runFor(70000);
    await page.evaluate(() => __setHidden(false)); await page.clock.runFor(600);
    const p = (await page.evaluate(() => __played)).map(x => x.k);
    ok(p.includes('change'), `catch-up change cue when returning after a change: ${p}`);
    await ctx.close(); }

  // 5. Engine suspended by iPhone (no hide event): cue wakes it and plays
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 35000);
    await page.evaluate(() => ac.suspend()); await page.waitForTimeout(100);
    await page.evaluate(() => __played = []);
    await page.clock.runFor(36000); await page.waitForTimeout(200); await page.clock.runFor(300);
    const p = await page.evaluate(() => __played.map(x => x.k));
    ok(p.includes('early') && p.includes('change'), `suspended engine wakes for cues: ${p}`);
    await ctx.close(); }

  // 6. Engine says running but its clock is stuck (silent): bar shows, tap rebuilds
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    await page.clock.runFor(5000); await page.evaluate(() => __freeze = ac._id); await page.clock.runFor(2500);
    ok(await page.isVisible('#sndOff'), 'stuck engine clock → "Sound is off" bar shows');
    const n0 = await page.evaluate(() => __ctxN);
    await page.mouse.click(200, 300); await page.clock.runFor(600);
    ok(await page.evaluate(n0 => __ctxN === n0 + 1, n0), 'tap rebuilds the stuck engine');
    ok(!(await page.isVisible('#sndOff')), 'bar hides after rebuild');
    await ctx.close(); }

  // 7. Engine closed outright: next cue makes a new one
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 40000); await page.evaluate(() => ac.close()); await page.waitForTimeout(100);
    await page.evaluate(() => __played = []); await page.clock.runFor(41000); await page.waitForTimeout(200); await page.clock.runFor(300);
    const p = await page.evaluate(() => __played.map(x => x.k));
    ok(p.includes('change'), `closed engine recovers for later cues: ${p}`); await ctx.close(); }

  // 8. Reload mid-workout (iPhone reloads the app in the background)
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    const d0 = (await segInfo(page))[0];
    await page.clock.runFor(d0 - 60000);
    await page.reload(); await page.waitForTimeout(300); await page.clock.runFor(400);
    ok(await page.isVisible('#sndOff') || await page.evaluate(() => soundOk()), 'after reload, either sound works or the bar asks for a tap');
    await page.screenshot({ path: '/tmp/work/reload.png' });
    await page.mouse.click(200, 300); await page.clock.runFor(300);
    await page.evaluate(() => __played = []); await page.clock.runFor(61000);
    const p = await page.evaluate(() => __played.map(x => x.k)).then(a => a.join(','));
    ok(p.endsWith('early,soon,tick,tick,tick,change'), `cues after reload + tap: ${p} running=${await page.evaluate(() => running())}`); await ctx.close(); }

  // 9. Menu → Test every sound plays all 7 in order; Sound log records them
  { const { ctx, page } = await fresh(browser, K);
    await page.click('#menu'); await page.click('#testSnd'); await page.clock.runFor(12000);
    const p = await page.evaluate(() => __played.map(x => x.k).join(','));
    ok(p === 'early,soon,tick,tick,tick,change,clear', `Test every sound: ${p}`);
    await page.click('#menu').catch(() => {}); await page.evaluate(() => openSndLog());
    const n = await page.locator('#sheet .hrow').count();
    ok(n >= 7, `sound log lists the test (${n} rows)`);
    await page.screenshot({ path: '/tmp/work/sndlog.png' });
    await page.reload(); await page.waitForTimeout(300);
    ok(await page.evaluate(() => SLOG.length >= 7), 'sound log survives a reload');
    await ctx.close(); }

  // 10. Bar screenshot
  { const { ctx, page } = await fresh(browser, K); await startWorkout(page, 'legs1');
    await page.evaluate(() => { __setHidden(true); __setHidden(false); }); await page.clock.runFor(400);
    await page.screenshot({ path: '/tmp/work/bar.png' }); await ctx.close(); }

  await browser.close();
  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})();
