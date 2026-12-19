require("dotenv").config();
const http = require("http");
const { Telegraf, Markup, session } = require("telegraf");
const cron = require("node-cron");
const db = require("./db");
const U = require("./utils");
const { esc, fmt } = U;

if (!process.env.BOT_TOKEN) {
  console.error(
    "❌ .env faylida BOT_TOKEN topilmadi. .env.example ni .env ga nusxalab, tokenni yozing.",
  );
  process.exit(1);
}

const REMIND_HOUR = parseInt(process.env.REMIND_HOUR || "9", 10);
const OVERDUE_EVERY = Math.max(
  1,
  parseInt(process.env.OVERDUE_EVERY_DAYS || "3", 10),
);
const PAGE = 10;
let BOT_USERNAME = "";

const bot = new Telegraf(process.env.BOT_TOKEN);
bot.use(session());
bot.use((ctx, next) => {
  if (!ctx.session) ctx.session = {};
  return next();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────────────────── Tugmalar
const BTN = {
  add: "➕ Nasiya qo'shish",
  list: "📋 Nasiya qarzdorlar",
  search: "🔍 Qidirish",
  today: "📅 Bugungi to'lovlar",
  stats: "📊 Statistika",
  settings: "⚙️ Sozlamalar",
  cancel: "❌ Bekor qilish",
  admin: "🏪 Do'kon egasiman (admin)",
  cust: "👤 Qarzdorman / mijozman",
  myDebts: "📒 Mening qarzlarim",
  newShop: "🆕 Yangi do'kon ochish",
  joinShop: "🔑 Kod orqali do'konga qo'shilish",
};
const adminKb = Markup.keyboard([
  [BTN.add, BTN.list],
  [BTN.search, BTN.today],
  [BTN.stats, BTN.settings],
]).resize();
const custKb = Markup.keyboard([[BTN.myDebts]]).resize();
const cancelKb = Markup.keyboard([[BTN.cancel]]).resize();
const roleKb = Markup.keyboard([[BTN.admin], [BTN.cust]]).resize();
const shopKb = Markup.keyboard([
  [BTN.newShop],
  [BTN.joinShop],
  [BTN.cancel],
]).resize();
const contactKb = Markup.keyboard([
  [Markup.button.contactRequest("📱 Raqamni yuborish")],
  [BTN.cancel],
]).resize();

const reset = (ctx) => {
  ctx.session.step = null;
  ctx.session.data = null;
};
const cb = (t, d) => Markup.button.callback(t, d);
const HTML = { parse_mode: "HTML" };

async function show(ctx, text, kb, edit) {
  const extra = { ...HTML, ...(kb || {}) };
  if (edit) {
    try {
      return await ctx.editMessageText(text, extra);
    } catch (e) {
      if (String(e.description || e.message).includes("not modified")) return;
    }
  }
  return ctx.reply(text, extra);
}

async function sendTo(tgId, text) {
  try {
    await bot.telegram.sendMessage(tgId, text, HTML);
    return true;
  } catch (e) {
    return false;
  }
}

// ───────────────────────── Bosh sahifalar
function adminHome(ctx, a, text) {
  return ctx.reply(
    text || `🏪 <b>${esc(a.shop_name)}</b>\nKerakli bo'limni tanlang 👇`,
    { ...HTML, ...adminKb },
  );
}
function custHome(ctx, text) {
  return ctx.reply(text || "👤 Qarzlaringizni ko‘rish uchun tugmani bosing.", {
    ...HTML,
    ...custKb,
  });
}
function welcome(ctx) {
  return ctx.reply(
    `👋 Assalomu alaykum!\n\n<b>Nasiya eslatuvchi bot</b>ga xush kelibsiz.\n\n` +
      `🏪 Do'kon egalari — nasiyalarni yozib boradi, bot qarzdorlarga o'z vaqtida eslatma yuboradi.\n` +
      `👤 Mijozlar — qarz muddatini unutmaslik uchun botga ulanadi.\n\nSiz kimsiz?`,
    { ...HTML, ...roleKb },
  );
}
function home(ctx) {
  reset(ctx);
  const a = db.getAdmin(ctx.from.id);
  if (a) return adminHome(ctx, a);
  if (db.getCustomer(ctx.from.id)) return custHome(ctx);
  return welcome(ctx);
}
const askContact = (ctx) =>
  ctx.reply(
    "📱 Eslatmalar sizga kelishi uchun telefon raqamingizni yuboring.\n\nPastdagi tugmani bosing 👇 (do'kon sizni shu raqam bilan yozgan bo'lishi kerak).",
    contactKb,
  );

// ───────────────────────── /start
bot.start((ctx) => {
  reset(ctx);
  const payload = (ctx.startPayload || "").trim();
  if (payload === "c") return askContact(ctx); // mijoz havolasi
  return home(ctx);
});
bot.command("help", (ctx) =>
  ctx.reply(
    "ℹ️ Yordam\n\n/start — bosh menyu\n/qarzim — mening qarzlarim (mijozlar uchun)\n\n" +
      "Admin: nasiya qo'shing, bot esa to'lov kuni ertalab 9:00 da qarzdorga eslatma yuboradi.\n" +
      "Eslatma kelishi uchun qarzdor botga kirib, telefon raqamini yuborgan bo'lishi kerak.",
  ),
);
bot.command("qarzim", (ctx) => myDebts(ctx));
bot.hears(BTN.cancel, (ctx) => home(ctx));

// ───────────────────────── Rol tanlash va ro'yxatdan o'tish
bot.hears(BTN.admin, (ctx) => {
  reset(ctx);
  const a = db.getAdmin(ctx.from.id);
  if (a) return adminHome(ctx, a);
  return ctx.reply("🏪 Do'kon uchun ro'yxatdan o'ting:", shopKb);
});
bot.hears(BTN.newShop, (ctx) => {
  ctx.session.step = "shopname";
  return ctx.reply(
    "🏪 Do'koningiz nomini yozing (masalan: <i>Bahor market</i>).\nShu nom qarzdorlarga yuboriladigan xabarda ko'rinadi.",
    { ...HTML, ...cancelKb },
  );
});
bot.hears(BTN.joinShop, (ctx) => {
  ctx.session.step = "joincode";
  return ctx.reply(
    "🔑 Do'kon kodini yozing.\nKodni do'kon egasi «⚙️ Sozlamalar» bo'limidan oladi.",
    cancelKb,
  );
});
bot.hears(BTN.cust, (ctx) => {
  reset(ctx);
  const c = db.getCustomer(ctx.from.id);
  if (c) return myDebts(ctx);
  return askContact(ctx);
});

bot.on("contact", async (ctx) => {
  const ct = ctx.message.contact;
  if (ct.user_id !== ctx.from.id)
    return ctx.reply("❗ Iltimos, faqat o‘zingizning raqamingizni yuboring.");
  const phone = U.normPhone(ct.phone_number);
  if (!phone)
    return ctx.reply("❗ Faqat O'zbekiston raqamlari (+998) qabul qilinadi.");
  db.saveCustomer(ctx.from.id, phone, ctx.from.first_name || "");
  reset(ctx);
  await custHome(
    ctx,
    `✅ Raqamingiz saqlandi: <b>${U.fmtPhone(phone)}</b>\nEndi nasiya muddatlari haqida eslatma olasiz.`,
  );
  return myDebts(ctx);
});

function myDebts(ctx) {
  const c = db.getCustomer(ctx.from.id);
  if (!c) return askContact(ctx);
  const rows = db.debtsByPhone(c.phone);
  if (!rows.length) return custHome(ctx, "🎉 Sizda to'lanmagan nasiya yo'q.");
  const total = rows.reduce((s, d) => s + d.amount - d.paid, 0);
  const t = U.today();
  const lines = rows.map((d) => {
    const late = d.due_date < t ? " ⚠️ <b>muddati o‘tgan</b>" : "";
    return `🏪 <b>${esc(d.shop_name)}</b>\n   💰 ${fmt(d.amount - d.paid)} so'm\n   📅 Muddat: ${U.fmtDate(d.due_date)}${late}`;
  });
  return custHome(
    ctx,
    `📒 <b>Sizning nasiyalaringiz</b>\n\n${lines.join("\n\n")}\n\n<b>Jami: ${fmt(total)} so'm</b>`,
  );
}
bot.hears(BTN.myDebts, (ctx) => {
  reset(ctx);
  return myDebts(ctx);
});

// ───────────────────────── Admin tekshiruvi
const admin = (fn) => async (ctx) => {
  const a = db.getAdmin(ctx.from.id);
  if (!a)
    return ctx.reply(
      "❗ Avval /start bosib, do'kon sifatida ro'yxatdan o'ting.",
    );
  reset(ctx);
  return fn(ctx, a);
};
const adminCb = (fn) => async (ctx) => {
  const a = db.getAdmin(ctx.from.id);
  await ctx.answerCbQuery().catch(() => {});
  if (!a) return;
  return fn(ctx, a);
};

// ───────────────────────── Jadval va kartochka
function table(rows, offset) {
  const t = U.today();
  const head =
    "  №" + " " + "Ism".padEnd(9) + " " + "Qarz".padStart(9) + " " + "Telefon";
  const lines = rows.map((d, i) => {
    const mark = d.due_date < t ? "!" : " ";
    const n = String(offset + i + 1).padStart(2, " ");
    return `${mark}${n} ${U.cut(d.debtor_name, 9).padEnd(9)} ${fmt(d.amount - d.paid).padStart(9)} ${d.phone}`;
  });
  return `<pre>${esc(head)}\n${esc(lines.join("\n"))}</pre>`;
}
function numberButtons(rows, offset, page) {
  const btns = rows.map((d, i) =>
    cb(String(offset + i + 1), `d:${d.id}:${page}`),
  );
  const out = [];
  for (let i = 0; i < btns.length; i += 5) out.push(btns.slice(i, i + 5));
  return out;
}

async function showList(ctx, a, page = 0, edit = false) {
  const total = db.countOpen(a.shop_id);
  if (!total)
    return show(ctx, "🎉 Hozircha nasiya qarzdorlar yo'q.", null, edit);
  const maxPage = Math.ceil(total / PAGE) - 1;
  page = Math.min(Math.max(page, 0), maxPage);
  const offset = page * PAGE;
  const rows = db.listOpen(a.shop_id, offset, PAGE);
  const nav = [];
  if (page > 0) nav.push(cb("◀️ Oldingi", `list:${page - 1}`));
  if (maxPage > 0) nav.push(cb(`${page + 1}/${maxPage + 1}`, "noop"));
  if (page < maxPage) nav.push(cb("Keyingi ▶️", `list:${page + 1}`));
  const kb = Markup.inlineKeyboard([
    ...numberButtons(rows, offset, page),
    ...(nav.length ? [nav] : []),
  ]);
  const text =
    `📋 <b>Nasiya qarzdorlar</b> — ${total} ta\n💰 Jami qarz: <b>${fmt(db.sumOpen(a.shop_id))} so'm</b>\n\n` +
    `${table(rows, offset)}\n<i>! — muddati o'tgan</i>\nBatafsil ko'rish va «To'landi» belgilash uchun raqamni bosing 👇`;
  return show(ctx, text, kb, edit);
}

function cardText(d) {
  const rem = d.amount - d.paid;
  const diff = U.diffDays(d.due_date, U.today());
  const when =
    diff > 0
      ? `${diff} kun qoldi`
      : diff === 0
        ? "bugun!"
        : `${-diff} kun kechikdi ⚠️`;
  const linked = db.customerByPhone(d.phone)
    ? "✅ botga ulangan (eslatma boradi)"
    : "📵 botga ulanmagan (eslatma bormaydi)";
  return (
    `👤 <b>${esc(d.debtor_name)}</b>\n📞 ${U.fmtPhone(d.phone)}\n` +
    `💰 Qarz: <b>${fmt(d.amount)}</b> so'm\n` +
    (d.paid > 0
      ? `💵 To'langan: ${fmt(d.paid)} so'm\n🧾 Qoldiq: <b>${fmt(rem)}</b> so'm\n`
      : "") +
    `📅 Muddat: <b>${U.fmtDate(d.due_date)}</b> (${when})\n` +
    (d.note ? `📝 ${esc(d.note)}\n` : "") +
    `🔔 ${linked}`
  );
}
function cardKb(d, p) {
  const rows = [
    [
      cb("✅ To'landi", `pay:${d.id}:${p}`),
      cb("💵 Qisman to'lov", `part:${d.id}:${p}`),
    ],
    [
      cb("📅 Muddatni o'zgartirish", `due:${d.id}:${p}`),
      cb("📨 Eslatma yuborish", `rem:${d.id}:${p}`),
    ],
    [cb("🗑 O'chirish", `del:${d.id}:${p}`)],
  ];
  if (p >= 0) rows.push([cb("◀️ Ro'yxatga qaytish", `list:${p}`)]);
  return Markup.inlineKeyboard(rows);
}
const sendCard = (ctx, d, p = -1, edit = false) =>
  show(ctx, cardText(d), cardKb(d, p), edit);

// ───────────────────────── Admin menyulari
bot.hears(
  BTN.list,
  admin((ctx, a) => showList(ctx, a, 0)),
);
bot.action(
  /^list:(\d+)$/,
  adminCb((ctx, a) => showList(ctx, a, +ctx.match[1], true)),
);
bot.action("noop", (ctx) => ctx.answerCbQuery());

bot.hears(
  BTN.today,
  admin(async (ctx, a) => {
    const rows = db.dueForShop(a.shop_id, U.today(), 20);
    if (!rows.length)
      return ctx.reply(
        "✅ Bugun to'lov kuni kelgan yoki muddati o'tgan nasiya yo'q.",
      );
    const kb = Markup.inlineKeyboard(numberButtons(rows, 0, -1));
    return ctx.reply(
      `📅 <b>Bugungi va muddati o'tgan nasiyalar</b>\n\n${table(rows, 0)}\nBatafsil uchun raqamni bosing 👇`,
      { ...HTML, ...kb },
    );
  }),
);

bot.hears(
  BTN.stats,
  admin((ctx, a) => {
    const s = db.stats(a.shop_id, U.today());
    return ctx.reply(
      `📊 <b>${esc(a.shop_name)}</b> — statistika\n\n` +
        `📋 Ochiq nasiyalar: <b>${s.open.c}</b> ta — ${fmt(s.open.s)} so'm\n` +
        `📅 Bugun muddati: <b>${s.today.c}</b> ta — ${fmt(s.today.s)} so'm\n` +
        `⚠️ Muddati o'tgan: <b>${s.overdue.c}</b> ta — ${fmt(s.overdue.s)} so'm\n\n` +
        `✅ Yopilgan nasiyalar: ${s.closed} ta\n💵 Jami undirilgan: ${fmt(s.collected)} so'm`,
      HTML,
    );
  }),
);

bot.hears(
  BTN.search,
  admin((ctx) => {
    ctx.session.step = "search";
    return ctx.reply("🔍 Qarzdor ismi yoki telefon raqamini yozing:", cancelKb);
  }),
);

bot.hears(
  BTN.settings,
  admin((ctx, a) => {
    const n = db.adminsOfShop(a.shop_id).length;
    return ctx.reply(
      `⚙️ <b>Sozlamalar</b>\n\n🏪 Do'kon: <b>${esc(a.shop_name)}</b>\n👥 Adminlar: ${n} ta\n` +
        `🔑 Do'kon kodi: <code>${a.shop_code}</code>\n<i>Boshqa admin shu kod bilan «Kod orqali qo'shilish» orqali sizning do'koningizga ulanadi.</i>\n\n` +
        `🔔 Eslatmalar har kuni soat ${REMIND_HOUR}:00 da (Toshkent vaqti) yuboriladi.` +
        (BOT_USERNAME
          ? `\n\n🔗 Mijozlar uchun havola:\nhttps://t.me/${BOT_USERNAME}?start=c`
          : ""),
      {
        ...HTML,
        ...Markup.inlineKeyboard([
          [cb("✏️ Do'kon nomini o'zgartirish", "set:rename")],
          [cb("📤 Hisobotni yuklab olish (CSV)", "set:csv")],
          [cb("🚪 Do'kondan chiqish", "set:leave")],
        ]),
      },
    );
  }),
);
bot.action(
  "set:rename",
  adminCb((ctx) => {
    ctx.session.step = "rename";
    return ctx.reply("✏️ Yangi do'kon nomini yozing:", cancelKb);
  }),
);
bot.action(
  "set:csv",
  adminCb(async (ctx, a) => {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = "ID,Ism,Telefon,Summa,Tolangan,Qoldiq,Muddat,Holat,Izoh";
    const rows = db
      .allForExport(a.shop_id)
      .map((d) =>
        [
          d.id,
          q(d.debtor_name),
          "+998" + d.phone,
          d.amount,
          d.paid,
          d.amount - d.paid,
          d.due_date,
          d.status === "paid" ? "tolangan" : "ochiq",
          q(d.note),
        ].join(","),
      );
    const buf = Buffer.from("\uFEFF" + [head, ...rows].join("\n"), "utf8");
    return ctx.replyWithDocument({
      source: buf,
      filename: `nasiya_${U.today()}.csv`,
    });
  }),
);
bot.action(
  "set:leave",
  adminCb((ctx) =>
    ctx.reply(
      "🚪 Rostdan ham do'kondan chiqasizmi? Nasiyalar o'chmaydi, boshqa adminlarda qoladi.",
      Markup.inlineKeyboard([
        [cb("Ha, chiqaman", "set:leaveok"), cb("Yo'q", "noop")],
      ]),
    ),
  ),
);
bot.action(
  "set:leaveok",
  adminCb(async (ctx, a) => {
    db.leaveShop(ctx.from.id);
    reset(ctx);
    await ctx.reply("✅ Do‘kondan chiqdingiz.", Markup.removeKeyboard());
    return welcome(ctx);
  }),
);

// ───────────────────────── Nasiya qo'shish (bosqichma-bosqich)
bot.hears(
  BTN.add,
  admin((ctx) => {
    ctx.session.step = "n_name";
    ctx.session.data = {};
    return ctx.reply(
      "➕ <b>Yangi nasiya</b>\n\n1/5 — Qarzdorning <b>ismini</b> yozing:",
      { ...HTML, ...cancelKb },
    );
  }),
);

const dueButtons = Markup.inlineKeyboard([
  [cb("Bugun", "nd:0"), cb("Ertaga", "nd:1"), cb("3 kun", "nd:3")],
  [cb("7 kun", "nd:7"), cb("14 kun", "nd:14"), cb("30 kun", "nd:30")],
]);
const askNote = (ctx) => {
  ctx.session.step = "n_note";
  return ctx.reply(
    "5/5 — Izoh yozing (masalan, nima olgani) yoki «-» yuboring:",
    cancelKb,
  );
};
bot.action(
  /^nd:(\d+)$/,
  adminCb(async (ctx) => {
    if (ctx.session.step !== "n_due") return;
    ctx.session.data.due = U.addDays(U.today(), +ctx.match[1]);
    await ctx.editMessageReplyMarkup().catch(() => {});
    return askNote(ctx);
  }),
);

async function summary(ctx) {
  const d = ctx.session.data;
  ctx.session.step = "n_confirm";
  return ctx.reply(
    `📝 <b>Tekshiring:</b>\n\n👤 ${esc(d.name)}\n📞 ${U.fmtPhone(d.phone)}\n💰 ${fmt(d.amount)} so'm\n📅 Muddat: ${U.fmtDate(d.due)}\n` +
      (d.note ? `📝 ${esc(d.note)}\n` : ""),
    {
      ...HTML,
      ...Markup.inlineKeyboard([
        [cb("✅ Saqlash", "nsave"), cb("❌ Bekor", "ncancel")],
      ]),
    },
  );
}
bot.action(
  "ncancel",
  adminCb(async (ctx, a) => {
    reset(ctx);
    await ctx.editMessageText("❌ Bekor qilindi.").catch(() => {});
    return adminHome(ctx, a);
  }),
);
bot.action(
  "nsave",
  adminCb(async (ctx, a) => {
    const d = ctx.session.data;
    if (ctx.session.step !== "n_confirm" || !d)
      return ctx
        .editMessageText("⏳ Eskirgan. Qaytadan boshlang.")
        .catch(() => {});
    const id = db.addDebt({
      shop_id: a.shop_id,
      name: d.name,
      phone: d.phone,
      amount: d.amount,
      due: d.due,
      note: d.note,
      created_by: ctx.from.id,
    });
    reset(ctx);
    const cust = db.customerByPhone(d.phone);
    let info;
    if (cust) {
      const ok = await sendTo(
        cust.tg_id,
        `📝 <b>${esc(a.shop_name)}</b> do'konidan sizga nasiya yozildi.\n\n💰 Summa: <b>${fmt(d.amount)} so'm</b>\n📅 To'lov muddati: <b>${U.fmtDate(d.due)}</b>\n\nMuddat kuni ertalab sizga eslatma yuboriladi.`,
      );
      info = ok
        ? "🔔 Mijozga xabar yuborildi."
        : "⚠️ Mijozga xabar yuborib bo‘lmadi (botni bloklagan bo‘lishi mumkin).";
    } else {
      info =
        "📵 Bu mijoz hali botga ulanmagan, shuning uchun eslatma bormaydi.\nUnga havolani yuboring:" +
        (BOT_USERNAME ? `\nhttps://t.me/${BOT_USERNAME}?start=c` : "");
    }
    await ctx
      .editMessageText(
        `✅ Saqlandi: <b>${esc(d.name)}</b> — ${fmt(d.amount)} so'm, muddat ${U.fmtDate(d.due)}\n\n${info}`,
        { ...HTML, disable_web_page_preview: true },
      )
      .catch(() => {});
    return adminHome(ctx, a);
  }),
);

// ───────────────────────── Kartochka amallari
bot.action(
  /^d:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d || d.status !== "open")
      return show(
        ctx,
        "Bu nasiya topilmadi (allaqachon yopilgan bo‘lishi mumkin).",
        null,
        true,
      );
    const p = +ctx.match[2];
    return sendCard(ctx, d, p, true);
  }),
);

