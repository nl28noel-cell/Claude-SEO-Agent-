// Multi-Client-QA: Account-Switcher, Datenisolation aller Ansichten, Persistenz der Auswahl, getrennte Live-Daten (Mock-db).
// node dashboard/qa/multiclient_qa.js [outDir] [--shots]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dashboard', 'artifact', 'dist');
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(ROOT, 'qa-shots', 'multiclient');
const SHOTS = process.argv.includes('--shots');
const SKELETON = b => `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"></head><body style="margin:0">${b}</body></html>`;
const ROUTES = ['overview', 'approvals', 'opportunities', 'performance', 'changes', 'activity', 'findings', 'local', 'market', 'funnel', 'analytics', 'ads', 'sources', 'research-log'];
// Mock-db mit je einem Workflow-Dokument pro Kunde – gleiche OPP-Nummer, getrennte Namensräume
const MOCK = () => {
  const all = { workflow: {
    'OPP-04': { opp_id: 'OPP-04', client: 'spreewald-luftaufnahmen', title: 'Drohnenvermessung (Hub)', gate1: { status: 'approved', at: '2026-11-26T09:28:55Z', research_version: 2 }, gate2: { status: 'approved' }, production: { status: 'draft_ready', doc_url: 'https://docs.google.com/document/d/SPREEWALD-DOC/edit' }, review: { status: 'approved' }, wordpress: { status: 'blocked', block_reason: 'wp_connector_unavailable' } },
    'firo-bau--OPP-04': { opp_id: 'OPP-04', client: 'firo-bau', client_id: 'firo-bau', title: 'FIRO TESTEINTRAG', gate1: { status: 'pending' }, production: { status: 'not_started', doc_url: 'https://docs.google.com/document/d/FIRO-DOC/edit' } } },
    decisions: { d1: { client: 'spreewald-luftaufnahmen', item_id: 'OPP-04', item_title: 'Drohnenvermessung (Hub)', gate: 1, decision: 'approve', decided_at: '2026-11-26T09:28:55Z' },
                 d2: { client: 'firo-bau', client_id: 'firo-bau', item_id: 'OPP-04', item_title: 'FIRO TESTENTSCHEIDUNG', gate: 1, decision: 'approve', decided_at: '2026-12-03T09:00:00Z' } },
    research: {} };
  const snap = c => { const docs = Object.entries(all[c] || {}).map(([id, v]) => ({ id, data: () => v })); return { docs, size: docs.length, metadata: { fromCache: false } }; };
  const db = { collection: c => ({ doc: id => ({ set: async v => { (all[c] ||= {})[id] = v; window.__writes = [...(window.__writes || []), c + '/' + id]; }, update: async v => { all[c][id] = { ...all[c][id], ...v }; window.__writes = [...(window.__writes || []), c + '/' + id]; } }),
    onSnapshot: n => { setTimeout(() => n(snap(c)), 30); return () => {}; } }) };
  window.claude = { use: async n => (n === 'db' ? db : n === 'user' ? { isOwner: async () => true } : null) };
};
function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let u = decodeURIComponent(req.url.split('?')[0]); if (u === '/') u = '/index.html';
      const f = path.join(DIST, u);
      if (!f.startsWith(DIST) || !fs.existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
      let body = fs.readFileSync(f, 'utf8'); if (u === '/index.html') body = SKELETON(body);
      rsp.writeHead(200, { 'content-type': u.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8' }); rsp.end(body);
    }).listen(0, '127.0.0.1', () => res(srv));
  });
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const ok = [], bad = [], check = (n, c, i = '') => (c ? ok : bad).push(n + (i ? ' — ' + i : ''));
  const srv = await serve(), base = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); await ctx.addInitScript(MOCK);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(base + '#overview', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  check('default client = Spreewald', (await p.locator('#client-name').innerText()) === 'Spreewald Luftaufnahmen');
  check('switcher top-left in sidebar (before navigation)', await p.evaluate(() => { const a = document.querySelector('#client-menu'), n = document.querySelector('#nav'); return !!a && !!(a.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  await p.click('#client-btn'); await p.waitForTimeout(100);
  check('menu lists both clients with mode', (await p.locator('#client-pop .acct-opt').count()) === 2 && /live/i.test(await p.locator('#client-pop').innerText()) && /onboarding/i.test(await p.locator('#client-pop').innerText()));
  check('menu a11y: listbox + aria-expanded', (await p.getAttribute('#client-btn', 'aria-expanded')) === 'true' && (await p.getAttribute('#client-pop', 'role')) === 'listbox');
  if (SHOTS) await p.screenshot({ path: `${out}/switcher-open.png` });
  await p.keyboard.press('Escape'); await p.waitForTimeout(50);
  check('Escape closes menu', await p.locator('#client-pop').isHidden());
  // Spreewald: Live-Workflow zeigt nur Spreewald-Daten
  await p.goto(base + '#approvals', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  let t = await p.locator('#view').innerText();
  check('Spreewald approvals: no FIRO records', !/FIRO TEST/.test(t));
  // Wechsel zu FIRO-Bau
  await p.click('#client-btn'); await p.click('[data-client="firo-bau"]'); await p.waitForTimeout(400);
  check('switched to FIRO-Bau (name, onboarding chip)', (await p.locator('#client-name').innerText()) === 'FIRO-Bau' && /Onboarding/.test(await p.locator('#client-region').innerText()));
  check('URL + storage carry client', p.url().includes('client=firo-bau') && (await p.evaluate(() => localStorage.getItem('semsharks.client'))) === 'firo-bau');
  const SPREEWALD = /Spreewald Luftaufnahmen|spreewald-luftaufnahmen\.de|Drohne|Dachvermessung|SPREEWALD-DOC|OPP-0\d/;
  for (const r of ROUTES) {
    await p.goto(base + '?client=firo-bau#' + r, { waitUntil: 'networkidle' }); await p.waitForTimeout(250);
    t = await p.locator('#view').innerText();
    check(`FIRO ${r}: own data area, no Spreewald data`, !SPREEWALD.test(t) && /FIRO-Bau/.test(t) && !/failed to render/.test(t), (t.match(SPREEWALD) || [''])[0]);
    check(`FIRO ${r}: crumbs + switcher still FIRO`, (await p.locator('#client-name').innerText()) === 'FIRO-Bau' && /FIRO-Bau/.test(await p.locator('#crumbs').innerText()));
  }
  await p.goto(base + '?client=firo-bau#overview', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  t = await p.locator('#view').innerText();
  check('FIRO overview: integrations with real status (GSC/GA4 blocked, Drive awaiting)', /Zugriff fehlt/i.test(t) && /Bestätigung nötig/i.test(t) && /Budget Hold/i.test(t) && /44/.test(t));
  check('FIRO overview: inventory table with 44 pages, links to FIRO domain only', (await p.locator('#view table tbody tr').count()) === 44 && (await p.locator('#view a[href^="http"]').evaluateAll(a => a.every(x => x.href.startsWith('https://www.fensterbau-firo.de/')))));
  check('FIRO: no FIRO db record leaks as workflow card (read-only, no board)', (await p.locator('[data-card]').count()) === 0);
  if (SHOTS) await p.screenshot({ path: `${out}/firo-overview.png`, fullPage: true });
  // Navigation im Menü behält den Kunden; Neuladen ohne Parameter nutzt die gespeicherte Auswahl
  await p.click('#nav a[data-route="performance"]'); await p.waitForTimeout(200);
  check('navigation keeps FIRO', (await p.locator('#client-name').innerText()) === 'FIRO-Bau');
  await p.goto(base + '#overview', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  check('reload without param restores FIRO from storage', (await p.locator('#client-name').innerText()) === 'FIRO-Bau');
  // Zurück zu Spreewald: Spreewald-Daten wieder da, FIRO-Datensatz nicht
  await p.click('#client-btn'); await p.click('[data-client="spreewald-luftaufnahmen"]'); await p.waitForTimeout(500);
  check('switch back to Spreewald', (await p.locator('#client-name').innerText()) === 'Spreewald Luftaufnahmen');
  await p.goto(base + '?client=spreewald-luftaufnahmen#approvals', { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  t = await p.locator('#view').innerText();
  check('Spreewald board shows Spreewald OPP-04, never FIRO record/doc', /OPP-04|Drohnenvermessung/.test(t) && !/FIRO TEST/.test(t));
  const drive = await p.evaluate(() => [...document.querySelectorAll('a[href*="docs.google.com"]')].map(a => a.href));
  check('Drive links belong to Spreewald only', !drive.some(h => /FIRO-DOC/.test(h)), drive.join(','));
  check('decision log scoped to client', await p.evaluate(() => clientDecisions().every(x => (x.client_id || x.client) === 'spreewald-luftaufnahmen') && clientDecisions().length === 1));
  check('wfDocId namespaces: Spreewald legacy id, FIRO prefixed', await p.evaluate(() => { const a = wfDocId('OPP-09'); S.client = 'firo-bau'; WF.docIds = {}; const c = wfDocId('OPP-09'); S.client = 'spreewald-luftaufnahmen'; return a === 'OPP-09' && c === 'firo-bau--OPP-09'; }));
  await p.goto(base + '?client=spreewald-luftaufnahmen#opp-OPP-04', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  check('Spreewald opportunity detail still renders', /Drohnenvermessung/.test(await p.locator('#view').innerText()));
  await p.goto(base + '?client=firo-bau#opp-OPP-04', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  t = await p.locator('#view').innerText();
  check('FIRO #opp-OPP-04 never shows the Spreewald opportunity', !/Drohnenvermessung/.test(t) && /FIRO-Bau/.test(t));
  // unbekannter Kunde → Fallback auf ersten Kunden, keine Fremddaten
  await p.goto(base + '?client=unbekannt#overview', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  check('unknown client id falls back safely', (await p.locator('#client-name').innerText()) === 'Spreewald Luftaufnahmen');
  check('no db writes during navigation', (await p.evaluate(() => (window.__writes || []).length)) === 0);
  // mobil: Switcher sichtbar
  const m = await b.newContext({ viewport: { width: 390, height: 844 } }); await m.addInitScript(MOCK);
  const mp = await m.newPage(); await mp.goto(base + '?client=firo-bau#overview', { waitUntil: 'networkidle' }); await mp.waitForTimeout(300);
  check('mobile: switcher visible + usable', await mp.locator('#client-btn').isVisible() && (await mp.locator('#client-name').innerText()) === 'FIRO-Bau');
  check('mobile: no horizontal overflow', await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (SHOTS) await mp.screenshot({ path: `${out}/firo-mobile.png` });
  check('no page errors', errs.length === 0, errs.join(' | '));
  await b.close(); srv.close();
  console.log('PASS', ok.length); console.log('FAIL', bad.length); bad.forEach(x => console.log('  ✗', x));
  process.exit(bad.length ? 1 : 0);
})();
