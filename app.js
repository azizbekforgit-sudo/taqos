{
/* ============ Taqqos — bitta sahifali ilova ============ */
const D = window.TQ_DATA;
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const som = n => fmt(n) + " so'm";
const mln = n => (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',') + ' mln';
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.append(a); a.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {} a.remove(); return ok;
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- holat ---------- */
const blank = () => ({ source: null, suppliers: [], products: [], invoices: [], letter: '', letterSup: null, replyImg: null });
let ST = blank();
try { const s = JSON.parse(localStorage.getItem('taqqos-v1') || 'null'); if (s && s.products) ST = Object.assign(blank(), s); } catch (e) {}
const save = () => { try { localStorage.setItem('taqqos-v1', JSON.stringify({ ...ST, replyImg: null })); } catch (e) {} };
let pending = [];      // yuklash uchun tanlangan fayllar (saqlanmaydi)
let pendingInv = [];   // nakladnoylar
let runId = 0, runReq = false;

/* ---------- Claude (jonli o'qish) ---------- */
let sample = null;
const sampleReady = (window.claude && claude.use) ? claude.use('sample').then(s => (sample = s)).catch(() => null) : Promise.resolve(null);
const errText = e => ({
  not_granted: "Ruxsat berilmadi. Namuna ma'lumot bilan davom etishingiz mumkin.",
  rate_limited: "Juda ko'p so'rov bo'ldi. Bir daqiqadan keyin qayta urinib ko'ring.",
  image_rejected: "Bu rasmni o'qib bo'lmadi. Boshqa, tiniqroq rasm yuboring.",
  images_unavailable: "Bu yerda rasm yuborib bo'lmaydi. Excel yoki matn yuboring.",
  invalid_json: "Taqqos javobni tushunmadi. Qayta urinib ko'ring.",
  session_expired: "Saytga qaytadan kiring.",
}[e && e.code] || "Nimadir xato ketdi. Qayta urinib ko'ring.");

/* ---------- hisoblar ---------- */
const supById = id => ST.suppliers.find(s => s.id === id) || { id, name: id };
function best(p) {
  let b = null;
  for (const [sid, o] of Object.entries(p.offers)) if (o.price > 0 && (!b || o.price < b.price)) b = { sid, price: o.price };
  return b;
}
function worst(p) { return Math.max(...Object.values(p.offers).map(o => o.price || 0)); }
function overpay() {
  const rows = [];
  for (const inv of ST.invoices) for (const l of inv.lines) {
    const p = ST.products.find(x => x.id === l.pid); if (!p) continue;
    const b = best(p); if (!b || b.price >= l.price) continue;
    rows.push({ p, sup: inv.supplier, qty: l.qty, paid: l.price, bestSid: b.sid, bestPrice: b.price, over: l.qty * (l.price - b.price) });
  }
  const total = rows.reduce((a, r) => a + r.over, 0);
  const by = {};
  for (const r of rows) { by[r.sup] = by[r.sup] || { over: 0, items: new Set() }; by[r.sup].over += r.over; by[r.sup].items.add(r.p.id); }
  const bySup = Object.entries(by).map(([sid, v]) => ({ sid, over: v.over, n: v.items.size })).sort((a, b) => b.over - a.over);
  const top = [...rows].sort((a, b) => b.over - a.over).slice(0, 5);
  return { total, bySup, top, n: ST.invoices.length };
}
function gapItems(sid) {   // shu yetkazib beruvchida qimmatroq bo'lgan tovarlar
  return ST.products.filter(p => p.offers[sid]).map(p => {
    const mine = p.offers[sid].price;
    let other = null;
    for (const [k, o] of Object.entries(p.offers)) if (k !== sid && o.price > 0 && (!other || o.price < other)) other = o.price;
    return { p, mine, other, gap: other ? mine - other : 0 };
  }).filter(x => x.other && x.gap / x.mine >= 0.05).sort((a, b) => b.gap / b.mine - a.gap / a.mine);
}
const currentSup = () => (ST.suppliers.find(s => s.current) || ST.suppliers[0] || {}).id;

/* ---------- kichik qismlar ---------- */
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2200); }
const fmtLabel = { rasm: 'Rasm', excel: 'Excel', telegram: 'Telegram', matn: 'Matn' };
function srcPreview(format, rows, tag) {
  rows = rows.slice(0, 4);
  const t = tag ? `<span class="src-tag">${esc(tag)}</span>` : '';
  if (format === 'excel') return `<div class="src src-excel"><table><tr><td>Наименование</td><td>Цена</td></tr>${rows.map(r => `<tr><td>${esc(r.raw)}</td><td>${fmt(r.price)}</td></tr>`).join('')}</table></div>`;
  if (format === 'telegram') return `<div class="src src-tg">${t}<b>📦 Optom narxlar</b><br>${rows.map(r => esc(r.raw.includes('ming') ? r.raw : r.raw + ' — ' + fmt(r.price))).join('<br>')}</div>`;
  if (format === 'rasm') return `<div class="src src-paper">${rows.map(r => `${esc(r.raw)} - ${fmt(r.price / 1000)}`).join('<br>')}</div>`;
  return `<div class="src">${t}${rows.map(r => esc(r.raw) + ' — ' + fmt(r.price)).join('<br>')}</div>`;
}
const rowsOf = sid => ST.products.filter(p => p.offers[sid]).map(p => p.offers[sid]);
const namunaNote = () => ST.source === 'namuna' ? `<p class="note">Namuna ma'lumot: yetkazib beruvchilar va narxlar o'ylab topilgan, haqiqiy do'kon ro'yxatlari bilan almashtiriladi.</p>` : '';

/* ============ SAHIFALAR ============ */
const V = {};

