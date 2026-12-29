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
  const out = [];
  for (const d of list) {
    let s = 'unknown';
    try { s = d.endsWith('.sa') ? await whoisSa(d) : await rdap(d); } catch (e) { console.log(`::warning::${d}: ${e.message}`); }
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

/* المتاجر: بحث قوقل عن طريق جيميني. بدون مصادر فعلية لا نعطي حكمًا */
async function stores() {
  const KEY = process.env.GEMINI_API_KEY;
  if (!KEY) throw new Error('المفتاح غير موجود');
  const text = `ابحث في قوقل عن أي متجر إلكتروني أو كوفي أو محمصة أو تطبيق أو علامة في السعودية والخليج اسمه "${ar}" أو "${en}" أو اسم قريب جدًا منه في النطق. ابحث بأكثر من صيغة: "متجر ${ar}"، "${ar} قهوة"، "${ar} كوفي"، "${en} Saudi store"، "${en} coffee".
اذكر فقط ما وجدته في نتائج البحث فعلًا، ولا تخمن. أعد JSON فقط بدون شرح:
{"found":[{"name":"الاسم كما يظهر","what":"وصف من 3 إلى 7 كلمات","same":true إذا كان نفس الاسم وفي مجال القهوة أو الأكواب أو الهدايا أو المتاجر الإلكترونية وإلا false}]}
إذا لم تجد شيئًا أعد {"found":[]}.`;
  let last;
  for (let t = 0; t < 4; t++) {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }], tools: [{ google_search: {} }] }),
      signal: AbortSignal.timeout(90000)
    });
    if (!r.ok) {
      last = new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      if (r.status < 500 && r.status !== 429) break;
      await new Promise(x => setTimeout(x, 20000 * (t + 1))); continue;
    }
    const c = (await r.json()).candidates?.[0];
    const chunks = c?.groundingMetadata?.groundingChunks ?? [];
    const m = (c?.content?.parts ?? []).map(p => p.text ?? '').join('').match(/\{[\s\S]*\}/);
    if (!m || !c?.groundingMetadata?.webSearchQueries?.length) { last = new Error('رد بدون بحث فعلي'); continue; }
    let j; try { j = JSON.parse(m[0]); } catch { last = new Error('رد غير مفهوم'); continue; }
    const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const found = (Array.isArray(j.found) ? j.found : []).slice(0, 5).map(f => ({ name: cut(f.name, 40), what: cut(f.what, 70), same: f.same === true })).filter(f => f.name);
    const sites = [...new Set(chunks.map(x => cut(x.web?.title, 60)).filter(Boolean))].slice(0, 6);
    if (found.length && !sites.length) { last = new Error('نتائج بدون مصدر'); continue; }
    return { status: found.some(f => f.same) ? 'red' : found.length ? 'amber' : 'green', found, sites };
  }
  throw last;
}

const [d, tm, st] = await Promise.all([domains(), quiet('العلامات', trademark), quiet('المتاجر', stores)]);
const out = { ar, en, at: new Date().toISOString(), domains: d, trademark: tm, stores: st };
await mkdir(new URL('../data/checks/', import.meta.url), { recursive: true });
await writeFile(new URL(`../data/checks/${key}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log('RESULT ' + JSON.stringify(out));
