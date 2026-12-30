// تنبيه تجربة لكل اللي شغّلوا التنبيهات (بيشتغل لوحده لما الملف ده يتغير على GitHub، أو من Actions ← Run workflow)
import admin from "firebase-admin";
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("مفيش FIREBASE_SERVICE_ACCOUNT"); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();
const users = Object.fromEntries((await db.collection("users").get()).docs.map((d) => [d.id, d.data()]));
const toks = (await db.collection("pushTokens").get()).docs;
let ok = 0, bad = 0;
for (const d of toks) {
  const t = d.data(); const u = users[t.uid];
  if (!u || u.active === false) continue;
  try {
    await admin.messaging().send({ token: t.token, data: { title: "✅ التنبيهات شغالة", body: `أهلاً ${(u.name || "").split(" ")[0]}، ده تنبيه تجربة من نظام سيلز خطوة جروب. هيوصلك تنبيه كل يوم الساعة 10 الصبح و6 بالليل.`, link: "https://khatwagroup.github.io/khatwa-group-sales/#home", tag: "test" }, webpush: { headers: { Urgency: "high", TTL: "3600" } } });
    ok++; console.log("sent to", u.name);
  } catch (e) {
    bad++; const c = e?.errorInfo?.code || e?.code || ""; console.log("failed", u.name, c);
    if (c.includes("not-registered") || c.includes("invalid")) await d.ref.delete().catch(() => {});
  }
}
await db.doc("settings/push").set({ lastSent: ok, lastSentAt: new Date().toISOString(), lastTest: { ok, bad, at: new Date().toISOString() } }, { merge: true });
console.log("done", ok, "sent", bad, "failed");
process.exit(0);