/* ---------- 1. Bosh sahifa ---------- */
V.bosh = () => {
  const ds = D.suppliers;
  const dp = D.products;
  const S0 = ST; ST = { ...blank(), suppliers: ds, products: dp, invoices: D.invoices };
  const op = overpay(); const letterItems = gapItems('anvar');
  ST = S0;
  const ex = dp.slice(0, 4);
  const mini = `<div class="clean"><table><tr><th>Tovar</th>${ds.slice(0, 3).map(s => `<th>${esc(s.name.split(' ')[0])}</th>`).join('')}</tr>${ex.map(p => {
    const b = Math.min(...ds.slice(0, 3).map(s => p.offers[s.id]?.price || 9e9));
    return `<tr><td>${esc(p.name.replace('Tormoz kolodkasi', 'Kolodka').replace('Tormoz diski', 'Disk').replace(', ', ' '))}</td>${ds.slice(0, 3).map(s => { const o = p.offers[s.id]; return `<td class="${o && o.price === b ? 'best' : ''}">${o ? fmt(o.price) : '—'}</td>`; }).join('')}</tr>`;
  }).join('')}</table></div>`;
  const sampleRows = id => dp.filter(p => p.offers[id]).map(p => p.offers[id]);
  return `
  <section class="hero"><div class="wrap hero-in">
    <div>
      <h1>Yetkazib beruvchilaringizdan kim arzon? 20 soniyada bilib oling.</h1>
      <p class="lead">Narx ro'yxatini rasm, Excel yoki Telegram post holida tashlang. Taqqos hammasini bitta jadvalga yig'adi va qancha ortiqcha to'layotganingizni ko'rsatadi.</p>
      <div class="hero-btns"><a class="btn btn-main" href="#yuklash">Sinab ko'rish</a><a class="btn" href="#qanday">Qanday ishlaydi</a></div>
    </div>
    <div class="mess" aria-label="Tartibsiz ro'yxatlardan toza jadvalga">
      <div class="mess-left">
        ${srcPreview('rasm', sampleRows('sardor').slice(0, 3))}
        ${srcPreview('excel', sampleRows('anvar').slice(0, 3))}
        ${srcPreview('telegram', sampleRows('jasur').slice(0, 2))}
      </div>
      <div class="arrow">→</div>
      <div>${mini}<p class="note" style="color:#2b4a37;margin-top:10px">Yashil: eng arzon narx</p></div>
    </div>
  </div></section>

  <section class="band"><div class="wrap">
    <h2>Pul ko'rinmay ketadi</h2>
    <div class="cards3">
      <div class="card"><h3>Narxlar tartibsiz</h3><p class="muted">Har yetkazib beruvchi narxni o'zicha yuboradi: qog'oz rasmi, ruscha Excel, Telegram post.</p></div>
      <div class="card"><h3>Bir tovar, o'nta nom</h3><p class="muted">«Kolodka old Nexia3» va «Колодки тормозные передние Нексия 3» bir narsa. Buni qo'lda topib chiqish qiyin.</p></div>
      <div class="card"><h3>Hech kim solishtirmaydi</h3><p class="muted">20 ta yetkazib beruvchi va 500 ta tovarni har hafta solishtirishga vaqt yo'q. Ortiqcha to'lov sezilmay qoladi.</p></div>
    </div>
  </div></section>

  <section class="band band-soft" id="qanday"><div class="wrap">
    <h2>Qanday ishlaydi</h2>
    <div class="cards3">
      <div class="card"><div class="stepnum">1</div><h3>Tashlang</h3><p class="muted">Narx ro'yxatlarini yuboring: rasm, Excel yoki Telegram post. Rus va o'zbek tilida bo'laveradi.</p></div>
      <div class="card"><div class="stepnum">2</div><h3>Solishtiring</h3><p class="muted">Taqqos bir xil tovarlarni topadi va har biri kimda eng arzonligini yashil bilan ko'rsatadi.</p></div>
      <div class="card"><div class="stepnum">3</div><h3>Savdolashing</h3><p class="muted">Taqqos hozirgi yetkazib beruvchingizga yumshoq xat yozib beradi: «shu narxga tushira olasizmi?»</p></div>
    </div>
  </div></section>

  <section class="band"><div class="wrap">
    <h2>Ichkarida nima bo'ladi</h2>
    <p class="muted lead2">Taqqos oddiy sayt va sun'iy intellektni birga ishlatadi. Har bir qadamda kim nima qilishi ochiq ko'rsatilgan.</p>
    <div class="flow">
      ${[
        ['Ro\'yxatni o\'qish', 'Sun\'iy intellekt', 'Rasm, Excel yoki Telegram postdan har bir tovarning nomi, kodi va narxini ajratib oladi. «152 ming», «152k» kabi yozuvlarni so\'mga aylantiradi, sarlavha va izohlarni tashlab ketadi.'],
        ['Bir xil tovarlarni bog\'lash', 'Sun\'iy intellekt', '«Колодки торм. пер. Nexia» va «Kolodka old Nexia3» bitta tovar ekanini tushunadi. Original va arzon nusxani (Xitoy, аналог) alohida saqlaydi. Ikkilansa, qatorni belgilab qo\'yadi va siz «ha» yoki «yo\'q» deysiz.'],
        ['Jadval va eng arzon narx', 'Sayt', 'Hamma narxlarni bitta jadvalga qo\'yadi, har tovar bo\'yicha eng arzonini yashil bilan ko\'rsatadi. Qidirish va turkum bo\'yicha saralash bor.'],
        ['Nakladnoyni o\'qish', 'Sun\'iy intellekt', 'O\'tgan oy olgan nakladnoylaringiz rasmidan har bir qatorni o\'qib, jadvaldagi tovarga bog\'laydi.'],
        ['Ortiqcha to\'lovni hisoblash', 'Sayt', 'Siz to\'lagan narx bilan eng arzon narx orasidagi farqni miqdorga ko\'paytirib, oyiga qancha ortiqcha ketayotganini hisoblaydi.'],
        ['Savdolashish xati', 'Sun\'iy intellekt', 'Tanlagan tovarlaringiz bo\'yicha hozirgi yetkazib beruvchingizga Telegram xat yozadi: ohangini (yumshoq, oddiy, qat\'iy) va tilini (o\'zbekcha, ruscha) o\'zingiz tanlaysiz.']
      ].map(([h, who, t], i) => `<div class="frow"><div class="fnum">${i + 1}</div><div><h3>${h} <span class="tag ${who === 'Sayt' ? 'tag-site' : 'tag-ai'}">${who}</span></h3><p class="muted">${t}</p></div></div>`).join('')}
    </div>
    <p class="note">Xatni yuborish va narxni kelishish har doim sizning qo'lingizda: Taqqos hech kimga o'zi xabar yubormaydi.</p>
  </div></section>

  <section class="band band-ink"><div class="wrap split">
    <div>
      <h2>Yetkazib beruvchini almashtirmang. Undan arzonroq oling.</h2>
      <p style="font-size:18px;opacity:.85">Nasiyangiz saqlanadi. Taqqos boshqa joydagi narxni dalil qilib, hozirgi hamkoringizga hurmat bilan xat yozadi. Boshqa yetkazib beruvchilarning nomi xatda chiqmaydi.</p>
    </div>
    <div class="bubble">Assalomu alaykum, Anvar aka! Siz bilan uzoq ishlayapmiz, rahmat.
${letterItems.length} ta tovarni boshqa joyda arzonroq taklif qilishyapti. Masalan, ${esc(letterItems[0].p.name)}: sizda ${fmt(letterItems[0].mine)}, boshqa joyda ${fmt(letterItems[0].other)}.
Sizdan olishni davom ettirmoqchimiz. Shu narxlarga yaqinlashtirib bera olasizmi?</div>
  </div></section>

  <section class="band"><div class="wrap">
    <h2>Misol: namuna do'kon (o'ylab topilgan ma'lumot)</h2>
    <div class="bigs">
      <div><div class="big num">${mln(op.total)} so'm</div><p class="muted">bir oyda ortiqcha to'langan (${op.n} ta nakladnoy bo'yicha)</p></div>
      <div><div class="big num">${dp.length} ta</div><p class="muted">tovar ${ds.length} ta yetkazib beruvchining ro'yxatidan bitta jadvalga yig'ildi</p></div>
      <div><div class="big num">${letterItems.length} ta</div><p class="muted">tovarni asosiy yetkazib beruvchi boshqalardan qimmat sotyapti</p></div>
    </div>
    <p class="muted" style="margin-top:8px">Bu raqamlar haqiqiy emas, namuna ma'lumotdan hisoblangan. Oilaviy avtoehtiyot qismlar do'konimizning haqiqiy raqamlari bilan almashtiriladi.</p>
  </div></section>

  <section class="band"><div class="wrap">
    <h2>Kimlar uchun</h2>
    <div class="cards3">
      <div class="card"><h3>Avtoehtiyot qismlar do'koni</h3><p class="muted">Bir nechta ulgurji yetkazib beruvchidan mol oladigan, har hafta yangi narx ro'yxati keladigan do'konlar. Taqqos aynan shular uchun boshlangan.</p></div>
      <div class="card"><h3>Kichik ulgurji savdo</h3><p class="muted">Bir tovarni 3-4 joydan olish mumkin bo'lgan har qanday savdo: qurilish mollari, maishiy kimyo, oziq-ovqat.</p></div>
      <div class="card"><h3>Xarid bilan shug'ullanuvchi xodim</h3><p class="muted">Kimdan qancha olishni hal qiladigan odam. Excel bilan soatlab o'tirish o'rniga bir necha daqiqada tayyor jadval oladi.</p></div>
    </div>
  </div></section>

  <section class="band band-soft"><div class="wrap">
    <h2>Nimani olasiz</h2>
    <div class="cards3">
      <div class="card"><h3>Bitta toza jadval</h3><p class="muted">Turli formatdagi ro'yxatlar o'rniga hamma narx bir joyda, bir xil nomlar bilan.</p></div>
      <div class="card"><h3>Ortiqcha to'lov raqami</h3><p class="muted">«Qimmatroq olyapman shekilli» emas, aniq summa: qaysi yetkazib beruvchida, qaysi tovarda, qancha.</p></div>
      <div class="card"><h3>Tayyor xat</h3><p class="muted">Hamkoringiz bilan munosabatni buzmasdan narx tushirishni so'raydigan xat. Nusxalab, Telegramga tashlaysiz.</p></div>
      <div class="card"><h3>Vaqt</h3><p class="muted">Ro'yxatlarni qo'lda solishtirishga ketadigan soatlar o'rniga bir necha daqiqa.</p></div>
      <div class="card"><h3>Nasiya saqlanadi</h3><p class="muted">Yetkazib beruvchini almashtirish shart emas. Undan arzonroq olish maqsad.</p></div>
      <div class="card"><h3>Hech narsa o'rnatmaysiz</h3><p class="muted">Brauzerda ochiladi: telefonda ham, kompyuterda ham.</p></div>
    </div>
  </div></section>

  <section class="band band-soft"><div class="wrap">
    <h2>Ma'lumotingiz faqat sizniki</h2>
    <p class="muted" style="max-width:46em;font-size:17px">Narxlaringizni boshqa hech kim ko'rmaydi. Viloyat narxlariga faqat roziligingiz bilan qo'shiladi: nomingiz chiqmaydi, narx kamida 5 do'konda bo'lsagina ko'rsatiladi.</p>
  </div></section>

  <section class="band" id="narx"><div class="wrap">
    <h2>Necha pul turadi</h2>
    <div class="price-cards">
      <div class="card hl"><h3>Boshlash — 0 so'm</h3><p>Boshida bepul. Taqqos sizga to'lovdan kamida 5 barobar ko'p pul tejab bergandan keyingina to'laysiz.</p></div>
      <div class="card"><h3>Do'kon — 79 000 so'm / oy</h3><p class="muted">Cheksiz ro'yxat, savdolashish xatlari, har oy hisobot.</p></div>
    </div>
    <div class="actions"><a class="btn btn-main" href="#yuklash">Sinab ko'rish</a></div>
  </div></section>

  <section class="band band-soft" id="savollar"><div class="wrap">
    <h2>Ko'p so'raladigan savollar</h2>
    <div class="faq">
      ${[
        ['Qanday formatdagi ro\'yxatni yuklasam bo\'ladi?', 'Rasm (JPG, PNG), Excel (XLSX, XLS), CSV yoki oddiy matn. Telegram postni nusxalab, matn maydoniga qo\'yish mumkin. Rus va o\'zbek tilida, qisqartma va xatolar bilan bo\'lsa ham o\'qiydi.'],
        ['Sun\'iy intellekt xato qilsa-chi?', 'Ikkilangan joylarni Taqqos belgilab qo\'yadi. Jadvalda «Nega bir tovar?» tugmasini bosib, sababini ko\'rasiz va «To\'g\'ri» yoki «Bu boshqa tovar» deysiz. Narxlarni xatga qo\'yishdan oldin ko\'zdan kechirib chiqing.'],
        ['Yetkazib beruvchim boshqalarning nomini bilib qoladimi?', 'Yo\'q. Xatda «boshqa joyda» deb yoziladi, boshqa yetkazib beruvchilarning nomi chiqmaydi.'],
        ['Xatni Taqqos o\'zi yuboradimi?', 'Yo\'q. Xat tayyor bo\'ladi, siz uni o\'qib, kerak bo\'lsa tuzatib, o\'zingiz yuborasiz.'],
        ['Narxlarimni kim ko\'radi?', 'Faqat siz. Viloyat narxlariga faqat roziligingiz bilan, nomingizsiz qo\'shiladi va narx kamida 5 do\'konda bo\'lsagina ko\'rsatiladi.'],
        ['Hozir nimani sinab ko\'rsam bo\'ladi?', '«Namuna ro\'yxatlar bilan sinash» tugmasi o\'ylab topilgan 5 ta yetkazib beruvchi bilan butun yo\'lni ko\'rsatadi: jadval, ortiqcha to\'lov va xat. O\'z faylingizni o\'qitish sun\'iy intellekt ulangan sahifada ishlaydi.'],
        ['Telegram bot bo\'ladimi?', 'Ha, rejada bor: ro\'yxatni to\'g\'ridan-to\'g\'ri botga tashlash mumkin bo\'ladi.']
      ].map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
    </div>
  </div></section>`;
};