bot.action(
  /^pay:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d || d.status !== "open") return;
    return show(
      ctx,
      `✅ <b>${esc(d.debtor_name)}</b> — ${fmt(d.amount - d.paid)} so'm to'liq to'landimi?\nTasdiqlasangiz, qarzdorlar ro'yxatidan olib tashlanadi.`,
      Markup.inlineKeyboard([
        [
          cb("✅ Ha, to‘landi", `payok:${d.id}:${ctx.match[2]}`),
          cb("◀️ Orqaga", `d:${d.id}:${ctx.match[2]}`),
        ],
      ]),
      true,
    );
  }),
);
bot.action(
  /^payok:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d || d.status !== "open")
      return show(ctx, "Bu nasiya allaqachon yopilgan.", null, true);
    const rem = d.amount - d.paid;
    db.markPaid(d.id);
    const p = +ctx.match[2];
    const cust = db.customerByPhone(d.phone);
    if (cust)
      await sendTo(
        cust.tg_id,
        `✅ <b>${esc(a.shop_name)}</b>: ${fmt(rem)} so'm to'lovingiz qabul qilindi. Rahmat! 🙏`,
      );
    return show(
      ctx,
      `✅ <b>${esc(d.debtor_name)}</b> — ${fmt(rem)} so'm to'landi va ro'yxatdan olib tashlandi.`,
      p >= 0
        ? Markup.inlineKeyboard([[cb("◀️ Ro'yxatga qaytish", `list:${p}`)]])
        : null,
      true,
    );
  }),
);

