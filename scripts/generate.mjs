// رادار الأسماء: يطلب من جيميني خمسة أسماء جديدة مع رمز بسيط لكل اسم، ويحفظها في data/
// المفتاح يُقرأ من GEMINI_API_KEY فقط (GitHub Secrets). لا تكتبه هنا.
import { readFile, writeFile } from 'node:fs/promises';

let COUNT = 5; // يصير 10 إذا فاتت ساعة بسبب زحمة جيميني
const KEEP = 600; // عدد البطاقات المحفوظة في الداشبورد. الأسماء القديمة تبقى في seen.json لمنع التكرار
const BASE = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = (process.env.GEMINI_MODELS || 'gemini-3.8-flash,gemini-3.6-flash,gemini-3-flash-preview')
  .split(',').map(s => s.trim()).filter(Boolean);
const KEY = process.env.GEMINI_API_KEY;
const WAIT = Number(process.env.RETRY_MS || 45000);

const dir = new URL('../data/', import.meta.url);
const read = async f => JSON.parse(await readFile(new URL(f, dir), 'utf8'));
const save = (f, v) => writeFile(new URL(f, dir), JSON.stringify(v, null, 1) + '\n');

const THEMES = [
  ['شرب', 'الشرب: الرشف والصب والارتواء والفنجال'],
  ['ذوق', 'الذوق: الطعم والنكهة والهيل والبن والمزاج'],
  ['حفظ الماء', 'أوعية حفظ الماء واللبن المصنوعة من جلود الحيوانات عند البادية'],
  ['تراث القهوة', 'تراث القهوة السعودية: أدواتها وأماكنها وعاداتها'],
  ['حرارة وبرودة', 'حفظ الحرارة والبرودة: الجمر والدفا والظل والهواء البارد']
];

// توحيد الكتابة حتى لا يعود "الشنة" أو "شنه" كاسم جديد
export const norm = s => String(s)
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ا').replace(/ة/g, 'ه')
  .replace(/\s+/g, '').replace(/^ال(?=.{2,})/, '').replace(/(?<=.{2})ه$/, ''); // نفحة ونفح اسم واحد

// أوامر مطلقة فقط بدون A، لأن الأقواس كانت تطلع أشكالًا ناقصة
const PATH_OK = /^[MLHVCSQZ0-9\s,.\-]+$/;
const ROLES = ['ink', 'dark', 'light', 'cut', 'line'];
function box(shapes) {
  const xs = [], ys = [];
  for (const { role, d } of shapes) {
    if (role === 'cut') continue;
    for (const [, c, rest] of d.matchAll(/([MLHVCSQ])([^MLHVCSQZ]*)/g)) {
      const n = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
      n.forEach((v, i) => (c === 'H' ? xs : c === 'V' ? ys : i % 2 ? ys : xs).push(v));
    }
  }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  // يملأ أغلب المربع، ولا يطلع برا
  return x0 >= -2 && y0 >= -2 && x1 <= 102 && y1 <= 102 && x1 - x0 >= 45 && y1 - y0 >= 45;
}
export function clean(raw, seen) {
  const ar = String(raw?.ar ?? '').replace(/[\u064B-\u065F\u0640]/g, '').trim();
  const en = String(raw?.en ?? '').trim().toUpperCase();
  if (!/^[\u0621-\u064A]{2,8}$/.test(ar)) return null;
  if (!/^[A-Z]{2,10}$/.test(en)) return null;
  if (seen.has(norm(ar))) return null;
  const shapes = (Array.isArray(raw.shapes) ? raw.shapes : [])
    .filter(s => ROLES.includes(s?.role) && typeof s.d === 'string'
      && /^\s*M/i.test(s.d) && s.d.length <= 1200 && PATH_OK.test(s.d))
    .slice(0, 14).map(s => ({ role: s.role, d: s.d.trim() }));
  if (shapes.length < 3 || !shapes.some(s => s.role === 'ink') || !box(shapes)) return null;
  const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return {
    ar, en, theme: text(raw.theme, 30), meaning: text(raw.meaning, 180),
    why: text(raw.why, 180), risk: text(raw.risk, 160), slogan: text(raw.slogan, 60), art: text(raw.art, 400), shapes
  };
}