/* ---------- 2. Ro'yxat yuklash ---------- */
V.yuklash = () => `
  <section class="page"><div class="wrap">
    <div class="page-head"><div><h1>Narx ro'yxatlarini tashlang</h1><p>Qog'oz ro'yxat rasmi, Excel fayl yoki Telegram postdan nusxa. Rus va o'zbek tilida bo'laveradi.</p></div></div>
    <div class="demo-box" style="margin-bottom:20px">
      <h3>Birinchi marta? Tayyor namuna bilan ko'ring</h3>
      <p style="opacity:.85">5 ta yetkazib beruvchining ro'yxati: 2 ta qog'oz rasmi, 2 ta Excel, 1 ta Telegram post.</p>
      <button class="btn" id="b-namuna">Namuna ro'yxatlar bilan sinash</button>
    </div>
    <div class="up-grid">
      <div>
        <label class="drop" id="drop" for="fin">
          <div style="font-size:34px">⬆</div>
          <b>Fayllarni shu yerga tashlang yoki tanlang</b>
          <div class="icons"><span class="chip">Rasm</span><span class="chip">Excel</span><span class="chip">Telegram</span></div>
        </label>
        <input type="file" id="fin" multiple accept="image/jpeg,image/png,image/webp,.xlsx,.xls,.csv,.txt" hidden>
      </div>
      <div>
        <label class="lbl" for="paste">Yoki Telegram postni shu yerga joylang</label>
        <textarea id="paste" placeholder="Masalan:&#10;Kolodka old Nexia3 — 152 ming&#10;Moy filtr Kobalt — 38 ming"></textarea>
        <button class="btn btn-sm" id="b-paste" style="margin-top:8px">Matnni qo'shish</button>
      </div>
    </div>
    <div class="files" id="files"></div>
    <div id="up-err"></div>
    <div class="actions">
      <button class="btn btn-main" id="b-go" ${pending.length ? '' : 'disabled'}>Taqqoslash</button>
      <span class="muted" id="go-hint">${pending.length ? pending.length + ' ta ro\'yxat tayyor' : 'Hali ro\'yxat yo\'q'}</span>
    </div>
  </div></section>`;

function fileKind(f) {
  if (f.text != null) return 'telegram';
  if (/^image\//.test(f.file.type)) return 'rasm';
  if (/\.(xlsx|xls)$/i.test(f.file.name)) return 'excel';
  if (/\.(csv|txt)$/i.test(f.file.name)) return 'matn';
  return null;
}
function drawFiles() {
  const box = $('#files'); if (!box) return;
  box.innerHTML = pending.map((f, i) => `
    <div class="file ${f.err ? 'err' : ''}">
      <div class="ficon">${esc(fmtLabel[f.kind] || '?')}</div>
      <div><div style="font-size:13px" class="muted">${esc(f.label)}</div>
        <input type="text" id="sup-${i}" data-i="${i}" value="${esc(f.sup)}" placeholder="Kimdan? (yetkazib beruvchi nomi)" aria-label="Yetkazib beruvchi nomi">
        ${f.err ? `<div style="color:var(--bad-ink);font-size:14px;margin-top:4px">${esc(f.err)}</div>` : ''}</div>
      <button class="btn btn-sm" data-del="${i}" aria-label="O'chirish">✕</button>
    </div>`).join('');
  const ok = pending.filter(f => !f.err).length;
  $('#b-go').disabled = !ok;
  $('#go-hint').textContent = ok ? ok + " ta ro'yxat tayyor" : "Hali ro'yxat yo'q";
}
function addFiles(list) {
  for (const file of list) {
    const f = { file, label: file.name, sup: '' };
    f.kind = fileKind(f);
    if (!f.kind) f.err = "Bu fayl turini o'qiy olmadik. Rasm, Excel yoki matn yuboring.";
    else if (file.size > 10 * 1024 * 1024) f.err = 'Fayl 10 MB dan katta.';
    pending.push(f);
  }
  drawFiles();
}
function bindYuklash() {
  const drop = $('#drop'), fin = $('#fin');
  fin.onchange = () => { addFiles(fin.files); fin.value = ''; };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  $('#b-paste').onclick = () => {
    const t = $('#paste').value.trim(); if (!t) return;
    pending.push({ text: t, kind: 'telegram', label: 'Telegram post (' + t.split('\n').length + ' qator)', sup: '' });
    $('#paste').value = ''; drawFiles();
  };
  $('#files').oninput = e => { const i = e.target.dataset.i; if (i != null) pending[i].sup = e.target.value; };
  $('#files').onclick = e => { const i = e.target.closest('[data-del]')?.dataset.del; if (i != null) { pending.splice(i, 1); drawFiles(); } };
  $('#b-namuna').onclick = () => { runReq = true; filt = { q: '', mode: 'all', cat: '' }; ST = { ...blank(), source: 'namuna', suppliers: D.suppliers, products: [], invoices: [] }; save(); go('oqish'); };
  $('#b-go').onclick = async () => {
    await sampleReady;
    if (!sample) { $('#up-err').innerHTML = `<div class="err-box">Bu sahifada hozircha o'z faylingizni o'qib bo'lmaydi. «Namuna ro'yxatlar bilan sinash» tugmasini bosing.</div>`; return; }
    runReq = true; filt = { q: '', mode: 'all', cat: '' };
    ST = { ...blank(), source: 'jonli' };
    go('oqish');
  };
  drawFiles();
}

/* ---------- 3. O'qish jarayoni ---------- */
V.oqish = () => `
  <section class="page"><div class="wrap">
    <div class="page-head"><div><h1 id="oq-h">Ro'yxatlar o'qilmoqda...</h1><p>Taqqos har bir ro'yxatni o'qiydi va bir xil tovarlarni bir-biriga bog'laydi.</p></div></div>
    <div class="proc" id="proc"></div>
    <div class="counter num" id="counter"></div>
    <div id="oq-end"></div>
  </div></section>`;

async function runNamuna() {
  const run = runId = runId + 1;
  const alive = () => runId === run && location.hash === '#oqish';
  const proc = $('#proc');
  const sups = D.suppliers;
  proc.innerHTML = sups.map((s, i) => `
    <div class="prow" id="pr-${i}">
      <div>${srcPreview(s.format, D.products.filter(p => p.offers[s.id]).map(p => p.offers[s.id]))}</div>
      <div><b>${esc(s.name)}</b> <span class="muted">· ${esc(fmtLabel[s.format])} · ${esc(s.file)}</span><div class="extract" id="ex-${i}"></div></div>
      <div id="st-${i}"><span class="chip">Navbatda</span></div>
    </div>`).join('');
  let total = 0;
  for (let i = 0; i < sups.length; i++) {
    if (!alive()) return;
    const s = sups[i];
    $('#st-' + i).innerHTML = `<span class="spin"></span> O'qilmoqda...`;
    await sleep(900);
    if (!alive()) return;
    const items = D.products.filter(p => p.offers[s.id]);
    $('#ex-' + i).innerHTML = items.slice(0, 3).map(p => `<div><span>${esc(p.name)}</span><b class="num">${fmt(p.offers[s.id].price)}</b></div>`).join('');
    total += items.length;
    $('#st-' + i).innerHTML = `<span class="chip ok">✓ ${items.length} ta tovar</span>`;
    $('#counter').textContent = `${total} ta qator o'qildi`;
  }
  $('#counter').innerHTML = `<span class="spin"></span> Bir xil tovarlar bog'lanmoqda...`;
  await sleep(1200);
  if (!alive()) return;
  ST.suppliers = structuredClone(D.suppliers); ST.source = 'namuna'; ST.products = structuredClone(D.products); save();
  const multi = D.products.filter(p => Object.keys(p.offers).length > 1).length;
  $('#oq-h').textContent = "Ro'yxatlar o'qildi";
  $('#counter').textContent = `${D.products.length} ta tovar topildi · ${multi} tasi bir necha yetkazib beruvchida bor`;
  $('#oq-end').innerHTML = `<div class="actions"><a class="btn btn-main" href="#jadval">Jadvalni ko'rish</a></div>${namunaNote()}`;
}

const EXTRACT = `Sen O'zbekistondagi do'kon egasiga yordam beryapsan. Senga ulgurji yetkazib beruvchining narx ro'yxati berildi (rasm, Excel jadvali yoki Telegram post). Unda ruscha, o'zbekcha, qisqartma va xatolar bo'lishi mumkin.
Har bir tovarni ajratib ol. Faqat shu JSON'ni qaytar:
{"supplier": "ro'yxatda yetkazib beruvchi nomi yozilgan bo'lsa shu nom, bo'lmasa null", "items": [{"name": "tovar nomi aynan ro'yxatda qanday yozilgan bo'lsa", "code": "zavod kodi yoki artikul, bo'lmasa null", "price": 152000}]}
Qoidalar: narx so'mda butun son. "152 ming", "152k", "152" (minglar ustunida) kabi yozuvlarni so'mga aylantir (152000). Narxi yo'q yoki dollarda bo'lgan qatorlarni tashlab ket. Sarlavha va izoh qatorlarini tashlab ket. Ko'pi bilan 150 ta tovar.`;

async function readOne(f) {
  if (f.kind === 'rasm') return sample.json(EXTRACT + '\n\nRo\'yxat rasmda.', { images: [f.file] });
  let text = f.text;
  if (f.kind === 'excel') {
    for (let i = 0; i < 50 && !window.XLSX; i++) await sleep(100);
    if (!window.XLSX) throw { code: 'xlsx' };
    const wb = XLSX.read(await f.file.arrayBuffer());
    text = wb.SheetNames.slice(0, 3).map(n => XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })).join('\n');
  } else if (f.kind === 'matn') text = await f.file.text();
  return sample.json(EXTRACT + '\n\nRo\'yxat:\n' + String(text).slice(0, 30000));
}