bot.action(
  /^part:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d || d.status !== "open") return;
    ctx.session.step = "partial";
    ctx.session.data = { id: d.id, p: +ctx.match[2] };
    return ctx.reply(
      `💵 <b>${esc(d.debtor_name)}</b> qancha to'ladi? (qoldiq: ${fmt(d.amount - d.paid)} so'm)\nMasalan: <code>100000</code> yoki <code>100min</code>`,
      { ...HTML, ...cancelKb },
    );
  }),
);

bot.action(
  /^due:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const id = +ctx.match[1],
      p = ctx.match[2];
    const d = db.getDebt(id, a.shop_id);
    if (!d) return;
    return show(
      ctx,
      `📅 <b>${esc(d.debtor_name)}</b> uchun yangi muddatni tanlang:`,
      Markup.inlineKeyboard([
        [
          cb("Ertaga", `dueset:${id}:1:${p}`),
          cb("3 kun", `dueset:${id}:3:${p}`),
          cb("7 kun", `dueset:${id}:7:${p}`),
        ],
        [
          cb("14 kun", `dueset:${id}:14:${p}`),
          cb("30 kun", `dueset:${id}:30:${p}`),
        ],
        [cb("✍️ Sanani o‘zim yozaman", `duetxt:${id}:${p}`)],
        [cb("◀️ Orqaga", `d:${id}:${p}`)],
      ]),
      true,
    );
  }),
);
bot.action(
  /^dueset:(\d+):(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d) return;
    db.setDue(d.id, U.addDays(U.today(), +ctx.match[2]));
    return sendCard(ctx, db.getDebt(d.id, a.shop_id), +ctx.match[3], true);
  }),
);
bot.action(
  /^duetxt:(\d+):(-?\d+)$/,
  adminCb(async (ctx) => {
    ctx.session.step = "duetxt";
    ctx.session.data = { id: +ctx.match[1], p: +ctx.match[2] };
    return ctx.reply(
      "✍️ Sanani yozing: <code>25.12.2026</code> yoki <code>25.12</code>",
      { ...HTML, ...cancelKb },
    );
  }),
);

