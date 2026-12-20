# Taqqos

**Ehtiyot qism do'konlari uchun ulgurji narxlarni taqqoslash.** Do'kon egasi yetkazib beruvchilardan kelgan tartibsiz narx ro'yxatlarini (qo'lda yozilgan ro'yxat rasmi, ruscha Excel, Telegram post) yuklaydi. AI ularni o'qib bitta jadvalga keltiradi, turli nom bilan yozilgan bir xil tovarni topadi, eng arzonini ko'rsatadi, o'tgan oy qancha ortiqcha to'langanini hisoblaydi va hozirgi yetkazib beruvchiga narxni tushirishni so'raydigan xat yozib beradi.

- **Jonli sayt (AI bilan):** https://claude.ai/artifact/9eJU4jmCM3mAStueei73Ji
- **Hackathon muammosi:** ro'yxatdagi 19-muammo (Savdo-sanoat palatasi: "bozordagi real narxlar bazasi yo'q, tadbirkor xaridda vaqt va pul yo'qotadi").

![Taqqos bosh sahifasi](rasmlar/1-bosh-sahifa.jpg)

<p align="center"><img src="rasmlar/11-telefonda.jpg" alt="Bosh sahifa telefonda" width="280"><br><sub>Telefonda ham ishlaydi, hech narsa o'rnatish shart emas.</sub></p>

> Rasmlardagi barcha yetkazib beruvchilar, narxlar va raqamlar **o'ylab topilgan namuna ma'lumot**.

---

## Qanday muammoni hal qiladi

Kichik do'kon 5-20 ta yetkazib beruvchidan tovar oladi. Har biri narxini o'z shaklida yuboradi: biri daftarga yozib rasmga oladi, biri ruscha Excel, biri Telegram kanalga post. Bir tovar har ro'yxatda boshqacha yoziladi ("Kolodka Old Nexia3", "Колодки тормозные передние Нексия 3", "Nexia 3 old kolodka"). Yuzlab tovarni qo'lda solishtirib bo'lmaydi, shuning uchun do'kon egasi umuman solishtirmaydi va ortiqcha to'laydi.

Asosiy fikr: do'kon yetkazib beruvchisini osongina almashtira olmaydi, chunki undan **nasiyaga** oladi. Shuning uchun Taqqos "boshqasiga o't" demaydi. U **"shu odamning o'zidan arzonroq ol"** deydi va savdolashish xatini tayyorlab beradi.

![Bir tovar, turli nomlar: AI nomi va zavod kodini tekshirib, moslarini birlashtiradi](rasmlar/8-qanday-ishlaydi.jpg)

## Foydalanuvchi yo'li (saytdagi 6 qadam)

| # | Sahifa | Nima bo'ladi |
|---|---|---|
| 1 | Ro'yxatlar | Rasm, Excel, CSV yoki matn fayllari yuklanadi (yoki "Namuna ro'yxatlar bilan sinash") |
| 2 | O'qish | Har fayl AI bilan o'qiladi, ekranda qator-qator chiqadi |
| 3 | Jadval | Bir xil tovarlar bitta qatorda, eng arzoni yashil. Ikkilangan moslik sariq: ega bir bosishda tasdiqlaydi, AI sababini oddiy tilda yozadi |
| 4 | Ortiqcha to'lov | Nakladnoy rasmi yuklanadi, har qator jadvaldagi tovarga bog'lanadi: "O'tgan oy X so'm ortiqcha to'langan" |
| 5 | Savdolashish xati | Hozirgi yetkazib beruvchida qimmatroq tovarlar tanlanadi, AI o'zbek yoki rus tilida Telegram xat yozadi (boshqa yetkazib beruvchining nomi aytilmaydi) |
| 6 | Natija | Javob kelsa natija qanday ko'rinishining namunasi (hozircha o'ylab topilgan javob, haqiqiy javob hali yo'q) |

Qo'shimcha: "Viloyat narxlari" sahifasi kelajakdagi anonim narx indeksining namunasi.

### Ekranlar

**1. Ro'yxatlarni yuklash.** Rasm, Excel, CSV yoki Telegram post tashlanadi.

