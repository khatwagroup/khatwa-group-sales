// بيبعت التنبيهات لموبايلات السيلز. بيشتغل من GitHub Actions، مش من الأبلكيشن.
import admin from "firebase-admin";

const APP_URL = "https://khatwagroup.github.io/khatwa-group-sales/";
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("مفيش FIREBASE_SERVICE_ACCOUNT في الـ Secrets، مفيش تنبيهات هتتبعت."); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();

// الوقت بتوقيت القاهرة
const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false })
  .formatToParts(new Date()).map((p) => [p.type, p.value]));
const today = `${parts.year}-${parts.month}-${parts.day}`;
const hour = +parts.hour % 24;
const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
console.log("Cairo", today, hour + ":" + parts.minute);

const settings = (await db.doc("settings/main").get()).data() || {};
const weekend = settings.weekend || [5];
const stateRef = db.doc("settings/push");
const state = (await stateRef.get()).data() || {};

const tokensSnap = await db.collection("pushTokens").get();
const tokensBy = {};
tokensSnap.docs.forEach((d) => { const x = d.data(); (tokensBy[x.uid] ||= []).push({ id: d.id, token: x.token }); });

async function sendTo(uid, title, body, link, tag) {
  const list = tokensBy[uid] || [];
  for (const t of list) {
    try {
      await admin.messaging().send({ token: t.token, data: { title, body, link: APP_URL + link, tag }, webpush: { headers: { Urgency: "high", TTL: "21600" } } });
    } catch (e) {
      const c = e?.errorInfo?.code || e?.code || "";
      if (c.includes("registration-token-not-registered") || c.includes("invalid-argument") || c.includes("invalid-registration-token")) await db.doc("pushTokens/" + t.id).delete().catch(() => {});
      else console.log("send error", uid, c);
    }
  }
  return list.length;
}

const users = (await db.collection("users").where("active", "==", true).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
// اللي بيكتبوا تقرير يومي: الكل ما عدا مدير النظام ورئيس مجلس الإدارة والمدير التنفيذي
const reporters = users.filter((u) => !["admin", "chairman", "ceo"].includes(u.role));
const workDay = !weekend.includes(dow);
const dailyToday = Object.fromEntries((await db.collection("daily").where("date", "==", today).get()).docs.map((d) => [d.data().salesId, d.data()]));

// تقرير الصبح: من الساعة 10 لحد 1 الضهر، مرة واحدة في اليوم
if (workDay && hour >= 10 && hour < 13 && state.morning !== today) {
  let n = 0;
  for (const u of reporters) if (!dailyToday[u.id]?.morning) n += await sendTo(u.id, "صباح الخير ☀️ وقت تقرير الصبح", "اكتب عندك كام متابعة وكام متأخر والزيارات اللي جايالك النهارده.", "#mydaily", "morning");
  await stateRef.set({ morning: today }, { merge: true });
  console.log("morning sent", n);
}
// تقرير آخر اليوم: من الساعة 6 لحد 9
if (workDay && hour >= 18 && hour < 21 && state.evening !== today) {
  let n = 0;
  for (const u of reporters) if (!dailyToday[u.id]?.evening) n += await sendTo(u.id, "وقت تقرير آخر اليوم 🌙", "اكتب عملت كام متابعة، كام رد وكام مردش، الأرقام الجديدة، الإعلانات، والزيارات اللي تمت واللي اتحددت لبكرة.", "#mydaily", "evening");
  await stateRef.set({ evening: today }, { merge: true });
  console.log("evening sent", n);
}
// التاسكات الجديدة
const newTasks = await db.collection("tasks").where("notified", "==", false).limit(200).get();
for (const d of newTasks.docs) {
  const t = d.data();
  await sendTo(t.salesId, `تاسك جديد من ${t.createdByName || "المدير"}`, t.title + (t.due ? ` (لحد ${t.due.split("-").reverse().join("/")})` : ""), "#tasks", "task-" + d.id);
  await d.ref.update({ notified: true });
}
console.log("tasks", newTasks.size);
process.exit(0);