bot.action(/^rem:(\d+):(-?\d+)$/, async (ctx) => {
  const a = db.getAdmin(ctx.from.id);
  if (!a) return ctx.answerCbQuery();
  const d = db.getDebt(+ctx.match[1], a.shop_id);
  if (!d || d.status !== "open") return ctx.answerCbQuery();
  const ok = await remindDebt(d, "manual");
  return ctx.answerCbQuery(
    ok
      ? "✅ Eslatma yuborildi"
      : "📵 Mijoz botga ulanmagan — unga qo‘ng‘iroq qiling",
    { show_alert: !ok },
  );
});

bot.action(
  /^del:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (!d) return;
    return show(
      ctx,
      `🗑 <b>${esc(d.debtor_name)}</b> nasiyasini butunlay o'chirasizmi?\n<i>(Agar qarz to'langan bo'lsa, «To'landi» tugmasidan foydalaning.)</i>`,
      Markup.inlineKeyboard([
        [
          cb("🗑 Ha, o'chirish", `delok:${d.id}:${ctx.match[2]}`),
          cb("◀️ Orqaga", `d:${d.id}:${ctx.match[2]}`),
        ],
      ]),
      true,
    );
  }),
);
bot.action(
  /^delok:(\d+):(-?\d+)$/,
  adminCb(async (ctx, a) => {
    const d = db.getDebt(+ctx.match[1], a.shop_id);
    if (d) db.deleteDebt(d.id);
    const p = +ctx.match[2];
    return show(
      ctx,
      "🗑 Nasiya o'chirildi.",
      p >= 0
        ? Markup.inlineKeyboard([[cb("◀️ Ro'yxatga qaytish", `list:${p}`)]])
        : null,
      true,
    );
  }),
);

