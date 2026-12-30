// بيبعت التنبيهات للموبايلات. بيشتغل من GitHub Actions كل 10 دقايق، مش من الأبلكيشن.
//  - من 10:00 الصبح: للسيلز اللي مابعتش تقرير الصبح، كل 10 دقايق لحد ما يبعت (لحد 1 الضهر) + تذكير بالحجوزات مرة واحدة
//  - 11:05: للمديرين: مين مابعتش تقرير الصبح (آخر ميعاد 11)
//  - من 6:00 بالليل: للسيلز اللي مابعتش تقرير آخر اليوم، كل 10 دقايق لحد ما يبعت (لحد 9 بالليل)
//  - 6:30: للمديرين: مين مابعتش تقرير آخر اليوم
//  - الخميس 7 بالليل: ملخص الأسبوع للمديرين
//  - أول ما حد يسجّل حجز أو تعاقد: للمديرين
//  - أول ما يتبعت تاسك: للي اتبعتله
import admin from "firebase-admin";

const APP_URL = "https://khatwagroup.github.io/khatwa-group-sales/";
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("مفيش FIREBASE_SERVICE_ACCOUNT في الـ Secrets، مفيش تنبيهات هتتبعت."); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();

// ---------------- الوقت بتوقيت القاهرة ----------------
const cairo = (d) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false })
  .formatToParts(d).map((p) => [p.type, p.value]));
const now = cairo(new Date());
const dayOf = (p) => `${p.year}-${p.month}-${p.day}`;
const today = dayOf(now);
const hour = +now.hour % 24, minute = +now.minute;
const mins = hour * 60 + minute;
const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[now.weekday];
const addDays = (n) => dayOf(cairo(new Date(Date.now() + n * 86400000)));
const fmt = (ds) => ds.split("-").reverse().join("/");
const money = (n) => Math.round(+n || 0).toLocaleString("en-US") + " ج.م";
console.log("Cairo", today, `${hour}:${now.minute}`);

const settings = (await db.doc("settings/main").get()).data() || {};
const weekend = settings.weekend || [5];
const workDay = !weekend.includes(dow);
const stateRef = db.doc("settings/push");
const state = (await stateRef.get()).data() || {};
const setState = (o) => stateRef.set(o, { merge: true });

// ---------------- الأجهزة ----------------
const tokensBy = {};
(await db.collection("pushTokens").get()).docs.forEach((d) => { const x = d.data(); (tokensBy[x.uid] ||= []).push({ id: d.id, token: x.token }); });
let sent = 0;
async function sendTo(uid, title, body, link, tag) {
  for (const t of tokensBy[uid] || []) {
    try {
      await admin.messaging().send({ token: t.token, data: { title, body, link: APP_URL + link, tag }, webpush: { headers: { Urgency: "high", TTL: "21600" } } });
      sent++;
    } catch (e) {
      const c = e?.errorInfo?.code || e?.code || "";
      if (c.includes("registration-token-not-registered") || c.includes("invalid-argument") || c.includes("invalid-registration-token")) await db.doc("pushTokens/" + t.id).delete().catch(() => {});
      else console.log("send error", uid, c);
    }
  }
}

