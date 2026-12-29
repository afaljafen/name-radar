// يفحص اسمًا واحدًا: الدومينات، سجل العلامات التجارية، والمتاجر المشابهة. النتيجة في data/checks/
// السجل التجاري لا يُفحص هنا لأن موقع الوزارة يطلب رمز تحقق لكل بحث.
import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { norm } from './generate.mjs';

const ar = (process.env.NAME_AR || '').trim();
const en = (process.env.NAME_EN || '').trim().toUpperCase();
if (!/^[\u0621-\u064A]{2,8}$/.test(ar) || !/^[A-Z]{2,10}$/.test(en)) {
  console.error('::error::الاسم غير صالح'); process.exit(1);
}
const key = [...ar].map(c => c.codePointAt(0).toString(16)).join('');
const quiet = async (label, f) => {
  try { return await f(); } catch (e) {
    console.log(`::warning::${label}: ${String(e.message).replace(/\s+/g, ' ').slice(0, 300)}`);
    return { status: 'unknown' };
  }
};

/* الدومينات: free متاح، taken محجوز، unknown ما انعرف */
let boot;
async function rdap(domain) {
  boot ??= await (await fetch('https://data.iana.org/rdap/dns.json', { signal: AbortSignal.timeout(20000) })).json();
  const tld = domain.split('.').pop();
  const base = boot.services.find(([t]) => t.includes(tld))?.[1]?.[0];
  if (!base) return 'unknown';
  const r = await fetch(`${base.replace(/\/?$/, '/')}domain/${domain}`, { signal: AbortSignal.timeout(20000), headers: { accept: 'application/rdap+json' } });
  return r.status === 404 ? 'free' : r.ok ? 'taken' : 'unknown';
}
const whoisSa = domain => new Promise((ok, no) => {
  let out = '';
  const s = net.connect(43, 'whois.nic.net.sa', () => s.write(domain + '\r\n'));
  s.setTimeout(20000, () => s.destroy(new Error('whois timeout')));
  s.on('data', d => { out += d; }).on('error', no).on('close', () => {
    if (/no match/i.test(out)) ok('free'); else if (/domain name:/i.test(out)) ok('taken'); else ok('unknown');
  });
});
async function domains() {
  const n = en.toLowerCase();
  const list = [`${n}.com`, `${n}.sa`, `${n}.com.sa`, `${n}.store`, `${n}.shop`, `${n}mug.com`, `${n}cup.com`, `${n}sa.com`];
  // نتأكد أن فحص .sa شغال بدومين معروف أنه محجوز
  const saOk = await whoisSa('jarir.sa').then(x => x === 'taken', () => false);
  const out = [];
  for (const d of list) {
    let s = 'unknown';
    try { s = d.endsWith('.sa') ? saOk ? await whoisSa(d) : 'unknown' : await rdap(d); } catch (e) { console.log(`::warning::${d}: ${e.message}`); }
    out.push({ d, s });
  }
  return out;
}

/* العلامات: نفس صفحة البحث العامة، صفحة صفحة وبهدوء. نحفظ الأعداد فقط بدون بيانات الملاك */
async function trademark() {
  const { chromium } = await import('playwright-core');
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await b.newPage({ locale: 'ar-SA' });
    const names = [...new Set([ar, 'ال' + ar, ar.endsWith('ة') ? ar.slice(0, -1) + 'ه' : ar, en])];
    const rows = [];
    for (const n of names) {
      await page.goto('https://ipsearch.saip.gov.sa/search?workstreamId=2&sort=mostRelevant&q=' +
        encodeURIComponent(`ftxt hasExactly "${n}"`).replace(/%20/g, '+') + '&page=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
      const mark = page.getByRole('button', { name: /علامة مسجلة|علامة مشطوبة|العلامة التجارية|مشطوبة|مرفوضة/ });
      const none = page.getByText('لم يتم العثور على نتائج');
      // صفر قبل اكتمال التحميل لا يعني شيئًا، فننتظر واحدة من الحالتين
      await mark.first().or(none.first()).waitFor({ timeout: 45000 });
      if (!await none.count()) for (const t of await mark.evaluateAll(els => els.map(e => e.innerText))) rows.push({ n, t });
      await page.waitForTimeout(2500);
    }
    const want = new Set([norm(ar), en]);
    const uniq = new Map();
    for (const { t } of rows) {
      const lines = t.split('\n').map(x => x.trim()).filter(Boolean);
      const id = t.match(/(TM-[\d-]+|\b\d{9,10}\b)/)?.[0] ?? t.slice(0, 80);
      uniq.set(id, {
        live: !/مشطوبة|مرفوضة/.test(lines[0]),
        exact: lines.slice(0, 5).some(l => want.has(norm(l)) || want.has(l.toUpperCase()))
      });
    }
    const v = [...uniq.values()];
    const exact = v.filter(x => x.live && x.exact).length;
    const near = v.filter(x => x.live && !x.exact).length;
    return { status: exact ? 'red' : near ? 'amber' : 'green', exact, near, dead: v.filter(x => !x.live).length };
  } finally { await b.close(); }
}