const MATCH = `Sen do'kon egasiga turli yetkazib beruvchilarning narx ro'yxatlarini solishtirishda yordam beryapsan. Pastda barcha qatorlar: "raqam | yetkazib beruvchi | asl nomi | kodi | narxi".
Bir xil tovarlarni bitta guruhga yig'. Bir guruh = aynan bir xil tovar (bir xil qism, bir xil mashina, bir xil tomon: old/orqa, chap/o'ng, bir xil hajm). Original va arzon nusxa (Xitoy, аналог, КНР) alohida guruh bo'ladi. Har bir qator aynan bitta guruhga kirsin; yolg'iz qator ham alohida guruh bo'ladi.
Faqat shu JSON'ni qaytar:
{"groups":[{"name":"toza o'zbekcha nom, masalan: Tormoz kolodkasi, old — Nexia 3","cat":"Tormoz | Filtr | Elektr | Dvigatel | Yurish qismi | Moy | Kuzov | Boshqa","kind":"original yoki nusxa","code":"kodi yoki null","sure":true,"reason":"nega bir tovar deb hisobladingiz, oddiy o'zbek tilida bitta qisqa gap, texnik so'zsiz","items":[0,5,9]}]}
sure=false qo'y, agar ikkilansang (kodi yo'q, nomi faqat o'xshash, narxi juda farq qiladi).`;

async function runJonli() {
  const run = runId = runId + 1;
  const alive = () => runId === run && location.hash === '#oqish';
  const files = pending.filter(f => !f.err);
  const proc = $('#proc');
  proc.innerHTML = files.map((f, i) => `
    <div class="prow">
      <div><div class="src">${f.kind === 'rasm' ? `<img alt="" id="th-${i}" style="width:100%;max-height:140px;object-fit:cover;border-radius:6px">` : esc(f.label)}</div></div>
      <div><b id="nm-${i}">${esc(f.sup || 'Yetkazib beruvchi ' + (i + 1))}</b> <span class="muted">· ${esc(fmtLabel[f.kind])}</span><div class="extract" id="ex-${i}"></div></div>
      <div id="st-${i}"><span class="chip">Navbatda</span></div>
    </div>`).join('');
  files.forEach((f, i) => { if (f.kind === 'rasm') $('#th-' + i).src = URL.createObjectURL(f.file); });
  const suppliers = [], lines = [];
  let total = 0;
  const one = async i => {
    const f = files[i];
    $('#st-' + i).innerHTML = `<span class="spin"></span> O'qilmoqda...`;
    try {
      const r = await readOne(f);
      if (!alive()) return;
      const items = (r && Array.isArray(r.items) ? r.items : []).filter(x => x && x.name && Number(x.price) > 0);
      if (!items.length) throw { code: 'empty' };
      const name = f.sup || r.supplier || 'Yetkazib beruvchi ' + (i + 1);
      const sid = 's' + i;
      suppliers[i] = { id: sid, name: String(name).slice(0, 40), format: f.kind, file: f.label, nasiya: '—', yetkazish: '—', min: '—', current: i === 0 };
      for (const it of items) lines.push({ sid, raw: String(it.name).slice(0, 120), code: it.code ? String(it.code).slice(0, 30) : null, price: Math.round(Number(it.price)) });
      $('#nm-' + i).textContent = suppliers[i].name;
      $('#ex-' + i).innerHTML = items.slice(0, 3).map(x => `<div><span>${esc(x.name)}</span><b class="num">${fmt(x.price)}</b></div>`).join('');
      $('#st-' + i).innerHTML = `<span class="chip ok">✓ ${items.length} ta tovar</span>`;
      total += items.length; $('#counter').textContent = `${total} ta qator o'qildi`;
    } catch (e) {
      $('#st-' + i).innerHTML = `<span class="chip bad">✕ O'qib bo'lmadi</span>`;
      $('#ex-' + i).innerHTML = `<div style="color:var(--bad-ink)">${esc(e.code === 'empty' ? "Bu ro'yxatdan narx topilmadi. Rasm xira bo'lishi mumkin." : e.code === 'xlsx' ? "Excel o'quvchi yuklanmadi. Internetni tekshiring." : errText(e))}</div>`;
    }
  };
  // ikkitadan parallel
  let next = 0;
  await Promise.all([0, 1].map(async () => { while (next < files.length) await one(next++); }));
  if (!alive()) return;
  const sups = suppliers.filter(Boolean);
  if (!sups.length) { $('#oq-h').textContent = "Ro'yxatlarni o'qib bo'lmadi"; $('#oq-end').innerHTML = `<div class="actions"><a class="btn btn-main" href="#yuklash">Qayta yuklash</a></div>`; return; }
  $('#counter').innerHTML = `<span class="spin"></span> Bir xil tovarlar bog'lanmoqda...`;
  let groups;
  try {
    const list = lines.map((l, i) => `${i} | ${supName(sups, l.sid)} | ${l.raw} | ${l.code || '-'} | ${l.price}`).join('\n');
    const r = await sample.json(MATCH + '\n\n' + list.slice(0, 200000));
    if (!alive()) return;
    groups = r && Array.isArray(r.groups) ? r.groups : null;
    if (!groups) throw { code: 'invalid_json' };
  } catch (e) {
    $('#counter').innerHTML = `<div class="err-box">${esc(errText(e))}</div>`;
    $('#oq-end').innerHTML = `<div class="actions"><button class="btn btn-main" id="b-retry">Qayta urinish</button></div>`;
    $('#b-retry').onclick = () => { runReq = true; go('oqish', true); };
    return;
  }
  const used = new Set(), products = [];
  groups.forEach((g, gi) => {
    const offers = {};
    for (const idx of (Array.isArray(g.items) ? g.items : []).map(Number)) {
      const l = lines[idx]; if (!l || used.has(idx)) continue; used.add(idx);
      if (!offers[l.sid] || l.price < offers[l.sid].price) offers[l.sid] = { raw: l.raw, price: l.price };
    }
    if (Object.keys(offers).length) products.push({ id: 'g' + gi, name: String(g.name || '').slice(0, 90) || Object.values(offers)[0].raw, cat: String(g.cat || 'Boshqa'), kind: g.kind === 'nusxa' ? 'nusxa' : 'original', code: g.code || '', sure: g.sure !== false, reason: String(g.reason || ''), offers });
  });
  lines.forEach((l, idx) => { if (!used.has(idx)) products.push({ id: 'u' + idx, name: l.raw, cat: 'Boshqa', kind: 'original', code: l.code || '', sure: true, reason: 'Faqat bitta ro\'yxatda bor.', offers: { [l.sid]: { raw: l.raw, price: l.price } } }); });
  ST.suppliers = sups; ST.products = products; save();
  const multi = products.filter(p => Object.keys(p.offers).length > 1).length;
  $('#oq-h').textContent = "Ro'yxatlar o'qildi";
  $('#counter').textContent = `${products.length} ta tovar topildi · ${multi} tasi bir necha yetkazib beruvchida bor`;
  $('#oq-end').innerHTML = `<div class="actions"><a class="btn btn-main" href="#jadval">Jadvalni ko'rish</a></div>`;
}
const supName = (sups, sid) => (sups.find(s => s.id === sid) || {}).name || sid;