// ---------------- الحسابات والصلاحيات ----------------
const users = (await db.collection("users").where("active", "==", true).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const DEFAULT_SCOPE = { leader: "team", supervisor: "team", manager: "all", ceo: "all", chairman: "all" };
const scopeOf = (u) => (u.role === "admin" ? "all" : u.perms?.scope || DEFAULT_SCOPE[u.role] || "own");
const can = (u, p) => u.role === "admin" || !!u.perms?.[p];
// بيشوف ده؟ (حسب نطاقه: كل الشركة أو فريقه)
const sees = (m, leaderId, salesId) => salesId !== m.id && (scopeOf(m) === "all" || (scopeOf(m) === "team" && leaderId === m.id));
// اللي بيكتبوا تقرير يومي
const reporters = users.filter((u) => !["admin", "chairman", "ceo"].includes(u.role));
// المديرين اللي بيتابعوا التقارير
const managers = users.filter((u) => scopeOf(u) !== "own" && can(u, "daily"));

const dailyToday = Object.fromEntries((await db.collection("daily").where("date", "==", today).get()).docs.map((d) => [d.data().salesId, d.data()]));
const userName = Object.fromEntries(users.map((u) => [u.id, u.name]));
const names = (list) => list.slice(0, 8).map((u) => u.name).join("، ") + (list.length > 8 ? ` و${list.length - 8} كمان` : "");

// ---------------- 10:00 تقرير الصبح (للسيلز) + الحجوزات ----------------
// بيتكرر كل 10 دقايق من 10 الصبح لحد 1 الضهر، لحد ما يبعت التقرير
if (workDay && hour >= 10 && hour < 13) {
  for (const u of reporters) if (!dailyToday[u.id]?.morning) await sendTo(u.id, mins < 660 ? "صباح الخير ☀️ وقت تقرير الصبح" : "⚠️ لسه مابعتش تقرير الصبح", mins < 660 ? "اكتب عندك كام متابعة وكام متأخر والزيارات اللي جايالك النهارده." : "عدّى ميعاد تقرير الصبح (11). ابعته دلوقتي.", "#mydaily", "morning");
}
if (workDay && hour >= 10 && hour < 13 && state.morning !== today) {
  // حجوزات ميعاد تعاقدها النهارده أو بكرة أو عدّى
  const soon = addDays(1);
  const books = (await db.collection("visits").where("booked", "==", true).where("contracted", "==", false).get()).docs.map((d) => d.data()).filter((v) => v.expectedContract && v.expectedContract <= soon);
  const bySales = {};
  books.forEach((v) => (bySales[v.salesId] ||= []).push(v));
  for (const [uid, list] of Object.entries(bySales)) {
    const late = list.filter((v) => v.expectedContract < today).length;
    const body = list.slice(0, 4).map((v) => `${v.clientName} (${v.expectedContract < today ? "اتأخر من " + fmt(v.expectedContract) : v.expectedContract === today ? "النهارده" : "بكرة"})`).join("، ");
    await sendTo(uid, late ? `⚠️ ${list.length} حجز لازم يتقفل تعاقد` : `📝 ${list.length} حجز ميعاد تعاقده قرّب`, body, "#followups", "bookings");
  }
  await setState({ morning: today });
  console.log("morning done");
}
// ---------------- 11:05 للمديرين: مين مابعتش الصبح ----------------
if (workDay && mins >= 665 && hour < 13 && state.mgrMorning !== today) {
  for (const m of managers) {
    const miss = reporters.filter((u) => sees(m, u.leaderId || "", u.id) && !dailyToday[u.id]?.morning);
    if (miss.length) await sendTo(m.id, `${miss.length} مابعتوش تقرير الصبح`, names(miss), "#daily", "mgr-morning");
  }
  await setState({ mgrMorning: today });
}
// ---------------- 6:00 تقرير آخر اليوم (للسيلز) ----------------
// بيتكرر كل 10 دقايق من 6 لحد 9 بالليل، لحد ما يبعت التقرير
if (workDay && hour >= 18 && hour < 21) {
  for (const u of reporters) if (!dailyToday[u.id]?.evening) await sendTo(u.id, mins < 1090 ? "وقت تقرير آخر اليوم 🌙" : "⚠️ لسه مابعتش تقرير آخر اليوم", "اكتب عملت كام متابعة، كام رد وكام مردش، الأرقام الجديدة، الإعلانات، والزيارات اللي تمت واللي اتحددت لبكرة.", "#mydaily", "evening");
}
// ---------------- 6:30 للمديرين: مين مابعتش آخر اليوم ----------------
if (workDay && mins >= 1110 && hour < 21 && state.mgrEvening !== today) {
  for (const m of managers) {
    const miss = reporters.filter((u) => sees(m, u.leaderId || "", u.id) && !dailyToday[u.id]?.evening);
    if (miss.length) await sendTo(m.id, `${miss.length} مابعتوش تقرير آخر اليوم`, names(miss), "#daily", "mgr-evening");
  }
  await setState({ mgrEvening: today });
}
// ---------------- الخميس 7 بالليل: ملخص الأسبوع ----------------
if (dow === 4 && hour >= 19 && hour < 23 && state.weekly !== today) {
  const from = addDays(-5); // من السبت للخميس
  const week = (await db.collection("visits").where("date", ">=", from).get()).docs.map((d) => d.data()).filter((v) => v.date <= today);
  const contractsQ = (await db.collection("visits").where("contracted", "==", true).get()).docs.map((d) => d.data()).filter((v) => (v.contractDate || v.date) >= from && (v.contractDate || v.date) <= today);
  const viewers = users.filter((u) => scopeOf(u) !== "own" && (can(u, "kpi") || can(u, "daily")));
  for (const m of viewers) {
    const mine = (v) => sees(m, v.leaderId || "", v.salesId) || (scopeOf(m) === "all");
    const vs = week.filter(mine), cs = contractsQ.filter(mine);
    if (!vs.length && !cs.length) continue;
    const per = {};
    const nm = (v) => userName[v.originalSalesId || v.salesId] || v.originalSalesName || v.salesName || "سيلز";
    vs.forEach((v) => { const k = nm(v); (per[k] ||= { v: 0, c: 0 }).v++; });
    cs.forEach((v) => { const k = nm(v); (per[k] ||= { v: 0, c: 0 }).c++; });
    const top = Object.entries(per).sort((a, b) => b[1].c - a[1].c || b[1].v - a[1].v).slice(0, 3).map(([n, x], i) => `${i + 1}) ${n}: ${x.c} تعاقد، ${x.v} زيارة`).join(" • ");
    const value = can(m, "money") ? ` (${money(cs.reduce((a, v) => a + (+v.price || 0), 0))})` : "";
    await sendTo(m.id, "📊 ملخص الأسبوع", `${vs.length} زيارة • ${vs.filter((v) => v.booked).length} حجز • ${cs.length} تعاقد${value}. الأوائل: ${top}`, "#admin", "weekly");
  }
  await setState({ weekly: today });
}
// ---------------- حجز أو تعاقد جديد: للمديرين ----------------
// بنشوف الزيارات اللي اتعدّلت من آخر مرة، ولو وصلت حجز أو تعاقد لأول مرة نبلّغ
const STAGE = (v) => (v.contracted ? 4 : v.booked ? 3 : 0);
const lastCheck = state.visitCheck ? new Date(state.visitCheck) : null;
const runStart = new Date();
if (!lastCheck) {
  // أول تشغيل: نعلّم كل الموجود من غير ما نبعت حاجة
  const all = await db.collection("visits").get();
  let batch = db.batch(), n = 0;
  for (const d of all.docs) { batch.update(d.ref, { notifiedStage: STAGE(d.data()) }); if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); } }
  await batch.commit();
  console.log("visits initialized", n);
} else {
  const changed = await db.collection("visits").where("updatedAt", ">", admin.firestore.Timestamp.fromDate(new Date(lastCheck.getTime() - 60000))).get();
  for (const d of changed.docs) {
    const v = d.data(); const st = STAGE(v);
    if (st >= 3 && st > (v.notifiedStage || 0)) {
      const who = userName[v.originalSalesId || v.salesId] || v.originalSalesName || v.salesName || "";
      for (const m of users.filter((u) => scopeOf(u) !== "own" && sees(u, v.leaderId || "", v.salesId))) {
        const val = can(m, "money") && +v.price ? ` • ${money(v.price)}` : "";
        await sendTo(m.id, st === 4 ? `🎉 تعاقد جديد — ${who}` : `✅ حجز جديد — ${who}`, `${v.clientName}${v.project ? " • " + v.project : ""}${v.unit ? " • " + v.unit : ""}${val}`, "#all", "deal-" + d.id);
      }
    }
    if (st !== (v.notifiedStage ?? -1)) await d.ref.update({ notifiedStage: st });
  }
  console.log("visits checked", changed.size);
}
await setState({ visitCheck: runStart.toISOString() });

// ---------------- التاسكات الجديدة ----------------
const newTasks = await db.collection("tasks").where("notified", "==", false).limit(200).get();
for (const d of newTasks.docs) {
  const t = d.data();
  await sendTo(t.salesId, `تاسك جديد من ${t.createdByName || "المدير"}`, t.title + (t.due ? ` (لحد ${fmt(t.due)})` : ""), "#tasks", "task-" + d.id);
  await d.ref.update({ notified: true });
}
console.log("tasks", newTasks.size, "• devices", Object.values(tokensBy).flat().length, "• sent", sent);
await setState({ lastRun: new Date().toISOString(), devices: Object.values(tokensBy).flat().length, ...(sent ? { lastSent: sent, lastSentAt: new Date().toISOString() } : {}) });
process.exit(0);