const schema = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      ar: { type: 'STRING' }, en: { type: 'STRING' },
      theme: { type: 'STRING', enum: THEMES.map(t => t[0]) },
      meaning: { type: 'STRING' }, why: { type: 'STRING' }, risk: { type: 'STRING' }, slogan: { type: 'STRING' }, art: { type: 'STRING' },
      shapes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { role: { type: 'STRING', enum: ROLES }, d: { type: 'STRING' } },
          required: ['role', 'd']
        }
      }
    },
    required: ['ar', 'en', 'theme', 'meaning', 'why', 'risk', 'slogan', 'art', 'shapes']
  }
};

const prompt = (n, avoid) => `أنت خبير تسمية ومصمم شعارات سعودي. المنتج: مق قهوة ستيل حراري 350 مل، يباع كهدية وللاستخدام اليومي في السعودية.
اقترح ${n} أسماء عربية جديدة، وحاول أن يكون كل اسم من موضوع مختلف:
${THEMES.map(t => `- ${t[0]}: ${t[1]}`).join('\n')}

شروط الاسم:
- كلمة واحدة بدون "ال"، من 3 إلى 6 حروف، خفيفة على اللسان مثل وزن "رشفة".
- كلمة حقيقية من الفصحى أو اللهجات السعودية. لا تخترع كلمة ولا معنى. إذا لم تكن متأكدًا من المعنى فلا تقترحها.
- فضّل الكلمات النادرة المميزة على الشائعة مثل شذا وسنا وسمر، لأن الشائع غالبًا مسجل.
- ليست اسم علامة معروفة، ولا اسم شخص، ولا لفظًا دينيًا، ولا لها معنى محرج أو مرتبط بالمُسكرات. راجع إملاءها حرفًا حرفًا.
- en: كتابة لاتينية بسيطة بحروف كبيرة فقط.
- meaning: المعنى في جملة. why: لماذا يناسب مق القهوة. risk: أهم عيب بصراحة. slogan: عبارة قصيرة باللهجة السعودية.

art: وصف بالإنجليزية من 25 إلى 45 كلمة لمشهد الرمز كشعار برونزي بارز فاخر: ما الشيء المرسوم، زاويته، وتفصيلة تراثية سعودية واحدة. لا تذكر نصوصًا أو أسماء علامات.

الرمز shapes: شعار برونزي بارز كأنه ختم معدني فاخر، يعبر عن معنى الاسم بشيء ملموس يُعرف فورًا (دلة، فنجان، قربة، جمرة، رف نجدي، بئر، هيل...)، لا خطوطًا مجردة. الداشبورد يلون الأدوار بتدرج برونزي ولمعة.
- مربع 100×100، والرمز في الوسط ويملأ من 10 إلى 90 تقريبًا في الاتجاهين.
- من 4 إلى 12 شكلًا، كل شكل مسار SVG في d بأوامر مطلقة كبيرة فقط: M L H V C S Q Z. ممنوع A. ارسم الدائرة بأربعة منحنيات C.
- role: "ink" جسم برونزي أساسي، "dark" جانب الظل، "light" لمعة رفيعة على جهة الضوء (أعلى اليسار)، "cut" تفريغ، "line" خط سميك مثل المقبض أو البخار.
- الترتيب: الجسم، ثم الظل فوقه داخل حدوده، ثم التفريغ والزخرفة، ثم اللمعة أخيرًا.
- متناظر أو متزن، منحنيات ناعمة، وزخرفة نجدية بسيطة مثل المثلثات إذا ناسبت. واضح بحجم صغير. لا حروف، ولا تقليد لشعار معروف.

أسماء مرفوضة أو مستخدمة، لا تكررها ولا تكرر مشتقاتها القريبة:
${avoid.join('، ')}`;