/* ---------- 4. Taqqos jadvali ---------- */
let filt = { q: '', mode: 'all', cat: '' };
V.jadval = () => {
  if (!ST.products.length) return emptyPage("Hali ro'yxat yo'q", "Narx ro'yxatlarini tashlang, Taqqos ularni shu yerda bitta jadvalga yig'adi.", '#yuklash', "Ro'yxat yuklash");
  const counts = {};
  for (const p of ST.products) { const b = best(p); if (b && Object.keys(p.offers).length > 1) counts[b.sid] = (counts[b.sid] || 0) + 1; }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const unsure = ST.products.filter(p => !p.sure).length;
  const cats = [...new Set(ST.products.map(p => p.cat))];
  if (filt.cat && !cats.includes(filt.cat)) filt.cat = '';
  return `
  <section class="page"><div class="wrap">
    <div class="page-head"><div><h1>Kim arzon?</h1><p>Har qatorda eng arzon narx yashil. Qatorni bossangiz, Taqqos nega bularni bir tovar deb bilganini ko'rasiz.</p></div>
      <a class="btn btn-main" href="#tejash">Ortiqcha to'lovni hisoblash</a></div>
    <div class="sum">
      <div class="card"><div class="muted">Tovarlar</div><div class="v num">${ST.products.length}</div></div>
      <div class="card"><div class="muted">Yetkazib beruvchilar</div><div class="v num">${ST.suppliers.length}</div></div>
      <div class="card"><div class="muted">Ko'p tovarni eng arzon beradi</div><div class="v" style="font-size:22px">${top ? esc(supById(top[0]).name) : '—'}</div></div>
      <div class="card ${unsure ? 'warn' : ''}"><div>Tekshirib ko'ring</div><div class="v num">${unsure}</div></div>
    </div>
    <div class="tools">
      <input type="text" id="q" placeholder="Tovar nomi yoki kodi..." value="${esc(filt.q)}" aria-label="Qidirish">
      <div class="seg" id="seg">
        <button data-m="all" class="${filt.mode === 'all' ? 'on' : ''}">Hammasi</button>
        <button data-m="gap" class="${filt.mode === 'gap' ? 'on' : ''}">Narxi ko'p farq qiladi</button>
        <button data-m="unsure" class="${filt.mode === 'unsure' ? 'on' : ''}">Tekshirib ko'ring</button>
      </div>
      <select id="cat" aria-label="Turkum"><option value="">Hamma turkum</option>${cats.map(c => `<option ${filt.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <button class="btn btn-sm" id="b-copy" style="margin-left:auto">Jadvalni nusxalash</button>
    </div>
    <div class="tblwrap scroll"><table class="tbl" id="tbl"></table></div>
    <div class="mcards" id="mcards"></div>
    ${namunaNote()}
  </div></section>`;
};
function filtered() {
  const q = filt.q.toLowerCase();
  return ST.products.filter(p => {
    if (filt.cat && p.cat !== filt.cat) return false;
    if (filt.mode === 'unsure' && p.sure) return false;
    if (filt.mode === 'gap') { const b = best(p); if (!b || Object.keys(p.offers).length < 2 || (worst(p) - b.price) / worst(p) < 0.1) return false; }
    if (q && !(p.name + ' ' + p.code + ' ' + Object.values(p.offers).map(o => o.raw).join(' ')).toLowerCase().includes(q)) return false;
    return true;
  });
}
function drawTable() {
  const rows = filtered(), sups = ST.suppliers;
  const head = `<tr><th>Tovar</th><th>Kodi</th><th>Turi</th>${sups.map(s => `<th class="p ${s.current ? 'cur' : ''}">${esc(s.name)}${s.current ? '<small><b>Hozir shundan olasiz</b></small>' : ''}<small title="${esc('Yetkazish: ' + s.yetkazish + ' · Eng kam buyurtma: ' + s.min)}">Nasiya: ${esc(s.nasiya)}</small></th>`).join('')}<th class="p">Eng qimmati bilan farqi</th></tr>`;
  const body = rows.map(p => {
    const b = best(p), n = Object.keys(p.offers).length, diff = n > 1 ? worst(p) - b.price : 0;
    return `<tr class="row ${p.sure ? '' : 'unsure'}" data-id="${esc(p.id)}" tabindex="0">
      <td><div class="pname">${esc(p.name)}</div><div class="psub">${p.sure ? `${n} ta ro'yxatda` : '⚠ Tekshirib ko\'ring'}</div></td>
      <td class="num">${esc(p.code && !/^[A-Z]+[-0-9]*$/.test(p.code) || /\d{6,}/.test(p.code) ? p.code : '—')}</td>
      <td>${p.kind === 'nusxa' ? '<span class="chip warn">Arzon nusxa</span>' : '<span class="chip">Original</span>'}</td>
      ${sups.map(s => { const o = p.offers[s.id]; return `<td class="p ${o && n > 1 && o.price === b.price ? 'best' : ''} ${s.current ? 'cur' : ''}">${o ? fmt(o.price) : '—'}</td>`; }).join('')}
      <td class="p">${diff ? fmt(diff) + " so'm" : '—'}</td></tr>`;
  }).join('');
  $('#tbl').innerHTML = `<thead>${head}</thead><tbody>${body || `<tr><td colspan="${sups.length + 4}" class="muted" style="padding:30px">Bu so'rov bo'yicha tovar topilmadi.</td></tr>`}</tbody>`;
  $('#mcards').innerHTML = rows.map(p => {
    const b = best(p);
    return `<div class="mcard ${p.sure ? '' : 'unsure'}"><div class="pname">${esc(p.name)}</div>
      <div style="margin-top:6px">Eng arzon: <b class="num" style="background:var(--mint);color:var(--mint-ink);padding:2px 6px;border-radius:6px">${som(b.price)}</b> — ${esc(supById(b.sid).name)}</div>
      <details><summary>Barcha narxlar (${Object.keys(p.offers).length})</summary>${Object.entries(p.offers).map(([sid, o]) => `<div class="num">${esc(supById(sid).name)}: ${som(o.price)}</div>`).join('')}</details>
      <button class="link" data-id="${esc(p.id)}" style="margin-top:6px;font-size:14px">Nega bir tovar?</button></div>`;
  }).join('') || `<p class="muted">Bu so'rov bo'yicha tovar topilmadi.</p>`;
}
function bindJadval() {
  if (!ST.products.length) return;
  drawTable();
  $('#q').oninput = e => { filt.q = e.target.value; drawTable(); };
  $('#cat').onchange = e => { filt.cat = e.target.value; drawTable(); };
  $('#seg').onclick = e => { const m = e.target.dataset.m; if (!m) return; filt.mode = m; [...$('#seg').children].forEach(b => b.classList.toggle('on', b.dataset.m === m)); drawTable(); };
  const open = e => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) panel(id); };
  $('#tbl').onclick = open; $('#mcards').onclick = open;
  $('#tbl').onkeydown = e => { if (e.key === 'Enter') open(e); };
  $('#b-copy').onclick = async () => {
    const t = ['Tovar\t' + ST.suppliers.map(s => s.name).join('\t'), ...ST.products.map(p => p.name + '\t' + ST.suppliers.map(s => p.offers[s.id]?.price || '').join('\t'))].join('\n');
    toast(await copyText(t) ? "✓ Jadval nusxalandi. Excel'ga qo'yishingiz mumkin" : "Nusxalab bo'lmadi");
  };
}

/* ---------- 5. Moslik paneli ---------- */
function panel(id) {
  const p = ST.products.find(x => x.id === id); if (!p) return;
  const b = best(p);
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="panel-bg"></div><aside class="panel" role="dialog" aria-modal="true" aria-label="Tovar tafsiloti">
    <button class="x" aria-label="Yopish">✕</button>
    <div class="muted">${esc(p.cat)} · ${p.kind === 'nusxa' ? 'Arzon nusxa' : 'Original'}</div>
    <h2 style="font-size:26px;margin-top:6px;padding-right:40px">${esc(p.name)}</h2>
    <div class="verdict ${p.sure ? 'ok' : 'warn'}">${p.sure ? '✓ Aniq bir xil tovar' : "⚠ Bir xil bo'lishi mumkin, tekshiring"}</div>
    <p>${esc(p.reason)}</p>
    <h3 style="margin-top:20px">Ro'yxatlarda qanday yozilgan</h3>
    <div class="rawlist">${Object.entries(p.offers).map(([sid, o]) => `<div class="raw"><div class="who">${esc(supById(sid).name)}</div><b class="num" style="${o.price === b.price && Object.keys(p.offers).length > 1 ? 'background:var(--mint);color:var(--mint-ink);padding:0 6px;border-radius:6px' : ''}">${som(o.price)}</b><div class="t">${esc(o.raw)}</div></div>`).join('')}</div>
    <div class="actions"><button class="btn btn-mint" id="b-yes">✓ To'g'ri, bir tovar</button><button class="btn" id="b-no">✕ Bu boshqa tovar</button></div>
    <p class="note" style="margin-top:10px">Taqqos javobingizni eslab qoladi.</p></aside>`;
  document.body.append(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', k); };
  const k = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', k);
  wrap.querySelector('.panel-bg').onclick = close; wrap.querySelector('.x').onclick = close;
  wrap.querySelector('.x').focus();
  $('#b-yes', wrap).onclick = () => { p.sure = true; save(); close(); drawTable(); toast('✓ Saqlandi'); };
  $('#b-no', wrap).onclick = () => {
    const ids = Object.keys(p.offers); if (ids.length < 2) { close(); return; }
    const i = ST.products.indexOf(p);
    const keep = ids.includes(currentSup()) ? currentSup() : ids[0];
    const parts = ids.map((sid, j) => ({ ...p, id: sid === keep ? p.id : p.id + '-' + j, sure: true, reason: "Siz alohida tovar deb belgiladingiz.", name: j ? p.offers[sid].raw : p.name, offers: { [sid]: p.offers[sid] } }));
    ST.products.splice(i, 1, ...parts); save(); close(); drawTable(); toast("✓ Alohida tovarlarga ajratildi");
  };
}

/* ---------- 6. Ortiqcha to'lov ---------- */
V.tejash = () => {
  if (!ST.products.length) return emptyPage("Avval narx ro'yxatlarini yuklang", "Ortiqcha to'lovni hisoblash uchun Taqqos narxlarni bilishi kerak.", '#yuklash', "Ro'yxat yuklash");
  if (ST.invoices.length) return tejashResult();
  return `
  <section class="page"><div class="wrap" style="max-width:860px">
    <h1>O'tgan oy qancha ortiqcha to'ladingiz?</h1>
    <p class="muted" style="font-size:18px">Yetkazib beruvchilardan olgan nakladnoylaringizni tashlang. Telefonda tushirilgan rasm ham bo'ladi.</p>
    ${ST.source === 'namuna' ? `<div class="demo-box" style="margin:20px 0"><h3>Namuna nakladnoylar</h3><p style="opacity:.85">O'tgan oyning ${D.invoices.length} ta nakladnoyi (namuna do'kon).</p><button class="btn" id="b-inv-namuna">Namuna nakladnoylar bilan hisoblash</button></div>` : ''}
    <label class="drop" for="iin" id="idrop"><div style="font-size:34px">🧾</div><b>Nakladnoy rasmlarini shu yerga tashlang yoki tanlang</b><div class="muted" style="font-size:14px;margin-top:6px">JPG yoki PNG</div></label>
    <input type="file" id="iin" multiple accept="image/jpeg,image/png,image/webp" hidden>
    <div class="files" id="ifiles"></div>
    <div id="inv-msg"></div>
    <div class="actions"><button class="btn btn-main" id="b-inv" disabled>Hisoblash</button></div>
  </div></section>`;
};
function tejashResult() {
  const o = overpay();
  if (!o.total) return `<section class="page"><div class="wrap" style="max-width:860px"><h1>Ortiqcha to'lov topilmadi</h1><p class="muted">Nakladnoydagi tovarlarni jadvaldan topa olmadik yoki siz eng arzon narxda olgansiz. Avval shu yetkazib beruvchining narx ro'yxatini yuklang.</p><div class="actions"><button class="btn" id="b-inv-reset">Boshqa nakladnoy yuklash</button></div></div></section>`;
  const max = o.bySup[0].over;
  const target = o.bySup[0].sid;
  return `
  <section class="page"><div class="wrap">
    <div class="wow">
      <div class="big num">${som(o.total)}</div>
      <h2 style="margin-top:12px">o'tgan oy ortiqcha to'langan</h2>
      <p style="margin:0;font-size:17px">${o.n} ta nakladnoy bo'yicha. Xuddi shu tovarlarni boshqa yetkazib beruvchilaringiz arzonroq berayotgan edi.</p>
    </div>
    <div class="split" style="align-items:start">
      <div>
        <h3>Kimga ortiqcha to'landi</h3>
        <div class="bars">${o.bySup.map(s => `<div class="bar"><span>${esc(supById(s.sid).name)}</span><div class="bar-track" title="${esc(som(s.over))}"><div class="bar-fill" style="width:${Math.max(2, s.over / max * 100)}%"></div></div><b class="num">${som(s.over)}</b></div><div class="note" style="margin-top:-8px">${s.n} ta tovar bo'yicha</div>`).join('')}</div>
      </div>
      <div>
        <h3>Eng ko'p ortiqcha to'langan 5 ta xarid</h3>
        <div class="scroll"><table class="tbl"><thead><tr><th>Tovar</th><th class="p">Siz to'lagan</th><th class="p">Eng arzon narx</th><th class="p">Ortiqcha to'langan</th></tr></thead><tbody>
        ${o.top.map(r => `<tr><td><div class="pname">${esc(r.p.name)}</div><div class="psub">${r.qty} dona · ${esc(supById(r.sup).name)}dan olingan · arzoni ${esc(supById(r.bestSid).name)}da</div></td><td class="p">${fmt(r.paid)}</td><td class="p">${fmt(r.bestPrice)}</td><td class="p" style="color:var(--bad-ink);font-weight:700">${fmt(r.over)}</td></tr>`).join('')}
        </tbody></table></div>
      </div>
    </div>
    <div class="actions" style="margin-top:32px"><a class="btn btn-main" href="#xat" data-sup="${esc(target)}" id="b-to-xat">${esc(supById(target).name)}ga savdolashish xati yozish</a><button class="btn" id="b-inv-reset">Boshqa nakladnoy yuklash</button></div>
    ${namunaNote()}
  </div></section>`;
}
const INVOICE = `Sen do'kon egasiga yordam beryapsan. Rasmda yetkazib beruvchidan olingan nakladnoy (faktura). Har bir qatorni ajratib, do'kon jadvalidagi tovarga bog'la.
Do'kon jadvali ("id | tovar | kodi"):
{P}
Yetkazib beruvchilar ("id | nomi"):
{S}
Faqat shu JSON'ni qaytar: {"supplier":"yetkazib beruvchi id'si yoki null","lines":[{"pid":"jadvaldagi id yoki null","name":"nakladnoydagi nomi","qty":4,"price":152000}]}
price — bitta donaning narxi so'mda, butun son.`;
function bindTejash() {
  const reset = $('#b-inv-reset'); if (reset) reset.onclick = () => { ST.invoices = []; save(); render(); };
  const toX = $('#b-to-xat'); if (toX) toX.onclick = () => { ST.letterSup = toX.dataset.sup; ST.letter = ''; save(); };
  const bn = $('#b-inv-namuna');
  if (bn) bn.onclick = async () => {
    $('#inv-msg').innerHTML = `<div class="info-box"><span class="spin"></span> ${D.invoices.length} ta nakladnoy o'qilmoqda...</div>`;
    await sleep(1600); if (location.hash !== '#tejash') return; ST.invoices = structuredClone(D.invoices); save(); render();
  };
  const iin = $('#iin'); if (!iin) return;
  const draw = () => { $('#ifiles').innerHTML = pendingInv.map(f => `<div class="file"><div class="ficon">Rasm</div><div>${esc(f.name)}</div><span></span></div>`).join(''); $('#b-inv').disabled = !pendingInv.length; };
  const add = list => { for (const f of list) if (/^image\//.test(f.type)) pendingInv.push(f); draw(); };
  iin.onchange = () => { add(iin.files); iin.value = ''; };
  const d = $('#idrop'); d.ondragover = e => { e.preventDefault(); d.classList.add('over'); }; d.ondragleave = () => d.classList.remove('over'); d.ondrop = e => { e.preventDefault(); d.classList.remove('over'); add(e.dataTransfer.files); };
  draw();
  $('#b-inv').onclick = async () => {
    await sampleReady;
    if (!sample) { $('#inv-msg').innerHTML = `<div class="err-box">Bu sahifada hozircha nakladnoyni o'qib bo'lmaydi. Namuna nakladnoylar bilan sinab ko'ring.</div>`; return; }
    const P = ST.products.map(p => `${p.id} | ${p.name} | ${p.code || '-'}`).join('\n');
    const S = ST.suppliers.map(s => `${s.id} | ${s.name}`).join('\n');
    const prompt = INVOICE.replace('{P}', P).replace('{S}', S);
    const invs = [], errs = [];
    for (let i = 0; i < pendingInv.length; i++) {
      $('#inv-msg').innerHTML = `<div class="info-box"><span class="spin"></span> ${i + 1} / ${pendingInv.length} nakladnoy o'qilmoqda...</div>`;
      try {
        const r = await sample.json(prompt, { images: [pendingInv[i]] });
        const sid = ST.suppliers.find(s => s.id === r.supplier)?.id || currentSup();
        const lines = (r.lines || []).filter(l => l.pid && Number(l.qty) > 0 && Number(l.price) > 0).map(l => ({ pid: String(l.pid), qty: Number(l.qty), price: Math.round(Number(l.price)) }));
        invs.push({ no: pendingInv[i].name, supplier: sid, lines });
      } catch (e) { errs.push(pendingInv[i].name + ': ' + errText(e)); }
    }
    if (!invs.length) { $('#inv-msg').innerHTML = `<div class="err-box">Nakladnoylarni o'qib bo'lmadi.<br>${errs.map(esc).join('<br>')}</div>`; return; }
    pendingInv = []; ST.invoices = invs; save(); render();
    if (errs.length) toast(errs.length + " ta nakladnoy o'qilmadi");
  };
}

/* ---------- 7. Savdolashish xati ---------- */
let xs = { tone: 'Yumshoq', lang: "O'zbekcha", picked: null };
V.xat = () => {
  if (!ST.products.length) return emptyPage("Avval narx ro'yxatlarini yuklang", "Xat yozish uchun Taqqos kim qayerda arzonligini bilishi kerak.", '#yuklash', "Ro'yxat yuklash");
  const sid = ST.letterSup || currentSup();
  const items = gapItems(sid);
  if (!xs.picked || xs.sid !== sid) { xs.picked = new Set(items.slice(0, 14).map(x => x.p.id)); xs.sid = sid; }
  return `
  <section class="page"><div class="wrap">
    <div class="page-head"><div><h1>Savdolashish xati</h1><p>Hozirgi yetkazib beruvchingizdan narxni tushirishni hurmat bilan so'rang. Boshqa yetkazib beruvchilar nomi xatda chiqmaydi.</p></div></div>
    <div class="xat-grid">
      <div>
        <div class="field"><label class="lbl" for="x-sup">Kimga</label>
          <select id="x-sup">${ST.suppliers.map(s => `<option value="${esc(s.id)}" ${s.id === sid ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><div class="lbl">Qaysi tovarlar (${items.length} tasi boshqa joyda arzonroq)</div>
          <div class="picks" id="picks">${items.map(x => `<label class="pick"><input type="checkbox" value="${esc(x.p.id)}" ${xs.picked.has(x.p.id) ? 'checked' : ''}><span>${esc(x.p.name)}</span><span class="num muted" style="white-space:nowrap">${fmt(x.mine)} → <b style="color:var(--mint-ink)">${fmt(x.other)}</b></span></label>`).join('') || '<p class="muted" style="padding:12px">Bu yetkazib beruvchi hamma narsani eng arzon narxda beryapti.</p>'}</div></div>
        <div class="field"><div class="lbl">Ohang</div><div class="seg" id="x-tone">${['Yumshoq', 'Oddiy', "Qat'iy"].map(t => `<button class="${xs.tone === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="field"><div class="lbl">Til</div><div class="seg" id="x-lang">${["O'zbekcha", 'Ruscha'].map(t => `<button class="${xs.lang === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <button class="btn btn-main" id="b-write" ${items.length ? '' : 'disabled'}>Xat yozish</button>
      </div>
      <div>
        <div class="phone"><div class="tg" id="letter">${ST.letter ? esc(ST.letter) : '<span style="opacity:.6">Xat shu yerda chiqadi. Chapdan tovarlarni belgilab, «Xat yozish»ni bosing.</span>'}</div></div>
        <div class="actions" id="l-acts" ${ST.letter ? '' : 'hidden'}>
          <button class="btn btn-main" id="b-lcopy">Xatni nusxalash</button>
          <a class="btn" href="https://t.me/" target="_blank" rel="noopener">Telegramni ochish</a>
          <button class="btn" id="b-rewrite">Qayta yozish</button>
        </div>
        <div id="l-save">${saveLine(sid)}</div>
        <div id="l-msg"></div>
        <div class="actions" id="l-next" ${ST.letter ? '' : 'hidden'}><a class="btn btn-mint" href="#natija">Javob kelsa nima bo'ladi?</a></div>
      </div>
    </div>
  </div></section>`;
};
function saveLine(sid) {
  if (!ST.invoices.length) return '';
  const o = overpay().bySup.find(x => x.sid === sid);
  if (!o) return '';
  return `<div class="info-box" style="background:var(--mint);color:var(--mint-ink)"><b>Agar ${esc(supById(sid).name)} eng arzon narxlarga tushirsa, oyiga taxminan ${som(Math.round(o.over / 1000) * 1000)} tejaysiz.</b><br><span style="font-size:14px">O'tgan oy nakladnoylari bo'yicha hisoblandi.</span></div>`;
}
function templateLetter(sup, list, lang, tone) {
  const first = /^Yetkazib/.test(sup.name) ? '' : sup.name.split(' ')[0];
  if (lang === 'Ruscha') return `Здравствуйте${first ? ', ' + first : ''}!\nМы давно работаем с вами, спасибо за доверие и за отсрочку.\nПо ${list.length} позициям нам сейчас предлагают цены ниже. Например, ${list[0].p.name}: у вас ${fmt(list[0].mine)}, у других ${fmt(list[0].other)}.\nМы хотим и дальше брать у вас. Сможете приблизить цены к этим?\n\n${list.map((x, i) => `${i + 1}. ${x.p.name}: ${fmt(x.mine)} → ${fmt(x.other)}`).join('\n')}`;
  const hi = `Assalomu alaykum${first ? ', ' + first + ' aka' : ''}!`;
  const ex = `Masalan, ${list[0].p.name}: sizda ${fmt(list[0].mine)}, boshqa joyda ${fmt(list[0].other)}.`;
  const body = tone === 'Oddiy'
    ? `${hi}\nQuyidagi ${list.length} ta tovarni boshqa joyda arzonroq berishyapti. ${ex}\nShu narxlarga tushira olasizmi? Sizdan olishni davom ettirmoqchimiz.`
    : tone === "Qat'iy"
    ? `${hi}\nNarxlarni solishtirib chiqdik: ${list.length} ta tovar sizda boshqa joydan sezilarli qimmat. ${ex}\nSiz bilan ishlashni xohlaymiz, lekin shu tovarlarda narx tushmasa, ularni boshqa joydan olishga majbur bo'lamiz. Shu hafta ichida javob bera olasizmi?`
    : `${hi} Ishlaringiz yaxshimi?\nSiz bilan uzoq ishlayapmiz, nasiyangiz uchun rahmat. Bir masalada maslahat kerak edi: quyidagi ${list.length} ta tovarni boshqa ulgurjichilar arzonroq taklif qilyapti. ${ex}\nSizdan olishni davom ettirmoqchimiz. Shu narxlarga yaqinlashtirib bera olasizmi?`;
  return `${body}\n\n${list.map((x, i) => `${i + 1}. ${x.p.name}: ${fmt(x.mine)} → ${fmt(x.other)}`).join('\n')}`;
}
function bindXat() {
  if (!$('#x-sup')) return;
  $('#x-sup').onchange = e => { ST.letterSup = e.target.value; ST.letter = ''; xs.picked = null; save(); render(); };
  $('#picks').onchange = e => { const v = e.target.value; if (e.target.checked) xs.picked.add(v); else xs.picked.delete(v); };
  $('#x-tone').onclick = e => { if (e.target.tagName !== 'BUTTON') return; xs.tone = e.target.textContent; [...$('#x-tone').children].forEach(b => b.classList.toggle('on', b === e.target)); };
  $('#x-lang').onclick = e => { if (e.target.tagName !== 'BUTTON') return; xs.lang = e.target.textContent; [...$('#x-lang').children].forEach(b => b.classList.toggle('on', b === e.target)); };
  const write = async () => {
    const sid = $('#x-sup').value, sup = supById(sid);
    const list = gapItems(sid).filter(x => xs.picked.has(x.p.id));
    if (!list.length) { toast('Kamida bitta tovarni belgilang'); return; }
    const el = $('#letter'), btn = $('#b-write');
    btn.disabled = true; $('#l-msg').innerHTML = '';
    el.innerHTML = '<span class="spin"></span> Xat yozilmoqda...';
    await sampleReady;
    let text = '';
    if (sample) {
      const prompt = `Do'kon egasi nomidan uning ulgurji yetkazib beruvchisi "${sup.name}"ga Telegram xabar yoz. Maqsad: narxni tushirishni so'rash, lekin munosabatni buzmaslik (do'kon unga nasiyaga ishlaydi va undan olishni davom ettirmoqchi).
Ohang: ${xs.tone}. Til: ${xs.lang === 'Ruscha' ? 'rus tili' : "o'zbek tili (lotin), jonli so'zlashuv, «aka» deb murojaat"}.
Qoidalar: boshqa yetkazib beruvchilarning nomini aytma ("boshqa joyda" de). Qisqa: 4-6 gap, keyin tovarlar ro'yxati "1. nomi: sizda X → boshqa joyda Y" ko'rinishida. Markdown, yulduzcha, emoji ishlatma. Imzo qo'yma. Faqat xat matnini qaytar.
Tovarlar (narx so'mda, birinchisi sizniki, ikkinchisi boshqa joydagi eng arzon):
${list.map(x => `- ${x.p.name}: ${x.mine} → ${x.other}`).join('\n')}`;
      try {
        const r = await sample(prompt, { cache: false, onText: ({ text: t }) => { el.textContent = t; } });
        text = r.text.trim();
      } catch (e) {
        if (e.code !== 'not_granted' && e.code !== 'sampling_disabled') $('#l-msg').innerHTML = `<div class="info-box">Jonli yozib bo'lmadi, tayyor andoza ishlatildi.</div>`;
      }
    }
    if (!text) { text = templateLetter(sup, list, xs.lang, xs.tone); el.textContent = ''; for (let i = 0; i < text.length; i += 6) { el.textContent = text.slice(0, i + 6); await sleep(12); } }
    ST.letter = text; ST.letterSup = sid; save();
    el.textContent = text; btn.disabled = false;
    $('#l-acts').hidden = false; $('#l-next').hidden = false;
  };
  $('#b-write').onclick = write;
  const rw = $('#b-rewrite'); if (rw) rw.onclick = write;
  $('#b-lcopy').onclick = async () => toast(await copyText(ST.letter) ? '✓ Xat nusxalandi' : "Nusxalab bo'lmadi, matnni qo'lda belgilang");
}

/* ---------- 8. Natija ---------- */
V.natija = () => {
  if (!ST.products.length) return emptyPage("Hali xat yuborilmagan", "Avval ro'yxatlarni yuklang va savdolashish xatini yozing.", '#yuklash', "Boshlash");
  const sid = ST.letterSup || currentSup(), sup = supById(sid);
  const items = gapItems(sid).slice(0, 14);
  const lowered = items.filter((_, i) => i % 2 === 0).slice(0, 6).map(x => ({ ...x, now: Math.round((x.mine + x.other) / 2 / 1000) * 1000 }));
  const qty = {};
  for (const inv of ST.invoices) if (inv.supplier === sid) for (const l of inv.lines) qty[l.pid] = (qty[l.pid] || 0) + l.qty;
  const monthly = lowered.reduce((a, x) => a + (x.mine - x.now) * (qty[x.p.id] || 0), 0);
  return `
  <section class="page"><div class="wrap">
    <div class="page-head"><div><h1>Javob kelsa, natija shunday ko'rinadi</h1><p>Javob kelganda uning rasmini shu yerga tashlang. Taqqos yangi narxlarni jadvalga kiritadi.</p></div></div>
    <div class="nat-grid">
      <div>
        ${ST.replyImg ? `<img class="shot" alt="Yetkazib beruvchi javobi" src="${ST.replyImg}">` : `
        <div class="phone"><div class="tg">${esc((ST.letter || templateLetter(sup, items.length ? items : [{ p: { name: '—' }, mine: 0, other: 0 }], "O'zbekcha")).split('\n').slice(0, 3).join('\n'))}…</div>
        <div class="tg reply">Va alaykum assalom! Rahmat, gapingiz to'g'ri. ${lowered.length} ta tovarni arzonlashtirib beraman, ro'yxatini tashlayapman. Qolganiga hozir iloji yo'q, kurs oshgan.</div></div>`}
        <label class="btn" style="margin-top:14px;width:100%" for="rin">Javob rasmini yuklash</label>
        <input type="file" id="rin" accept="image/*" hidden>
      </div>
      <div>
        <span class="ribbon">Namuna: bu hali haqiqiy javob emas</span>
        <div class="sum" style="grid-template-columns:repeat(3,minmax(0,1fr))">
          <div class="card" style="background:var(--mint);color:var(--mint-ink);border-color:transparent"><div class="v num">${items.length} tadan ${lowered.length} tasi</div><div>arzonlashdi</div></div>
          <div class="card"><div class="v num">${monthly ? 'taxm. ' + fmt(Math.round(monthly / 1000)) + ' ming' : '—'}</div><div class="muted">${monthly ? "so'm oyiga tejaysiz" : "Oylik tejash nakladnoy yuklangach hisoblanadi"}</div></div>
          <div class="card"><div class="v">✓</div><div class="muted">Nasiya saqlandi</div></div>
        </div>
        <div class="scroll"><table class="tbl"><thead><tr><th>Tovar</th><th class="p">Eski narx</th><th class="p">Yangi narx</th><th class="p">Farq</th></tr></thead><tbody>
          ${lowered.map(x => `<tr><td>${esc(x.p.name)}</td><td class="p">${fmt(x.mine)}</td><td class="p best">${fmt(x.now)}</td><td class="p">−${fmt(x.mine - x.now)}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="note">Oylik tejash o'tgan oy shu yetkazib beruvchidan olingan miqdor bo'yicha hisoblangan. Haqiqiy javob kelgach raqamlar almashtiriladi.</p>
        <div class="actions"><a class="btn btn-main" href="#xat">Keyingi yetkazib beruvchiga xat yozish</a></div>
      </div>
    </div>
  </div></section>`;
};
function bindNatija() {
  const rin = $('#rin'); if (!rin) return;
  rin.onchange = () => { const f = rin.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { if (/^data:image\//.test(r.result)) { ST.replyImg = r.result; render(); } }; r.readAsDataURL(f); };
}

/* ---------- 9. Viloyat narxlari ---------- */
V.viloyat = () => {
  const ps = D.products.filter(p => Object.keys(p.offers).length >= 3);
  const rows = ps.map(p => { const v = Object.values(p.offers).map(o => o.price); return { p, min: Math.min(...v), max: Math.max(...v), avg: v.reduce((a, b) => a + b, 0) / v.length }; });
  const cats = [...new Set(rows.map(r => r.p.cat))];
  return `
  <section class="page"><div class="wrap">
    <h1>Navoiyda avtoehtiyot qismlar ulgurji qanchadan sotilyapti</h1>
    <p class="muted" style="max-width:46em;font-size:17px">Rozilik bergan do'konlar ma'lumoti asosida. Do'kon va yetkazib beruvchi nomlari ko'rsatilmaydi. Narx kamida 5 do'konda bo'lsagina chiqadi.</p>
    <div class="info-box">Hozir bu sahifada namuna ma'lumot: 5 ta yetkazib beruvchi ro'yxati. Haqiqiy narxlar kamida 5 ta do'kon qo'shilgach chiqadi.</div>
    <div class="tools"><select id="v-cat" aria-label="Turkum"><option value="">Hamma turkum</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div class="scroll"><table class="tbl vtbl"><thead><tr><th>Tovar</th><th class="p">O'rtacha</th><th class="p">Eng past</th><th class="p">Eng yuqori</th><th style="min-width:200px">Narx oralig'i</th></tr></thead><tbody id="v-body">
    ${rows.map(r => { const lo = 0, hi = r.max * 1.05; return `<tr data-c="${esc(r.p.cat)}"><td>${esc(r.p.name)}</td><td class="p">${fmt(Math.round(r.avg / 1000) * 1000)}</td><td class="p">${fmt(r.min)}</td><td class="p">${fmt(r.max)}</td><td><div class="bar-track" style="position:relative;height:14px" title="${esc(fmt(r.min) + ' — ' + fmt(r.max))}"><div style="position:absolute;left:${(r.min - lo) / hi * 100}%;width:${Math.max(1.5, (r.max - r.min) / hi * 100)}%;top:0;bottom:0;background:var(--ink);border-radius:4px"></div></div></td></tr>`; }).join('')}
    </tbody></table></div>
    <p class="note" style="margin-top:16px">Keyinchalik: bu narxlar har oy hisobot qilib chiqariladi.</p>
  </div></section>`;
};
function bindViloyat() { const s = $('#v-cat'); if (s) s.onchange = () => { for (const tr of $('#v-body').children) tr.hidden = !!s.value && tr.dataset.c !== s.value; }; }

/* ---------- umumiy ---------- */
function emptyPage(h, p, href, btn) {
  return `<section class="page"><div class="wrap" style="max-width:720px;text-align:center;padding-block:60px"><h1>${h}</h1><p class="muted" style="font-size:18px">${p}</p><div class="actions" style="justify-content:center"><a class="btn btn-main" href="${href}">${btn}</a></div></div></section>`;
}
const APP = ['yuklash', 'oqish', 'jadval', 'tejash', 'xat', 'natija'];
const BIND = { yuklash: bindYuklash, jadval: bindJadval, tejash: bindTejash, xat: bindXat, natija: bindNatija, viloyat: bindViloyat };
function go(h, force) { if (location.hash === '#' + h && force) render(); else location.hash = h; }
function render() {
  document.querySelectorAll('.panel').forEach(p => p.parentElement.remove());
  let h = location.hash.slice(1) || 'bosh';
  let anchor = null;
  if (h === 'qanday' || h === 'narx' || h === 'savollar') { anchor = h; h = 'bosh'; }
  if (!V[h]) h = 'bosh';
  if (h === 'oqish' && !runReq) { location.replace('#' + (ST.products.length ? 'jadval' : 'yuklash')); return; }
  if (h === 'oqish') runReq = false;
  view.innerHTML = V[h]();
  const inApp = APP.includes(h);
  $('#steps').hidden = !inApp;
  $('#top-cta').hidden = inApp;
  const order = ['yuklash', 'jadval', 'tejash', 'xat', 'natija'];
  const cur = h === 'oqish' ? 'yuklash' : h;
  document.querySelectorAll('#steps a').forEach(a => { const s = a.dataset.s; a.classList.toggle('on', s === cur); a.classList.toggle('done', order.indexOf(s) < order.indexOf(cur)); });
  BIND[h]?.();
  if (inApp) $('#steps a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (h === 'oqish') (ST.source === 'jonli' ? runJonli : runNamuna)();
  if (anchor) document.getElementById(anchor)?.scrollIntoView(); else window.scrollTo(0, 0);
}
addEventListener('hashchange', render);
addEventListener('claude:export', e => e.detail.setRows?.('#tbl', ST.products.map(p => ({ Tovar: p.name, ...Object.fromEntries(ST.suppliers.map(s => [s.name, p.offers[s.id]?.price ?? ''])) }))));
render();
}