// ───────────────────────── Matnli javoblar (bosqichlar)
bot.on("text", async (ctx) => {
  const s = ctx.session;
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return;
  const a = db.getAdmin(ctx.from.id);
  const fromName = ctx.from.first_name || "";

  switch (s.step) {
    case "shopname": {
      if (text.length < 2 || text.length > 40)
        return ctx.reply("❗ Do'kon nomi 2–40 belgidan iborat bo'lsin.");
      db.createShop(text, ctx.from.id, fromName);
      reset(ctx);
      const na = db.getAdmin(ctx.from.id);
      await adminHome(
        ctx,
        na,
        `✅ <b>${esc(na.shop_name)}</b> ro'yxatdan o'tdi!\n\n🔑 Do'kon kodi: <code>${na.shop_code}</code>\n(boshqa adminlarni qo'shish uchun)\n\nEndi «${BTN.add}» tugmasi orqali nasiya yozishingiz mumkin.`,
      );
      return;
    }
    case "joincode": {
      const shop = db.joinShop(text, ctx.from.id, fromName);
      if (!shop)
        return ctx.reply(
          "❗ Bunday kod topilmadi. Qaytadan kiriting yoki «❌ Bekor qilish» ni bosing.",
        );
      reset(ctx);
      return adminHome(
        ctx,
        db.getAdmin(ctx.from.id),
        `✅ Siz <b>${esc(shop.name)}</b> do'koniga admin sifatida qo'shildingiz.`,
      );
    }
    case "rename": {
      if (!a) return;
      if (text.length < 2 || text.length > 40)
        return ctx.reply("❗ Nom 2–40 belgidan iborat bo'lsin.");
      db.renameShop(a.shop_id, text);
      reset(ctx);
      return adminHome(
        ctx,
        db.getAdmin(ctx.from.id),
        "✅ Do'kon nomi o'zgartirildi.",
      );
    }
    case "n_name":
      if (text.length < 2 || text.length > 60)
        return ctx.reply("❗ Ism 2–60 belgidan iborat bo'lsin.");
      s.data.name = text;
      s.step = "n_phone";
      return ctx.reply(
        "2/5 — <b>Telefon raqamini</b> yozing:\nMasalan: <code>902326297</code> yoki <code>+998902326297</code>",
        HTML,
      );
    case "n_phone": {
      const p = U.normPhone(text);
      if (!p)
        return ctx.reply(
          "❗ Raqam noto‘g‘ri. 9 ta raqam kiriting, masalan: <code>902326297</code>",
          HTML,
        );
      s.data.phone = p;
      s.step = "n_amount";
      return ctx.reply(
        "3/5 — Qarz <b>summasini</b> yozing:\nMasalan: <code>300000</code>, <code>300 000</code> yoki <code>300min</code>",
        HTML,
      );
    }
    case "n_amount": {
      const n = U.parseAmount(text);
      if (!n)
        return ctx.reply(
          "❗ Summa tushunarsiz. Masalan: <code>300000</code> yoki <code>300min</code>",
          HTML,
        );
      s.data.amount = n;
      s.step = "n_due";
      return ctx.reply(
        `4/5 — Qachon to'laydi? (${fmt(n)} so'm)\nTugmani bosing yoki sanani yozing (<code>25.12.2026</code>, <code>25.12</code>, <i>ertaga</i>):`,
        { ...HTML, ...dueButtons },
      );
    }
    case "n_due": {
      const dt = U.parseDate(text);
      if (!dt)
        return ctx.reply(
          "❗ Sana tushunarsiz. Masalan: <code>25.12.2026</code>, <code>25.12</code> yoki <i>ertaga</i>",
          HTML,
        );
      if (dt < U.today())
        return ctx.reply("❗ O'tib ketgan sanani kiritib bo'lmaydi.");
      s.data.due = dt;
      return askNote(ctx);
    }
    case "n_note":
      s.data.note = text === "-" ? null : text.slice(0, 200);
      return summary(ctx);
    case "search": {
      if (!a) return;
      const rows = db.search(a.shop_id, text);
      if (!rows.length)
        return ctx.reply(
          "🔍 Hech narsa topilmadi. Boshqa ism yoki raqam yozing:",
        );
      for (const d of rows) await sendCard(ctx, d, -1);
      return;
    }
    case "partial": {
      if (!a) return;
      const d = db.getDebt(s.data.id, a.shop_id);
      if (!d || d.status !== "open") {
        reset(ctx);
        return ctx.reply("Nasiya topilmadi.");
      }
      const n = U.parseAmount(text);
      const rem = d.amount - d.paid;
      if (!n)
        return ctx.reply(
          "❗ Summa tushunarsiz. Masalan: <code>100000</code>",
          HTML,
        );
      if (n > rem)
        return ctx.reply(
          `❗ Qoldiq ${fmt(rem)} so'm. Undan oshiq kiritib bo'lmaydi.`,
        );
      const p = s.data.p;
      const nd = db.addPayment(d.id, n);
      reset(ctx);
      const cust = db.customerByPhone(d.phone);
      if (nd.status === "paid") {
        if (cust)
          await sendTo(
            cust.tg_id,
            `✅ <b>${esc(a.shop_name)}</b>: qarzingiz to'liq yopildi. Rahmat! 🙏`,
          );
        return adminHome(
          ctx,
          a,
          `✅ ${esc(d.debtor_name)} qarzini to'liq to'ladi va ro'yxatdan olib tashlandi.`,
        );
      }
      if (cust)
        await sendTo(
          cust.tg_id,
          `💵 <b>${esc(a.shop_name)}</b>: ${fmt(n)} so'm to'lovingiz qabul qilindi.\n🧾 Qolgan qarz: <b>${fmt(nd.amount - nd.paid)} so'm</b>`,
        );
      await adminHome(ctx, a, `✅ ${fmt(n)} so'm qabul qilindi.`);
      return sendCard(ctx, nd, p);
    }
    case "duetxt": {
      if (!a) return;
      const dt = U.parseDate(text);
      if (!dt)
        return ctx.reply(
          "❗ Sana tushunarsiz. Masalan: <code>25.12.2026</code>",
          HTML,
        );
      if (dt < U.today())
        return ctx.reply("❗ O'tib ketgan sanani kiritib bo'lmaydi.");
      const d = db.getDebt(s.data.id, a.shop_id);
      const p = s.data.p;
      reset(ctx);
      if (!d) return;
      db.setDue(d.id, dt);
      await adminHome(ctx, a, "✅ Muddat o‘zgartirildi.");
      return sendCard(ctx, db.getDebt(d.id, a.shop_id), p);
    }
    default:
      return home(ctx);
  }
});