async function call(model, text, responseSchema) {
  const r = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema }
    }),
    signal: AbortSignal.timeout(180000)
  });
  if (!r.ok) {
    const e = new Error(`${model}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
    e.busy = r.status >= 500;
    throw e;
  }
  const j = await r.json();
  const reply = (j.candidates?.[0]?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('');
  const out = JSON.parse(reply);
  if (!Array.isArray(out)) throw new Error(`${model}: الرد ليس قائمة`);
  return out;
}

// مراجعة ثانية مستقلة: تستبعد الغلط الإملائي والمعنى المخترع أو المحرج
const reviewSchema = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { ar: { type: 'STRING' }, ok: { type: 'BOOLEAN' }, reason: { type: 'STRING' } },
    required: ['ar', 'ok', 'reason']
  }
};
async function review(model, items) {
  const text = `راجع هذه الأسماء المقترحة لعلامة مق قهوة سعودية بصرامة. ok تكون true فقط إذا تحققت كل الشروط:
1) كلمة عربية حقيقية مكتوبة إملائيًا صح. 2) المعنى المذكور صحيح فعلًا. 3) الكتابة اللاتينية تطابق النطق. 4) لا معنى محرجًا أو مرتبطًا بالمُسكرات (الخمر) أو المرض أو الدين. 5) سهلة النطق وتصلح اسم علامة. 6) ليست اسم شخص شائعًا.
ملاحظة: صاحب المشروع يريد أسماء من أوعية الجلد وحفظ الماء واللبن وتراث البادية، فلا ترفض الاسم لهذا السبب. والتاء المربوطة تكتب A أو AH، وكلاهما مقبول.
إذا شككت فاجعلها false. أعد ar كما هي.
${JSON.stringify(items.map(({ ar, en, meaning }) => ({ ar, en, meaning })))}`;
  const ok = new Set();
  for (const v of await call(model, text, reviewSchema)) {
    if (v?.ok === true) ok.add(norm(v.ar)); else console.log(`استبعد ${v?.ar}: ${v?.reason}`);
  }
  return items.filter(i => ok.has(norm(i.ar)));
}

async function main() {
  if (!KEY) {
    console.log('::warning::GEMINI_API_KEY غير موجود في Secrets. لم تتولد أسماء.');
    return;
  }
  const [names, seenList, blocked] = await Promise.all([read('names.json'), read('seen.json'), read('blocked.json')]);
  const seen = new Set([...seenList, ...blocked, ...names.items.map(i => i.ar)].map(norm));
  const fresh = [];
  const errors = [];
  const gap = Date.now() - Date.parse(names.updated);
  if (gap > 95 * 60 * 1000) COUNT = 10;
  // ثلاث جولات على النماذج. الزحمة (5xx) ننتظر بعدها ونعيد
  for (let round = 0; round < 3 && fresh.length < COUNT; round++) {
    let busy = false;
    for (const model of MODELS) {
      if (fresh.length >= COUNT) break;
      try {
        const avoid = [...blocked, ...seenList.slice(-300), ...fresh.map(f => f.ar)];
        const local = new Set(seen);
        const cand = [];
        for (const raw of await call(model, prompt(COUNT - fresh.length + 3, avoid), schema)) {
          const item = clean(raw, local);
          if (item) { local.add(norm(item.ar)); cand.push(item); }
        }
        for (const item of cand.length ? await review(model, cand) : []) {
          if (fresh.length >= COUNT) break;
          seen.add(norm(item.ar));
          fresh.push({ ...item, model });
        }
      } catch (e) {
        busy ||= !!e.busy;
        errors.push(e.message);
        console.log(`::warning::${e.message.replace(/\s+/g, ' ')}`);
      }
    }
    if (fresh.length < COUNT && round < 2) {
      if (!busy && fresh.length) break;
      await new Promise(r => setTimeout(r, WAIT * (round + 1)));
    }
  }
  if (!fresh.length && errors.some(e => /HTTP (429|5\d\d)/.test(e))) {
    console.log('::warning::جيميني مزحوم أو وصلنا الحد. نعوضها الساعة الجاية.');
    return;
  }
  if (!fresh.length) throw new Error('لم يتولد أي اسم. ' + errors.join(' | '));
  const at = new Date().toISOString();
  names.items = [...fresh.map(f => ({ ...f, at })), ...names.items].slice(0, KEEP);
  names.updated = at;
  await save('names.json', names);
  await save('seen.json', [...seenList, ...fresh.map(f => f.ar)]);
  console.log(`أضيف ${fresh.length}: ${fresh.map(f => f.ar).join('، ')}`);
}

if (process.argv[1] && import.meta.url.endsWith('/generate.mjs') && process.argv[1].endsWith('generate.mjs')) {
  main().catch(e => { console.error(`::error::${e.message}`); process.exit(1); });
}
