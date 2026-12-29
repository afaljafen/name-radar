# رادار الأسماء

خمسة أسماء كل ساعة لمشروع مق القهوة، مع رمز بسيط لكل اسم.

## التشغيل

1. **Settings ← Secrets and variables ← Actions ← New repository secret**: الاسم `GEMINI_API_KEY` والقيمة مفتاحك من aistudio.google.com. لا تكتب المفتاح في أي ملف.
2. **Settings ← Pages**: المصدر Deploy from a branch، الفرع `main`، المجلد `/ (root)`.
3. **Actions ← أسماء جديدة ← Run workflow** لأول تشغيل.

## زر "ولّد خمسة الآن"

يحتاج رمز GitHub دقيق الصلاحية: مشروع name-radar فقط، وصلاحية Actions: Read and write. يدخله صاحب الداشبورد في الصفحة، وينحفظ في متصفحه فقط. الجدول كل ساعة ما يتأثر.

## الملفات

- `scripts/generate.mjs`: يطلب الأسماء والرموز من جيميني وينظفها.
- `data/names.json`: آخر 600 اسم تظهر في الداشبورد.
- `data/seen.json`: كل الأسماء السابقة، لمنع التكرار.
- `data/blocked.json`: الأسماء المرفوضة. أضف عليها أي اسم ما تبيه يرجع.

اختياراتك (عجبني، ما يناسب، محجوز) محفوظة في متصفحك فقط.