// ───────────────────────── Eslatmalar
function reminderText(d, kind, shopName) {
  const rem = fmt(d.amount - d.paid);
  const head =
    kind === "tomorrow"
      ? "⏰ <b>Ertaga to‘lov kuni</b>"
      : kind === "overdue"
        ? "⚠️ <b>Qarz muddati o‘tgan</b>"
        : "🔔 <b>Eslatma</b>";
  let when;
  if (kind === "tomorrow")
    when = `📅 To'lov muddati: <b>ertaga</b> (${U.fmtDate(d.due_date)})`;
  else if (kind === "overdue")
    when = `📅 To'lov muddati <b>${U.fmtDate(d.due_date)}</b> edi — ${-U.diffDays(d.due_date, U.today())} kun o'tib ketdi.`;
  else if (kind === "today") when = "📅 To'lov muddati: <b>bugun</b>.";
  else when = `📅 To'lov muddati: <b>${U.fmtDate(d.due_date)}</b>.`;
  return `${head}\n\nHurmatli <b>${esc(d.debtor_name)}</b>, sizning <b>«${esc(shopName)}»</b> do'konidan <b>${rem} so'm</b> nasiya qarzingiz bor.\n${when}\n\nIltimos, qarzni o'z vaqtida to'lang. 🙏`;
}
async function remindDebt(d, kind) {
  const c = db.customerByPhone(d.phone);
  if (!c) return false;
  const shop = db.getShop(d.shop_id);
  return sendTo(c.tg_id, reminderText(d, kind, shop.name));
}

