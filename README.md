# Nasiya eslatuvchi Telegram bot

## Ishga tushirish
1. Node.js 18+ o'rnating (https://nodejs.org).
2. Telegramda @BotFather orqali bot yarating va tokenni oling.
3. Loyiha papkasida terminal (VS Code: Terminal → New Terminal):
   ```
   npm install
   copy .env.example .env     (Mac/Linux: cp .env.example .env)
   ```
4. `.env` faylini ochib `BOT_TOKEN=` ga tokenni, `DATABASE_URL=` ga Neon'dan olingan manzilni yozing.
5. `npm start`

## Qanday ishlaydi
- Admin: /start → «Do'kon egasiman» → do'kon nomini yozadi.
- Boshqa admin: «Kod orqali qo'shilish» (kod: ⚙️ Sozlamalar).
- ➕ Nasiya qo'shish: ism → telefon → summa (300000 / 300min) → muddat → izoh.
- Muddat kuni 09:00 (Toshkent) qarzdorga bot xabar yuboradi, admin'ga esa kunlik hisobot boradi.
- 📋 Nasiya qarzdorlar: jadval; raqamni bosib → «To'landi» / qisman to'lov / muddatni o'zgartirish.
- 🔍 Qidirish: ism yoki raqam bo'yicha.

## MUHIM
Telegram bot telefon raqami orqali odamga o'zi yoza olmaydi. Qarzdor botga bir marta kirib,
«Raqamni yuborish» tugmasini bosishi kerak. Admin nasiya qo'shganda bot ulanish havolasini
ko'rsatadi (⚙️ Sozlamalarda ham bor). Ulanmagan mijozlar uchun admin'ga 09:00 da
«qo'ng'iroq qiling» deb bildiriladi.

## Doimiy ishlashi uchun
VPS/serverda: `npm i -g pm2 && pm2 start src/index.js --name nasiya-bot && pm2 save`
Ma'lumotlar PostgreSQL (Neon) da saqlanadi, Render qayta ishga tushsa ham yo'qolmaydi.
Render'da: Environment bo'limiga BOT_TOKEN va DATABASE_URL ni qo'shing.