![Ro'yxatlarni yuklash](rasmlar/2-royxat-yuklash.jpg)

**2. O'qish.** Har bir ro'yxat AI bilan o'qiladi va tovarlarga ajratiladi.

![Ro'yxatlar o'qildi](rasmlar/3-oqish.jpg)

**3. Jadval.** Bir xil tovar bitta qatorda, har tovarning eng arzon narxi ajratib ko'rsatilgan.

![Taqqoslash jadvali](rasmlar/4-jadval.jpg)

**4. Shubhali moslikni tasdiqlash.** AI ikkilangan joyda sababini oddiy tilda yozadi, ega "To'g'ri" yoki "Bu boshqa tovar" deydi.

![Moslikni tasdiqlash](rasmlar/5-tasdiqlash.jpg)

**5. Ortiqcha to'lov.** Nakladnoylardagi narx eng arzon narx bilan solishtiriladi.

![Ortiqcha to'lov hisobi](rasmlar/6-ortiqcha-tolov.jpg)

**6. Savdolashish xati.** Hozirgi yetkazib beruvchiga tayyor Telegram xat (boshqa yetkazib beruvchilarning nomi aytilmaydi).

![Savdolashish xati](rasmlar/7-savdolashish-xati.jpg)

**7. Natija.** Javob kelsa natija qanday ko'rinishining namunasi (o'ylab topilgan javob, haqiqiy javob hali yo'q).

![Natija](rasmlar/9-natija.jpg)

**Qo'shimcha: Viloyat narxlari.** Kelajakdagi anonim narx indeksining namunasi: narx kamida 5 do'konda bo'lsagina ko'rsatiladi.

![Viloyat narxlari](rasmlar/10-viloyat-narxlari.jpg)

## AI qayerda va qanday ishlatilgan

AI to'rtta joyda ishlaydi, qolgan hamma hisob (eng arzon narx, ortiqcha to'lov, tejash) oddiy JavaScript bilan qilinadi. Shunday qilib raqamlar har doim tekshiriladigan va takrorlanadigan bo'ladi.

1. **Ro'yxatni o'qish** (`EXTRACT`, `app.js`). Rasm to'g'ridan-to'g'ri modelga beriladi. Excel avval brauzerda SheetJS bilan CSV ga aylantiriladi, matn esa o'zi beriladi. Model qat'iy JSON qaytaradi: `{supplier, items:[{name, code, price}]}`. "152 ming", "152k" kabi yozuvlar so'mga aylantiriladi, dollar va narxsiz qatorlar tashlanadi.
2. **Bir xil tovarni topish** (`MATCH`). Barcha ro'yxatlarning qatorlari bitta so'rovda beriladi, model ularni guruhlaydi. Qoida: bir xil qism, mashina, tomon (old/orqa) va hajm; original va Xitoy nusxasi alohida guruh. Har guruhda `sure` (ishonchli yoki yo'q) va `reason` (nega bir tovar deb hisoblandi) bor. `sure=false` bo'lgan qatorlar jadvalda sariq bo'lib, egadan tasdiq so'raydi.
3. **Nakladnoyni o'qish** (`INVOICE`). Nakladnoy rasmi jadvaldagi tovar id'lariga bog'lanadi.
4. **Savdolashish xatini yozish** (`bindXat`, pastda batafsil). Xat oqim (streaming) bilan yoziladi; AI ishlamasa, tayyor andoza ishlatiladi.

Model natijasi har doim tekshiriladi: noto'g'ri JSON, narxsiz qator yoki bo'sh javob xato sifatida ko'rsatiladi va "Qayta urinish" tugmasi chiqadi. Hech bir guruhga kirmagan qator yo'qolmaydi, alohida tovar bo'lib qoladi.


### Xat yozish uchun AI'ga berilgan savdolashish qoidalari

Biz modelni o'zimiz o'qitmadik. Uning o'rniga har safar xat yozishdan oldin AI'ga yozma qoidalar beriladi (kodda: `app.js`, `bindXat` ichidagi `prompt`). Maqsad: yetkazib beruvchi narxni tushirishga rozi bo'lsin, lekin munosabat buzilmasin, chunki do'kon undan nasiyaga oladi.

| Ko'nikma | AI'ga berilgan qoida |
|---|---|
| Xushmuomalalik | Salom va hol-ahvol bilan boshlash, o'zbek savdogarlari bir-biriga yozgandek samimiy, «aka» deb murojaat |
| Munosabatni saqlash | Uzoq hamkorlik va nasiya uchun rahmat aytish, undan olishni davom ettirish niyatini aniq yozish |
| Dalil bilan ishontirish | Har tovar uchun aniq raqam: "sizda X, boshqa joyda Y". Taxmin va mubolag'a yo'q |
| Maxfiylik | Boshqa yetkazib beruvchining nomi aytilmaydi, faqat "boshqa joyda" |
| Talab emas, so'rov | "Yaqinlashtirib bera olasizmi?" Yetkazib beruvchiga ham foyda taklif qilinadi (kattaroq yoki muntazam buyurtma) |
| Qo'rqitmaslik | "Boshqasiga o'tamiz" deyilmaydi; faqat egasi "Qat'iy" ohangni tanlasa, bitta xushmuomala gap bilan |
| Aniq keyingi qadam | Xat javob muddati yoki yangi narx ro'yxatini so'rash bilan tugaydi |
| Telegram shakli | 4-6 gap va tovarlar ro'yxati; markdown, emoji, imzo yo'q |

Do'kon egasi o'zi ham tanlaydi: **ohang** (Yumshoq, Oddiy, Qat'iy) va **til** (o'zbekcha lotin yoki ruscha). Xat hech qachon o'zi yuborilmaydi: ega o'qiydi, kerak bo'lsa tuzatadi va o'zi yuboradi.

## Texnik tuzilish

Oddiy statik sayt: build, server yoki o'rnatish kerak emas.

| Fayl | Nima |
|---|---|
| `index.html` | Sahifa skeleti, shriftlar, SheetJS (Excel o'qish uchun) |
| `app.js` | Butun ilova (~830 qator): hash-routing (`#yuklash`, `#jadval`, ...), holat, AI so'rovlari, hisoblar, xat |
| `style.css` | Dizayn. Ranglar faylning boshida CSS o'zgaruvchilarda, dizayner ularni bitta joyda almashtiradi |
| `data.js` | Namuna ma'lumot: 5 yetkazib beruvchi, tovarlar, nakladnoylar (o'ylab topilgan) |
| `sinov-fayllar/` | Jonli o'qishni sinash uchun fayllar (pastda) |
| `rasmlar/` | README uchun sayt ekranlari |

- **Holat** brauzerning `localStorage`ida saqlanadi: sahifa yangilansa ham jadval yo'qolmaydi.
- **AI chaqiruvi** claude.ai Artifact muhitining `sample` imkoniyati orqali (`claude.use('sample')`). Shuning uchun API kalit kodda yo'q va to'lov tizimi kerak emas.
- **Xavfsizlik:** AI va fayldan kelgan har bir matn HTML ga qo'yilishidan oldin `esc()` bilan tozalanadi.
- **Demo xavfsizligi:** "Namuna" yo'li to'liq oflayn ishlaydi (internet uzilsa ham).

## Sinov fayllari (`sinov-fayllar/`)

Hammasi **o'ylab topilgan namuna**, haqiqiy do'kon yoki yetkazib beruvchiga tegishli emas. Ular haqiqiy hayotdagi formatlarni takrorlaydi:

| Fayl | Format | Nimani sinaydi |
|---|---|---|
| `sardor_qolda_yozilgan.jpg` | Daftarga qo'lda yozilgan ro'yxat rasmi | Qo'l yozuvini o'qish, qisqartmalar |
| `anvar_prays.xlsx` | Ruscha Excel prays | Rus tilidagi nomlar, zavod kodlari |
| `jasur_telegram_post.txt` | Telegram kanaldagi post | Emoji, "149 ming" kabi narxlar, o'zbekcha-ruscha aralash nomlar |
| `nakladnoy_anvar.jpg` | Nakladnoy (faktura) rasmi | "Ortiqcha to'lov" sahifasi uchun |

Sinash: jonli saytda "Ro'yxatlar" sahifasiga birinchi uchtasini tashlang va "Taqqoslash"ni bosing. Keyin "Ortiqcha to'lov" sahifasiga nakladnoyni tashlang.

## Ishga tushirish

**Jonli AI bilan:** yuqoridagi claude.ai havolasini oching (claude.ai hisobi kerak; birinchi marta AI uchun ruxsat so'raladi).

**Mahalliy, namuna ma'lumot bilan:**
```bash
git clone https://github.com/azizbekforgit-sudo/taqos.git
cd taqos
python3 -m http.server 8000   # keyin http://localhost:8000
```
yoki `index.html` ni brauzerda to'g'ridan-to'g'ri oching. Bu yerda "Namuna ro'yxatlar bilan sinash" yo'li to'liq ishlaydi.

## Hozir nima ishlaydi, nima reja (ochiq aytamiz)

**Ishlaydi:**
- Butun 6 qadamli yo'l namuna ma'lumot bilan (istalgan brauzerda)
- Rasm, Excel, CSV, matnni AI bilan jonli o'qish, guruhlash, nakladnoy o'qish, xat yozish (claude.ai sahifasida)
- Ortiqcha to'lov va tejash hisobi, tasdiqlash oqimi, xatni nusxalash

**Hali yo'q (keyingi qadamlar):**
- Telegram bot (do'kon egasi ro'yxatni botga uzatadi): asosiy kirish yo'li shu bo'ladi
- Ro'yxatdan o'tish va server tomonda ma'lumot bazasi (Postgres)
- Moslashtirishni ikki bosqichli qilish: avval zavod kodi bo'yicha aniq solishtirish, keyin qolganini AI hal qiladi; ega tasdiqlagan moslikni tizim eslab qoladi
- Moslik aniqligini 100 ta haqiqiy tovarda o'lchash
- "Viloyat narxlari" uchun haqiqiy anonim ma'lumot (faqat rozilik bergan do'konlar, kamida 5 do'kon bo'lgandagina)
- Mustaqil hosting: hozir AI faqat claude.ai sahifasida ishlaydi; o'z serverimizga ko'chirilganda Claude API serverdan chaqiriladi

**Ma'lumot haqida:** saytdagi yetkazib beruvchilar, narxlar va kodlar o'ylab topilgan va shunday belgilangan. Haqiqiy ro'yxatlar oilaviy avtoehtiyot qism do'konidan olinib, almashtiriladi.

## Pul modeli (qisqa)

Do'kon uchun bepul, toki Taqqos to'lovdan kamida 5 barobar ko'p pul tejatmaguncha; keyin oyiga 69-99 ming so'm. Keyinroq yetkazib beruvchilar (buyurtma uchun) va palata yoki banklar (viloyat narx hisobotlari uchun) to'laydi.

## Litsenziya va kutubxonalar

- [SheetJS](https://sheetjs.com) 0.18.5 (Excel o'qish), CDN orqali
- Shriftlar: Inter, Space Grotesk, Caveat (Google Fonts)