async function runDaily() {
  const t = U.today();
  const tomorrow = U.addDays(t, 1);
  const debts = db.dueUntil(tomorrow);
  const sentMap = new Map();
  for (const d of debts) {
    const diff = U.diffDays(d.due_date, t);
    let kind = null;
    if (diff === 1) kind = "tomorrow";
    else if (diff === 0) kind = "today";
    else if (diff < 0 && -diff % OVERDUE_EVERY === 0) kind = "overdue";
    if (!kind || d.last_reminded === t) continue;
    sentMap.set(d.id, await remindDebt(d, kind));
    db.setReminded(d.id, t);
    await sleep(60);
  }
  const byShop = new Map();
  for (const d of debts) {
    if (!byShop.has(d.shop_id)) byShop.set(d.shop_id, []);
    byShop.get(d.shop_id).push(d);
  }
  for (const [shopId, list] of byShop) {
    const dueToday = list.filter((d) => d.due_date === t);
    const overdue = list.filter((d) => d.due_date < t);
    if (!dueToday.length && !overdue.length) continue;
    const shop = db.getShop(shopId);
    const lines = dueToday.slice(0, 25).map((d, i) => {
      const st =
        sentMap.get(d.id) === true
          ? "🔔 eslatma yuborildi"
          : "📵 botga ulanmagan — qo‘ng‘iroq qiling";
      return `${i + 1}. <b>${esc(d.debtor_name)}</b> — ${fmt(d.amount - d.paid)} so'm\n    📞 ${U.fmtPhone(d.phone)}\n    ${st}`;
    });
    let msg = `📅 <b>${esc(shop.name)}</b> — ${U.fmtDate(t)}\n`;
    msg += dueToday.length
      ? `\n<b>Bugun to'lov kuni (${dueToday.length} ta):</b>\n${lines.join("\n")}\n`
      : "";
    if (overdue.length) {
      const sum = overdue.reduce((s, d) => s + d.amount - d.paid, 0);
      msg += `\n⚠️ Muddati o'tgan: <b>${overdue.length}</b> ta, jami <b>${fmt(sum)} so'm</b> («${BTN.today}» bo'limida).`;
    }
    for (const ad of db.adminsOfShop(shopId)) {
      await sendTo(ad.tg_id, msg);
      await sleep(60);
    }
  }
  console.log(
    `[${new Date().toISOString()}] Kunlik eslatma tugadi. Ko'rilgan nasiyalar: ${debts.length}`,
  );
}