/* المتاجر: تطبيقات آبل السعودية + مواقع الدومينات المحجوزة + روابط سلة وزد، وقوقل إذا انحط SERPAPI_KEY */
const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const TRADE = /متجر|كوفي|قهوة|محمصة|كافيه|مقهى|أكواب|هدايا|تمور|عطور|مطعم|تطبيق|coffee|cafe|roast|store|shop|gift/i;
const hasName = t => String(t).split(/[^\u0621-\u064Aa-zA-Z]+/).some(w => w && (norm(w) === norm(ar) || w.toUpperCase() === en));
async function title(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'name-radar (+https://github.com/afaljafen/name-radar)' } });
  if (!r.ok) return null;
  const h = (await r.text()).slice(0, 200000);
  const t = h.match(/<title[^>]*>([^<]*)/i)?.[1] ?? '';
  return { t: cut(t.replace(/&[#\w]+;/g, ' '), 80), url: r.url };
}
async function stores(doms) {
  const found = [], sources = [];
  const add = f => { if (!found.some(x => x.url === f.url)) found.push(f); };
  const step = async (label, f) => { try { await f(); sources.push(label); } catch (e) { console.log(`::warning::${label}: ${e.message}`); } };
  await step('تطبيقات آبل', async () => {
    for (const q of [ar, en]) {
      const r = await fetch(`https://itunes.apple.com/search?country=sa&entity=software&limit=25&term=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      for (const x of (await r.json()).results ?? []) if (hasName(x.trackName)) add({ name: cut(x.trackName, 50), what: 'تطبيق', url: x.trackViewUrl, same: true });
    }
  });
  await step('مواقع الدومينات', async () => {
    for (const { d, s } of doms) if (s === 'taken') {
      const p = await title('https://' + d).catch(() => null);
      if (p?.t && hasName(p.t)) add({ name: p.t.slice(0, 50), what: d, url: p.url, same: TRADE.test(p.t) });
    }
  });
  await step('سلة وزد', async () => {
    const n = en.toLowerCase();
    for (const [mk, at] of [[x => `https://salla.sa/${x}`, 'سلة'], [x => `https://${x}.zid.store`, 'زد']]) {
      const fake = await title(mk('zqxnostore' + n)).catch(() => null); // لو رابط وهمي يفتح، فالنتيجة ما تعني شي
      const p = await title(mk(n)).catch(() => null);
      if (p?.t && p.t !== fake?.t) add({ name: p.t.slice(0, 50), what: (hasName(p.t) ? 'متجر على ' : 'اسم مختلف ماخذ الرابط على ') + at, url: p.url, same: hasName(p.t) });
    }
  });
  let google = false;
  if (process.env.SERPAPI_KEY) await step('قوقل', async () => {
    const u = new URL('https://serpapi.com/search.json');
    Object.entries({ engine: 'google', gl: 'sa', hl: 'ar', num: 20, q: `"${ar}" (متجر OR كوفي OR قهوة OR محمصة OR تطبيق)`, api_key: process.env.SERPAPI_KEY }).forEach(([k, v]) => u.searchParams.set(k, v));
    const r = await fetch(u, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    for (const x of (await r.json()).organic_results ?? []) if (hasName(x.title) && TRADE.test(x.title + ' ' + (x.snippet ?? ''))) {
      let host = ''; try { host = new URL(x.link).hostname; } catch { continue; }
      add({ name: cut(x.title, 60), what: host, url: x.link, same: TRADE.test(x.title) });
    }
    google = true;
  });
  const list = found.filter(f => /^https?:\/\//.test(f.url)).slice(0, 6);
  return { status: list.some(f => f.same) ? 'red' : list.length ? 'amber' : google ? 'green' : 'unknown', found: list, sources, google };
}

const [d, tm] = await Promise.all([domains(), quiet('العلامات', trademark)]);
const st = await quiet('المتاجر', () => stores(d));
const out = { ar, en, at: new Date().toISOString(), domains: d, trademark: tm, stores: st };
await mkdir(new URL('../data/checks/', import.meta.url), { recursive: true });
await writeFile(new URL(`../data/checks/${key}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log('RESULT ' + JSON.stringify(out));
