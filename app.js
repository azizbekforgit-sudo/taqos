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
  if (format === 'telegram') return `<div class="src src-tg">${t}<b>Optom narxlar</b><br>${rows.map(r => esc(r.raw.includes('ming') ? r.raw : r.raw + ' — ' + fmt(r.price))).join('<br>')}</div>`;
  if (format === 'rasm') return `<div class="src src-paper">${rows.map(r => `${esc(r.raw)} - ${fmt(r.price / 1000)}`).join('<br>')}</div>`;
  return `<div class="src">${t}${rows.map(r => esc(r.raw) + ' — ' + fmt(r.price)).join('<br>')}</div>`;
}
const rowsOf = sid => ST.products.filter(p => p.offers[sid]).map(p => p.offers[sid]);
const namunaNote = () => ST.source === 'namuna' ? `<p class="note">Namuna ma'lumot: yetkazib beruvchilar va narxlar o'ylab topilgan, haqiqiy do'kon ro'yxatlari bilan almashtiriladi.</p>` : '';

/* ============ SAHIFALAR ============ */
const V = {};

/* ---------- 1. Bosh sahifa ---------- */
/* Three receipts use exactly the same offers as the comparison table. */
const picks = ['p31','p8','p27'].map(id => D.products.find(p=>p.id===id));
const arrow = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg>';
const brand = '<svg viewBox="0 0 40 36" width="36" height="33" aria-hidden="true"><path fill="currentColor" d="M6 2h34l-5 9H1zm7 12h12L15 34H3z"/><path fill="#f6ce35" d="M28 14h6l-10 20h-6z"/></svg>';
function receipt(p){
 const low=best(p).price;
 return `<div class="slip"><small>TAQQOS &nbsp; / &nbsp; NAMUNA <span>UZS</span></small>
 <strong>${esc(p.name.replace("to'plami","to‘plami"))}</strong>
 <div class="lines">${D.suppliers.map(s=>`<div class="${p.offers[s.id].price===low?'win':''}">${esc(s.name)}<b>${fmt(p.offers[s.id].price)}</b></div>`).join('')}</div>
 <div class="delta">Narx farqi <b>${fmt(worst(p)-low)} so‘m</b></div>
 <svg class="barcode" viewBox="0 0 120 20" preserveAspectRatio="none" aria-hidden="true">${[...p.code].map((c,i)=>`<path d="M${i*15} 0v20m4-20v20m${3+Number(c)%4}-20v20m3-20v20" stroke="currentColor" stroke-width="${1+(Number(c)%2)}"/>`).join('')}</svg><center>${p.code}</center></div>`;
}
V.bosh=()=>{
 const prev=ST;
 ST={...blank(),...D};
 const op=overpay(), gaps=gapItems('anvar');
 ST=prev;
 const item=gaps.find(x=>x.p.id==='p4')||gaps[0];
 const labels=['Excel','Telegram','Rasm'];
 const product=D.products[5];
 return `<section class="intro wrap">
 <div class="rail"><div class="label">Ulgurji xaridlar uchun AI</div><span class="ref">01 &nbsp; / &nbsp; Narxlar katalogi</span><span>TQ–01 &nbsp; · &nbsp; 2026</span></div>
 <svg class="ruler" aria-hidden="true" viewBox="0 0 1200 12" preserveAspectRatio="none" stroke="currentColor"><path stroke-width=".8" d="${Array.from({length:121},(_,j)=>'M'+j*10+' 0v'+(j%10===0?12:j%5===0?7:3)).join('')}"/></svg>
 <h1 class="plateTitle">Bir tovar. <i>Besh narx.</i></h1>
 <div class="pitch"><div class="ref">01.1 <span>Taqqoslash</span></div>
 <p>Rasm, Excel va Telegramdagi narxlarni bitta jadvalda solishtiring. Kim arzonroq sotayotganini Taqqos ko‘rsatadi.</p>
 <div class="launch"><button class="btn btn-main" id="try">Demoni ko‘rish ${arrow}</button><a href="#yuklash">Ro‘yxat yuklash <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 16V3m-6 6 6-6 6 6M4 15v6h16v-6"/></svg></a></div>
 </div>
 <div class="stage">
 <div class="sun">${engraving()}</div>
 <div class="machine"><div class="printer" aria-hidden="true"><svg viewBox="0 0 440 194" role="img" aria-label="Taqqos termoprinteri" stroke="#1e231f" stroke-width="1.6" fill="#f6f4eb" stroke-linejoin="round">
<rect x="4" y="14" width="432" height="168" rx="2"/>
<rect x="10" y="20" width="420" height="156" rx="2" stroke-width=".85"/>
<path d="M10 100H430M27 20V100M413 20V100M27 88H413" fill="none" stroke-width=".9"/>
<g stroke-width="1">${Array.from({length:24},(_,j)=>'<path d="M'+(202+j*5)+' 41v26"/>').join('')}</g>
<g fill="#1e231f" stroke="none"><text x="48" y="64" font-family="Plex" font-size="24" font-weight="700" letter-spacing="-1">Taqqos</text><text x="130" y="63" font-family="Plex" font-size="10" letter-spacing=".7">TQ–01</text></g>
<circle cx="350" cy="54" r="3.8" fill="#1e231f"/><circle cx="381" cy="54" r="12"/><path d="M377 50h8l-4 6Z" fill="#1e231f" stroke="none"/>
<rect x="50" y="117" width="340" height="28" rx="2"/><rect x="60" y="125" width="320" height="12" rx="1" fill="#1e231f"/>
<g stroke-width="1" fill="none"><circle cx="29" cy="157" r="5"/><path d="M26 160l6-6M408 160l6-6"/><circle cx="411" cy="157" r="5"/>
<path d="M4 6H436M4 1v10M436 1v10M8 6l6-2v4ZM432 6l-6-2v4ZM32 131h12m352 0h12"/></g></svg>
</div>
 <span class="figureNote a">Fig. 01</span><span class="figureNote b">UZS</span>
 <div class="paper"><div class="feed" aria-live="polite">${receipt(picks[0])}</div></div>
 </div>
 </div><div class="index"><div class="ref">01.2 <span>Namuna</span></div>
 ${picks.map((p,j)=>`<button type="button" data-pick="${j}" aria-pressed="${j===0}"><span>0${j+1}</span><b>${esc(p.name.split(' — ')[0].replace("to'plami","to‘plami"))}</b><small>${p.code}</small></button>`).join('')}
 <div class="dial"><button aria-label="Oldingi tovar" id="prev">${arrow}</button><span>01 / 03</span><button aria-label="Keyingi tovar" id="next">${arrow}</button></div>
 </div></section>
 <div class="wrap"><div class="boundary"><a href="#qanday">${arrow} Pastga suring</a><span>Namuna &nbsp; / &nbsp; Avtoehtiyot qismlar</span></div></div>
 <section id="qanday" class="dark"><div class="wrap chapters">
 <div class="sticky"><div class="label"><i></i> 02 &nbsp; / &nbsp; Qanday ishlaydi</div><h2>Bir tovar,<br>turli nomlar.</h2><p>Bir xil detalning nomi har bir ro‘yxatda boshqacha. AI nomi va zavod kodini tekshirib, moslarini birlashtiradi.</p></div>
 <div class="stepsStory">
 <article><small>01 &nbsp; / &nbsp; RO‘YXATLAR</small><h3>Narxlarni yuboring.</h3>
 ${D.suppliers.slice(0,3).map((s,i)=>`<div class="source"><b>${labels[[0,2,1][i]]}</b>${esc(product.offers[s.id].raw)}</div>`).join('')}</article>
 <article><small>02 &nbsp; / &nbsp; TAQQOSLASH</small><h3>${esc(product.name)}</h3>
 ${D.suppliers.slice(0,3).map(s=>`<div class="offer"><span>${s.name}</span><b>${fmt(product.offers[s.id].price)} so‘m</b><i style="width:${100*product.offers[s.id].price/worst(product)}%"></i></div>`).join('')}
 <p>Shubhali mosliklarni o‘zingiz tasdiqlaysiz.</p></article>
 <article><small>03 &nbsp; / &nbsp; MUZOKARA</small><h3>Hamkoringiz bilan savdolashing.</h3>
 <blockquote>Assalomu alaykum, Anvar aka! ${esc(item.p.name)} sizda ${fmt(item.mine)} so‘m. Boshqa joyda ${fmt(item.other)} so‘mga taklif qilishyapti. Narxni shunga yaqinlashtira olasizmi?</blockquote>
 <p>Taqqos raqobatchi nomini aytmasdan, o‘zbekcha yoki ruscha xat tayyorlaydi.</p></article>
 </div></div></section>
 <section class="total"><div class="wrap"><div class="label">03 &nbsp; / &nbsp; Namuna do‘kon &nbsp; / &nbsp; ${op.n} ta nakladnoy</div>
 <h2>Bir oylik narx farqi</h2><div class="sumBig"><span data-value="${op.total}">${fmt(op.total)}</span> <small>so‘m</small></div>
 <p>${D.products.length} ta tovar va ${D.suppliers.length} ta yetkazib beruvchi bo‘yicha hisoblangan misol. Yetkazish, nasiya va eng kam buyurtma hisobga olinmagan.</p>
 <button class="btn btn-main" id="calc">Hisobni tekshirish ${arrow}</button></div></section>
 <div class="tape" aria-hidden="true"><div>${Array(2).fill('<span>'+D.products.slice(4,11).map(p=>esc(p.name)+' &nbsp; · &nbsp; ').join('')+'</span>').join('')}</div></div>
 <section class="wrap rates" id="narx"><div><div class="label"><i></i> 04 &nbsp; / &nbsp; Tariflar</div><h2>Necha pul<br>turadi?</h2><div class="minimum" aria-hidden="true">min(737&nbsp;000; <span>658 000<svg viewBox="0 0 120 50" preserveAspectRatio="none"><ellipse cx="60" cy="25" rx="56" ry="20" transform="rotate(-4 60 25)"/></svg></span>; 680&nbsp;000; 721&nbsp;000; 708&nbsp;000) = 658&nbsp;000</div></div><div>
 <article><h3>Boshlash <b>0 so‘m</b></h3><p>Oylik to‘lovdan kamida besh baravar ko‘p tejaganingizdan keyin to‘laysiz.</p></article>
 <article><h3>Do‘kon <b>79 000 so‘m / oy</b></h3><p>Cheksiz ro‘yxat, savdolashish xatlari va har oy hisobot.</p></article>
 <a href="#yuklash" class="btn btn-main">Sinab ko‘rish ${arrow}</a>
 <details><summary>Ma’lumotlarim qayerda saqlanadi?</summary><p>Jadval brauzeringizda saqlanadi. Jonli tahlilda hujjatlar AI xizmatiga yuboriladi. Viloyat sahifasida faqat namuna narxlari bor.</p></details></div></section>`;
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
          <div style="font-size:34px"><svg width="32" height="32" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 16V3m-6 6 6-6 6 6M4 15v6h16v-6"/></svg></div>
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
    <label class="drop" for="iin" id="idrop"><div style="font-size:34px">№</div><b>Nakladnoy rasmlarini shu yerga tashlang yoki tanlang</b><div class="muted" style="font-size:14px;margin-top:6px">JPG yoki PNG</div></label>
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
Savdolashish qoidalari:
1. Hurmat bilan boshla: salom, hol-ahvol so'rash, o'zbek savdogarlari bir-biriga yozgandek samimiy.
2. Uzoq hamkorlik va nasiya uchun rahmat ayt. Do'kon shu yetkazib beruvchidan olishni davom ettirmoqchi ekanini aniq yoz.
3. Aniq dalil ber: tovar nomi, uning narxi va boshqa joydagi arzonroq narx. Taxmin yoki mubolag'a qilma.
4. Boshqa yetkazib beruvchilarning nomini aytma ("boshqa joyda" de).
5. Talab qilma, so'ra: "yaqinlashtirib bera olasizmi?" kabi. Yetkazib beruvchiga ham foydali yo'l taklif qil (masalan, kattaroq yoki muntazam buyurtma).
6. "Boshqasiga o'tamiz" deb qo'rqitma. Faqat ohang qat'iy bo'lsa, buni bitta xushmuomala gap bilan aytish mumkin.
7. Aniq keyingi qadam bilan tugat: qachongacha javob kutilayotgani yoki yangi narx ro'yxatini yuborishni so'rash.
Shakl: qisqa, Telegram xabariga sig'adigan 4-6 gap, keyin tovarlar ro'yxati "1. nomi: sizda X → boshqa joyda Y" ko'rinishida. Markdown, yulduzcha, emoji ishlatma. Imzo qo'yma. Faqat xat matnini qaytar.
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
let cleanup=()=>{};
const menu=$('#menu'), nav=$('#topnav');
function toggleNav(open){
 nav.classList.toggle('open',open);
 menu.setAttribute('aria-expanded', String(open));
}
menu.onclick=()=>toggleNav(!nav.classList.contains('open'));
document.addEventListener('keydown',e=>{if(e.key==='Escape')toggleNav(false)});
document.addEventListener('click',e=>{
 if(!menu.contains(e.target))toggleNav(false);
 const a=e.target.closest('a');
 if(a && a.hash===location.hash && ['#qanday','#narx','#bosh'].includes(a.hash)){
  e.preventDefault();
  (a.hash==='#bosh'?document.body:$(a.hash)).scrollIntoView();
 }
});
$('.logo').innerHTML=brand+'Taqqos';
$('#top-cta').innerHTML='Boshlash '+arrow;
/* One reusable ink plate. Every digit is separate from the stamped body. */
const sky=document.createElement('div');
sky.id='world';
sky.setAttribute('role','presentation');
document.body.append(sky);
/* Engraved receipt seal and continuous registration lines. */
function engraving(band=false){
 const paths=[];
 for(let j=0;j<(band?10:14);j++){
  const points=[],n=band?400:840;
  for(let i=0;i<=n;i++){
   const t=i/n*Math.PI*2;
   const r=166+41*Math.cos(13*t+j*.22)+11*Math.cos(26*t+j*.42);
   const x=band?i/n*600:240+r*Math.cos(t);
   const y=band?12+9*Math.sin(14*t+j*.39)*Math.cos(3*t):240+r*Math.sin(t);
   points.push((i?'L':'M')+x.toFixed(1)+' '+y.toFixed(1));
  }
  paths.push('<path pathLength="1" d="'+points.join('')+'"/>');
 }
 return '<svg aria-hidden="true" class="'+(band?'ornament':'seal')+'" viewBox="'+(band?'0 0 600 24':'0 0 480 480')+'" fill="none" stroke="currentColor" stroke-width=".65"><g>'+paths.join('')+'</g></svg>';
}
const keyGrid=Array.from({length:16},(_,i)=>'<circle cx="'+(19+20.6*(i%4))+'" cy="'+(46+18*Math.floor(i/4))+'" r="6.8" fill="'+(i===15?'#f6ce35':'#f6f4eb')+'"/>').join('');
const inkPlate=`<svg width="0" height="0" style="position:absolute"><defs><symbol id="calculatorInk" viewBox="0 0 100 114">
<g stroke="#1e231f" stroke-width="1.6" fill="#e9e9e1"><rect x="2" y="2" width="96" height="110" rx="2"/><rect x="11" y="10" width="78" height="23" rx="1" fill="#fcfcf7"/><g stroke-width="1.15">${keyGrid}</g><path stroke-width="1.25" d="M77 46h8m-4-4v8m-4 14h8m-7 15 6 6m-6 0 6-6m-7 19h8m-8 3h8"/></g></symbol></defs></svg>`;
const inkMedia=matchMedia('(prefers-reduced-motion: reduce)');
const narrow=matchMedia('(max-width: 760px)');
const math=['737 000 − 658 000 = 79 000','Δ = max − min','(a − b) ÷ a × 100%','tejash = Σ (narx − eng arzon narx) × miqdor','+  −  ×  ÷  =','%  Σ  √  π  Δ','√','π','Σ','÷','×'];
const zones=[[44,20],[2,59],[95,73],[30,86],[49,65],[77,14],[7,13],[69,90],[37,46],[55,85],[21,61],[97,30],[60,38],[14,79],[85,54],[48,42]];
const equations=[[22,17],[44,74],[78,86],[34,56],[92,19],[3,42],[33,76],[63,25],[14,47],[70,66],[57,12]];
let flies=[],frameId,clock=0,last=0,px=0,py=0,aimX=0,aimY=0,locked='',areas=[],darkBand,stickyBox,inkHome=false;
const loop=(n,m)=>(n%m+m)%m;
function lockInk(number){
 if(locked)return;
 locked=fmt(number);
 sky.querySelectorAll('text').forEach(screen=>screen.textContent=locked);
 sky.classList.add('locked');
}
function measureInk(){
 const bounds=e=>{const r=e.getBoundingClientRect();return [r.left,r.top+scrollY,r.right,r.bottom+scrollY]};
 areas=[...view.querySelectorAll('.pitch h1 > span,.pitch p,.pitch .label,.launch,.stepsStory article,.total .label,.total h2,.sumBig,.total p,.total button,.rates>div,.boundary,.dial')].map(bounds);
 const band=$('.dark');
 darkBand=band?bounds(band):null;
 stickyBox=$('.sticky');
}
/* Shared effects surface, switchable synthesized audio and pointer ink */
const ui=document.createElement('div');
ui.innerHTML=`<canvas id="effects" width="470" height="390" aria-hidden="true"></canvas><div id="pen" aria-hidden="true"></div>`;
document.body.append(ui);
const canvas=$('#effects'),g=canvas.getContext('2d'),pen=$('#pen'),sound=$('#sound');
let ac,enable=false,parts=[],burstFrame,cx,cy,mouseX=-900,mouseY=-900,velocity=0,oldY=0,dist=0,marquee,odometer,observe,auto,stampTimer;
function play(ding=false){
 if(!enable||!ac||document.hidden)return;
 for(const freq of ding?[1180,1770]:[530]){
  const osc=ac.createOscillator(),gain=ac.createGain(),t=ac.currentTime;
  osc.frequency.value=freq;gain.gain.setValueAtTime(ding?.046:.032,t);gain.gain.exponentialRampToValueAtTime(.0001,t+(ding?.52:.045));
  osc.connect(gain).connect(ac.destination);osc.start();osc.stop(t+.55);
 }
}
sound.onclick=()=>{
 if(!window.AudioContext)return;
 ac??=new AudioContext();ac.resume();enable=!enable;sound.setAttribute('aria-pressed',enable);play();
};
function pop(x,y,kind){
 if(inkMedia.matches)return;
 cancelAnimationFrame(burstFrame);cx=x;cy=y;canvas.style.transform='translate3d('+(cx-235)+'px,'+(cy-195)+'px,0)';
 const big=kind==='cash',ink=kind==='ink',start=performance.now();
 parts=Array.from({length:big?(innerWidth<760?10:18):ink?6:12},(_,j)=>{
  const a=Math.random()*Math.PI*2,r=(ink?44:big?184:92)*(.3+Math.random()*.7);
  return [Math.sin(a)*r,Math.cos(a)*r*.68,2+Math.random()*3,j%10];
 });
 function draw(now){
  const t=Math.min(1,(now-start)/(big?760:ink?400:580)),p=1-(1-t)**3;
  g.clearRect(0,0,470,390);
  if(t>=1||document.hidden)return;
  g.globalAlpha=1-t*t;
  parts.forEach(([dx,dy,r,n])=>{
   const a=235+dx*p,b=195+dy*p+(ink?0:84*t*t-44*p);
   g.fillStyle=ink?'#343931':n%2?'#1e231f':'#5a6056';
   if(ink||big&&n%3===0){
    g.beginPath();g.arc(a,b,ink?r*.67:r*2,0,7);
    if(!ink){g.fillStyle='#f6ce35';g.lineWidth=2;g.stroke()}g.fill();
   }else{g.font='bold '+(r*4+6)+'px Plex';g.fillText(n,a,b)}
  });
  burstFrame=requestAnimationFrame(draw);
 }
 burstFrame=requestAnimationFrame(draw);
}
function center(el,kind){
 const r=el.getBoundingClientRect();pop(r.left+r.width/2,r.top+r.height/2,kind)
}
function react(el,keys,ms,delay=0){
 if(!el)return;
 return el.animate(inkMedia.matches?[{opacity:.5},{opacity:1}]:keys,{duration:inkMedia.matches?180:Math.min(900,Math.max(400,ms)),delay:inkMedia.matches?0:delay,easing:'cubic-bezier(.16,1,.3,1)',fill:'backwards'});
}
const dots=Array.from({length:6},()=>{const e=document.createElement('i');e.className='inkdot';document.body.append(e);return e});
let dot=0;
document.addEventListener('pointermove',e=>{
 if(e.pointerType!=='mouse'||inkMedia.matches||narrow.matches)return;
 mouseX=e.clientX;mouseY=e.clientY;
 document.body.classList.toggle('usingPen',!e.target.closest('input,textarea,select'));
 pen.classList.toggle('ring',!!e.target.closest('.lines b,.num,.p,.offer b,.rates h3 b,.minimum,.sumBig'));
 pen.style.transform='translate3d('+mouseX+'px,'+(mouseY-27)+'px,0)';
 const d=dots[dot++%dots.length];d.style.transform='translate('+mouseX+'px,'+mouseY+'px)';
 d.getAnimations().forEach(a=>a.cancel());d.animate([{opacity:.64},{opacity:0}],{duration:145,fill:'forwards'});
 const el=e.target.closest('.btn,.page .card,.rates article');
 if(!el)return;
 const r=el.getBoundingClientRect(),x=(mouseX-r.left)/r.width-.5,y=(mouseY-r.top)/r.height-.5;
 el.style.transform=el.matches('.btn')?'translate('+x*6+'px,'+y*4+'px)':'translateY('+(-2*Math.abs(x))+'px)';
 el.onpointerleave=()=>{const from=el.style.transform;el.style.transform=el.style.boxShadow='';react(el,[{transform:from},{transform:'none'}],210)};
},{passive:true});
document.documentElement.addEventListener('pointerleave',()=>{mouseX=-900;document.body.classList.remove('usingPen')});
document.addEventListener('click',e=>{
 const b=e.target.closest('.btn,.dial button,.seg button,#menu,#sound');
 if(!b)return;
 react(b,[{translate:'0 2px'},{translate:'0 0'}],290);
 if(e.detail)pop(e.clientX,e.clientY,'ink');
 if(b!==sound)play();
},true);
function stamp(active=true){
 clearTimeout(stampTimer);
 const slip=$('.slip');
 if(!slip)return;
 const mark=document.createElement('span');mark.className='stamp';mark.textContent='ENG ARZON';
 slip.append(mark);
 stampTimer=setTimeout(()=>{
  if(!mark.isConnected)return;
  mark.classList.add('visible');
  react(mark,[{scale:'2.5',opacity:0},{scale:'.92',opacity:1,offset:.63},{scale:'1.06'},{scale:'1'}],330);
  if(active&&!document.hidden&&mark.getBoundingClientRect().bottom>0){
   setTimeout(()=>{if(mark.isConnected){center(mark,'ink');play(true);react($('.intro'),[{translate:'0 0'},{translate:'3px -2px'},{translate:'-2px 1px'},{translate:'0 0'}],144)}},185);
  }
 },inkMedia.matches?0:720);
}
function land(n){
 const result=+n.dataset.value;
 n.textContent=fmt(result);lockInk(result);
 center(n,'cash');play(true);
 for(const f of flies)if(f.calc){
  react(f.el,[{translate:'0 0'},{translate:'0 -20px'},{translate:'0 0'}],490);
  react(f.el.querySelector('.glow'),[{opacity:0},{opacity:1},{opacity:0}],460);
 }
}
function roll(n){
 const total=fmt(+n.dataset.value);
 n.setAttribute('aria-label',total);
 if(inkMedia.matches){land(n);return}
 n.innerHTML=[...total].map(c=>c===' '?' ':('<span class="reel" aria-hidden="true"><i>'+Array.from({length:11},(_,j)=>'<b>'+((+c+j)%10)+'</b>').join('')+'</i></span>')).join('');
 const reels=[...n.querySelectorAll('i')];
 reels.forEach((r,j)=>{
  const a=r.animate([{transform:'translateY(0)'},{transform:'translateY(-91.2%)',offset:.84},{transform:'translateY(-90.90909%)'}],{duration:560+j*54,easing:'cubic-bezier(.18,.6,.3,1)',fill:'forwards'});
  if(j===reels.length-1)a.onfinish=()=>{if(n.isConnected)land(n)};
 });
}
function dress(){
 clearInterval(auto);observe?.disconnect();
 marquee=$('.tape div');
 const edge=engraving(true);
 view.querySelectorAll('.stepsStory article,.rates>div:last-child,.page .demo-box').forEach(e=>e.insertAdjacentHTML('afterbegin',edge));
 observe=new IntersectionObserver(entries=>{
  for(const ent of entries){
   if(!ent.isIntersecting)continue;
   const el=ent.target;observe.unobserve(el);
   if(el.matches('[data-value]'))roll(el);
   else if(el.matches('.ornament,.seal')){
    if(!inkMedia.matches)el.querySelector('g').animate([{strokeDasharray:'1',strokeDashoffset:1},{strokeDasharray:'1',strokeDashoffset:0}],{duration:880,easing:'cubic-bezier(.22,.8,.32,1)'});
   }
   else if(el.matches('.minimum'))el.classList.add('mark');
   else el.querySelectorAll('.word').forEach((word,j)=>react(word,[{clipPath:'inset(0 0 100% 0)',transform:'translateY(.22em)',opacity:.15},{clipPath:'inset(0 0 0% 0)',transform:'none',opacity:1}],640,j*65));
  }
 },{rootMargin:'0px 0px -3% 0px'});
 view.querySelectorAll('h1,.rates h2,.total h2,.sticky h2,.stepsStory h3').forEach(h=>{
  const walker=document.createTreeWalker(h,NodeFilter.SHOW_TEXT),nodes=[];
  while(walker.nextNode())nodes.push(walker.currentNode);
  for(const node of nodes){
   if(node.parentNode.tagName==='EM')continue;
   const frag=document.createDocumentFragment();
   node.data.split(/(\s+)/).forEach(w=>{
    if(!w.trim()){frag.append(w);return}
    const word=document.createElement('span');word.className='word';word.textContent=w;frag.append(word)
   });node.replaceWith(frag);
  }
  observe.observe(h);
 });
 view.querySelectorAll('.ornament,.seal,.minimum,[data-value]').forEach(el=>observe.observe(el));
}
function calculate(f){
 if(f.running)return;
 f.running=true;
 const el=f.el,screen=el.querySelector('text'),value=screen.textContent;
 let k=0;
 el.classList.add('busyKey');
 const tick=setInterval(()=>{
  play();k++;
  if(!inkMedia.matches)screen.textContent=fmt(100000+Math.random()*700000);
  if(k<5)return;
  clearInterval(tick);screen.textContent=locked||value;el.classList.remove('busyKey');
  if(!el.isConnected)return;
  center(el,'digits');
  react(el,[{scale:'1'},{scale:'1'},{scale:'.01'}],200).onfinish=()=>{
   f.shift=loop((f.shift||0)+.39,1);f.running=false;
   react(el,[{scale:'.05'},{scale:'1'}],430);
  }
 },76);
}

function mountInk(home){
 inkHome=home;
 cancelAnimationFrame(frameId);last=0;
 const small=narrow.matches;
 const prices=[fmt(best(picks[0]).price),fmt(worst(picks[0])-best(picks[0]).price),fmt(+$('.sumBig span')?.dataset.value||7084000)];
 sky.innerHTML=inkPlate;
 sky.classList.toggle('locked',!!locked);
 flies=[];
 for(const type of ['calculator','formula']){
 const calc=type==='calculator';
 const count=calc?(small?5:9):(small?3:6);
 for(let i=0;i<count;i++){
  const d=calc?[1,2,2,0,0,1,1,0,2,0,0,2,1,0,0,1][i]:i%3;
  const el=document.createElement(calc?'button':'div');
  el.className='fly '+(calc?'machineInk':'inkWord');
  const [u,v]=(calc?zones:equations)[i];
  if(calc){
   el.style.width=(small?[29,35,43][d]:[52,70,Math.min(128,innerWidth*.086)][d])+'px';
   el.innerHTML=`<svg viewBox="0 0 100 114" aria-hidden="true"><use href="#calculatorInk"/>
   <path class="glow" d="M12 11H88V32H12Z"/>
   <text style="fill:#20231e" x="84" y="26" text-anchor="end">${locked||prices[i%3]}</text>
   <circle class="tap" cx="${19+20.6*(i%3)}" cy="${46+18*(i%4)}" r="5" fill="#343930"/>
   <path d="M2 120v6m0-3h96m0-3v6M50 123v13" fill="none" stroke="currentColor" stroke-width="1"/>
   <text x="50" y="150" text-anchor="middle" style="font-size:${Math.min(19,1100/parseFloat(el.style.width))}px">Fig. ${String(i+2).padStart(2,'0')}</text></svg>`;
  }else{
   el.style.fontSize=(small?13:17)+'px';
   el.textContent=math[[1,0,2,3,1,0][i]];
  }
  sky.append(el);
  flies.push({el,d,i,calc,u,v,text:calc?'':el.textContent,angle:(i%2?-1:1)*(calc?14+i%5*5:5+i%4*2)});
 }}
 for(const f of flies){f.w=f.el.offsetWidth;f.h=f.el.offsetHeight*1.25;
 if(f.calc){f.el.setAttribute('aria-label','Kalkulyator');f.el.tabIndex=-1;f.el.onclick=()=>calculate(f)}
 else f.el.setAttribute('aria-hidden','true')}
 measureInk();
 paintInk(performance.now());
}
function paintInk(now){
 if(document.hidden)return;
 const still=inkMedia.matches,dt=last?Math.min(.05,(now-last)/1000):0;
 last=now;
 const W=innerWidth,H=innerHeight,sy=scrollY,small=W<=760;
 velocity=still?0:velocity*.84+Math.max(-4,Math.min(4,(sy-oldY)*.024));oldY=sy;
 const skew=Math.max(-11,Math.min(11,velocity));
 if(!still){clock+=dt*(1+Math.abs(skew)*.47);dist+=dt*(32+Math.abs(skew)*18)}
 if(marquee&&!still)marquee.style.transform='translateX('+(-loop(dist,marquee.scrollWidth/2))+'px)';
 const gap=Math.max(W/12,(W-1400)/2);
 const taken=[];
 for(const f of flies){
  const {el,d,i,calc,w,h,text}=f;
  const t=still?0:clock;
  const phase=t*.57+i*3;
  const side=i%2,rank=Math.floor(i/2);
  const span=Math.max(H,700)*(small?1.85:2.15);
  const ratio=calc?rank/(small?3:5)+(side?.34:.115):rank/(small?2:3)+(side?.08:.24);
  let y=loop(span*(ratio+(f.shift||0))+H*.06-t*[5,9,14][d]-(still?0:sy*[.08,.14,.21][d]),span)-H*.03;
  let x=(side?W:0)+(side?-1:1)*(calc?(d===2?gap*.23:gap*.48):gap*.50);
  if(!still)x+=Math.sin(phase)*(small?5:13);
  let alpha=calc?[.49,.84,1][d]:.64;
  const night=darkBand&&y+sy>darkBand[1]&&y+sy<darkBand[3];
  el.classList.toggle('night',!!night);
  if(calc){
   
   const safe=gap-6-w*.52;
   x=side?Math.max(x,W-safe):Math.min(x,safe);
   if(taken.some(([sx,sy,sh])=>Math.abs(x-sx)<gap*2&&Math.abs(y-sy)<(h+sh)*.58))alpha=0;
   if(alpha)taken.push([x,y,h]);
   el.style.pointerEvents=alpha?'auto':'none';
  }
  if(!calc){
   const long=true;
   x=side?W-gap*.49:gap*.49;
   if(!long&&small)alpha=0;
   if(long){
    const time=loop(t+i*2.5+4,13);
    const part=still?text:text.slice(0,Math.floor(time*15));
    if(el.textContent!==part)el.textContent=part;
    if(time>10&&!still)alpha=0;
    if(w>H*.65)alpha=0;
   }
   if(i%3===1&&!night)el.classList.add('correction');else el.classList.remove('correction');
   for(const c of flies){
    if(!c.calc)break;
    if(Math.abs(c.x-x)<c.w*.69+h*.55&&Math.abs(c.y-y)<c.h*.67+(long?w:h)*.52)alpha=0;
   }
  }else{
   const dodge=Math.max(0,1-Math.hypot(mouseX-x,mouseY-y)/(w+75));
   f.push=(f.push||0)*.85+(still?0:dodge*2.4);
   x+=(side?1:-1)*f.push;
   y+=Math.sin(phase)*f.push;
   f.x=x;f.y=y;
   if(small&&y<90&&alpha)alpha=.45;
  }
  el.style.opacity=alpha;
  el.style.transform='translate3d('+(x-w/2).toFixed(1)+'px,'+(y-h/2).toFixed(1)+'px,0)'+(calc?'':' rotate('+(side?90:-90)+'deg)');
 }
 if(!still)frameId=requestAnimationFrame(paintInk);
}
document.addEventListener('visibilitychange',()=>{
 document.body.classList.toggle('inkPause',document.hidden);
 cancelAnimationFrame(frameId);last=0;
 if(!document.hidden)paintInk(performance.now());
});
let inkResize;
window.addEventListener('resize',()=>{clearTimeout(inkResize);inkResize=setTimeout(()=>mountInk(inkHome),140)});
inkMedia.addEventListener('change',()=>mountInk(inkHome));
window.addEventListener('scroll',()=>{if(inkMedia.matches)paintInk(performance.now())},{passive:true});
document.fonts.ready.then(()=>mountInk(inkHome));

function bindHome(anchor){
 let i=0, frame, ctx, smooth;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const stage=$('.stage'),feed=$('.feed');
 function print(dir){
  i=(i+dir+3)%3;
  feed.innerHTML=receipt(picks[i]);stamp(dir!==0);
  view.querySelectorAll('[data-pick]').forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
  $('.dial span').textContent='0'+(i+1)+' / 03';
  if(!reduced)$('.slip').animate([{transform:'translateY(-101%)'},{transform:'translateY(0)'}],{duration:600,easing:'cubic-bezier(.22,.7,.25,1)'});
 }
 view.querySelectorAll('[data-pick]').forEach((b,j)=>b.onclick=()=>print(j-i));
 $('#prev').onclick=()=>print(-1);
 $('#next').onclick=()=>print(1);
 $('.index').onkeydown=e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();print(e.key==='ArrowRight'?1:-1)}
 };
 let x,y;
 stage.ontouchstart=e=>{x=e.touches[0].clientX;y=e.touches[0].clientY};
 stage.ontouchend=e=>{
  const t=e.changedTouches[0],dx=t.clientX-x;
  if(Math.abs(dx)>50 && Math.abs(dx)>Math.abs(t.clientY-y))print(dx>0?-1:1);
 };
 function demo(calc){
  if(ST.source==='jonli'&&ST.products.length&&!confirm('Namuna saqlangan jadvalingizni almashtiradi. Davom etasizmi?'))return;
  filt={q:'',mode:'all',cat:''};
  ST={...blank(),source:'namuna',suppliers:structuredClone(D.suppliers)};
  if(calc){ST.products=structuredClone(D.products);ST.invoices=structuredClone(D.invoices)}
  else runReq=true;
  save();go(calc?'tejash':'oqish');
 }
 $('#try').onclick=()=>demo(false);
 $('#calc').onclick=()=>demo(true);
 const progress=()=>$('#progress').style.transform='scaleX('+Math.min(1,scrollY/Math.max(1,document.body.scrollHeight-innerHeight))+')';
 addEventListener('scroll',progress,{passive:true});progress();
 cleanup=()=>{
  removeEventListener('scroll',progress);$('#progress').style.transform='';
  cancelAnimationFrame(frame);smooth?.destroy();ctx?.revert();
 };
 if(reduced||anchor)stamp(false);
 if(reduced)return;
 if(!anchor)print(0);
 auto=setInterval(()=>{
  if(!feed.isConnected||document.hidden||inkMedia.matches||stage.getBoundingClientRect().bottom<150||stage.matches(':hover,:focus-within')||$('.index').matches(':hover,:focus-within'))return;
  print(1);stamp(false);const lines=feed.querySelectorAll('.lines>div');lines.forEach((row,j)=>react(row,[{opacity:0,translate:'0 -4px'},{opacity:1,translate:'0 0'}],180,180+j*100));
 },9500);
 if(!(window.gsap && window.ScrollTrigger))return;
 gsap.registerPlugin(ScrollTrigger);
 if(window.Lenis && innerWidth>860 && matchMedia('(pointer:fine)').matches){
  smooth=new Lenis({lerp:.135});
  smooth.on('scroll',ScrollTrigger.update);
  const tick=t=>{smooth.raf(t);frame=requestAnimationFrame(tick)};
  frame=requestAnimationFrame(tick);
 }
 ctx=gsap.context(()=>{
  if(!anchor){
   gsap.from('.pitch > :not(h1)',{y:25,opacity:0,duration:.68,stagger:.065,ease:'power3.out'});
   gsap.from('.sun',{scale:.94,opacity:0,duration:.8,ease:'expo.out'});
   gsap.from('.machine',{y:-12,duration:.8,ease:'power3.out'});
  }
  gsap.to('.sun',{yPercent:14,ease:'none',scrollTrigger:{trigger:stage,start:'top 10%',end:'bottom top',scrub:true}});
  document.querySelectorAll('.stepsStory article,.rates article').forEach(el=>{
   gsap.from(el.children,{y:28,opacity:0,duration:.6,stagger:.095,scrollTrigger:{trigger:el,start:'top 86%',once:true}});
  });
  gsap.from('.offer i',{scaleX:0,stagger:.12,scrollTrigger:{trigger:'.offer',start:'top 95%',end:'bottom 54%',scrub:.4}});
 });
}

function render() {
  cleanup();cleanup=()=>{};toggleNav(false);
  document.querySelectorAll('.panel').forEach(p => p.parentElement.remove());
  let h = location.hash.slice(1) || 'bosh';
  let anchor = null;
  if (h === 'qanday' || h === 'narx') { anchor = h; h = 'bosh'; }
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
  view.querySelectorAll('label[for="fin"],label[for="iin"],label[for="rin"]').forEach(el=>{
    el.tabIndex=0;
    el.setAttribute('role','button');
    el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click()}};
  });
  if (inApp) $('#steps a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (h === 'oqish') (ST.source === 'jonli' ? runJonli : runNamuna)();
  if (anchor) document.getElementById(anchor)?.scrollIntoView(); else window.scrollTo(0, 0);
  dress();
  mountInk(h==="bosh");
  if(h==="bosh")bindHome(anchor);
}
addEventListener('hashchange', render);
addEventListener('claude:export', e => e.detail.setRows?.('#tbl', ST.products.map(p => ({ Tovar: p.name, ...Object.fromEntries(ST.suppliers.map(s => [s.name, p.offers[s.id]?.price ?? ''])) }))));
render();
}