cron.schedule(
  `0 ${REMIND_HOUR} * * *`,
  () => runDaily().catch((e) => console.error("runDaily xato:", e)),
  { timezone: "Asia/Tashkent" },
);

// ───────────────────────── Render uchun HTTP server (Port binding)
const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Nasiya Bot 24/7 ishlamoqda!");
});
server.listen(PORT, "0.0.0.0", () => {
  console.log(`🌐 HTTP server ${PORT}-portda ishga tushdi`);
});

// ───────────────────────── Ishga tushirish
bot.catch((err, ctx) => console.error(`Xato (${ctx.updateType}):`, err));

(async () => {
  const me = await bot.telegram.getMe();
  BOT_USERNAME = me.username;
  await bot.telegram.setMyCommands([
    { command: "start", description: "Bosh menyu" },
    { command: "qarzim", description: "Mening qarzlarim" },
    { command: "help", description: "Yordam" },
  ]);
  console.log(
    `✅ @${BOT_USERNAME} ishga tushdi. Eslatma: har kuni ${REMIND_HOUR}:00 (Toshkent)`,
  );
  await bot.launch();
})().catch((e) => {
  console.error("Ishga tushmadi:", e.message);
  process.exit(1);
});

process.once("SIGINT", () => {
  server.close();
  bot.stop("SIGINT");
});
process.once("SIGTERM", () => {
  server.close();
  bot.stop("SIGTERM");
});
