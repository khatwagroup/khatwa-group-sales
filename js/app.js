// =====================================================================
//  نظام السيلز — خطوة جروب
//  أبلكيشن ويب (PWA) على Firebase: Authentication + Firestore
// =====================================================================
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, serverTimestamp, writeBatch, deleteField,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig, OWNER_EMAILS, COMPANY } from "./config.js";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);

// ----------------------------- الحالة ---------------------------------
const S = {
  user: null,        // Firebase auth user
  me: null,          // users/{uid}
  visits: [],        // الزيارات اللي مسموح لي أشوفها
  daily: [],         // التقارير اليومية
  adjustments: [],   // البونص والخصومات
  ratings: [],       // تقييمات المدير للبنود الإضافية
  users: [],         // كل المستخدمين (للمدير بس)
  settings: null,    // settings/main
  unsub: [],
  filters: { month: null, q: "", status: "all", sales: "all", msgTab: "due", day: null },
};
const isAdmin = () => S.me?.role === "admin";
// ---------- الصلاحيات ----------
// كل حساب ليه قالب (سيلز / تيم ليدر / مدير مبيعات / مدير كامل) والمدير يقدر يشغّل أو يقفل أي صلاحية
const PERMS = [
  { key: "daily", label: "يشوف التقارير اليومية", help: "تقارير الصبح وآخر اليوم بتاعة اللي يشوفهم" },
  { key: "kpi", label: "يشوف الـ KPI والتقييم", help: "ترتيب وتقييم اللي يشوفهم" },
  { key: "money", label: "يشوف الفلوس", help: "قيمة الوحدات، العمولات، البونص والخصومات" },
  { key: "editVisits", label: "يعدّل زيارات غيره", help: "يصلّح بيانات زيارات اللي يشوفهم" },
  { key: "deleteVisits", label: "يمسح زيارات", help: "يمسح زيارات اللي يشوفهم" },
  { key: "fixReports", label: "يصحح التقارير اليومية", help: "حتى تقرير الصبح المقفول" },
  { key: "rateKpi", label: "يقيّم بنود الـ KPI الإضافية", help: "يدي درجة من 100" },
  { key: "export", label: "يطبع ويحمّل Excel", help: "طباعة التقارير وتحميلها" },
];
const SCOPES = { own: "شغله هو بس", team: "فريقه (السيلز اللي تبعه)", all: "كل السيلز" };
const PRESETS = {
  sales: { label: "سيلز", perms: { scope: "own" } },
  leader: { label: "تيم ليدر", perms: { scope: "team", daily: true, kpi: true, export: true } },
  manager: { label: "مدير مبيعات", perms: { scope: "all", daily: true, kpi: true, export: true, editVisits: true, fixReports: true, rateKpi: true } },
  admin: { label: "مدير كامل", perms: {} },
};
const ROLE_LABEL = { admin: "مدير", manager: "مدير مبيعات", leader: "تيم ليدر", sales: "سيلز" };
function permsOf(u) {
  if (!u) return { scope: "own" };
  if (u.role === "admin") return Object.fromEntries([["scope", "all"], ...PERMS.map((p) => [p.key, true])]);
  const base = { scope: "own", ...(PRESETS[u.role]?.perms || {}) };
  PERMS.forEach((p) => (base[p.key] = !!base[p.key]));
  return { ...base, ...(u.perms || {}) };
}
const can = (k) => isAdmin() || !!permsOf(S.me)[k];
const scopeOf = () => (isAdmin() ? "all" : permsOf(S.me).scope || "own");
const seesTeam = () => scopeOf() !== "own";          // يشوف أكتر من سيلز
const seesMoney = () => can("money");
const isLeader = () => !isAdmin() && seesTeam();     // أي حد مش مدير كامل وبيشوف غيره
const myLeaderId = () => S.me?.leaderId || "";
const canPrint = () => !seesTeam() || can("export");

// ---------------------------- أدوات --------------------------------
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const thisMonth = () => today().slice(0, 7);
const monthLabel = (k) => { if (!k || k === "all") return "كل الشهور"; const [y, m] = k.split("-"); return `${AR_MONTHS[+m - 1]} ${y}`; };
const fmtDate = (d) => (d ? d.split("-").reverse().join("/") : "");
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const money = (n) => `${Math.round(+n || 0).toLocaleString("en-US")} ج.م`;
const inMonth = (d, m) => m === "all" || (d || "").startsWith(m);
// إحصائيات فترة: الزيارات/نزول الموقع/الحجز بتاريخ الزيارة، والتعاقد وقيمته بتاريخ التعاقد
function periodStats(all, month, pick = () => true) {
  const vis = all.filter((v) => pick(v) && inMonth(v.date, month));
  const con = all.filter((v) => pick(v) && v.contracted && inMonth(v.contractDate || v.date, month));
  const sales = con.reduce((s, v) => s + (+v.price || 0), 0);
  return { visits: vis.length, site: vis.filter((v) => v.siteVisit).length, booked: vis.filter((v) => v.booked).length, contracted: con.length, sales };
}
// ---------- العمولة ----------
// عميل شركة: النسبة بتبدأ من الأساس وتزيد كل بيعة (من نفس النوع في نفس الشهر) لحد الحد الأقصى
// عميل شخصي: نسبة ثابتة. والمدير يقدر يحط نسبة يدوي لأي بيعة.
function commissionLines(uid, month) {
  const c = settings().commission;
  const deals = S.visits
    .filter((v) => (v.originalSalesId || v.salesId) === uid && v.contracted && inMonth(v.contractDate || v.date, month))
    .sort((a, b) => (a.contractDate || a.date || "").localeCompare(b.contractDate || b.date || "") || (a.createdAtMs || 0) - (b.createdAtMs || 0));
  const n = { res: 0, com: 0 };
  return deals.map((v) => {
    const t = v.propertyType === "تجاري" ? "com" : "res";
    const personal = v.leadType === "شخصي";
    let rate, how;
    if (!personal) n[t]++;
    if (v.commissionOverride !== undefined && v.commissionOverride !== null && v.commissionOverride !== "") { rate = +v.commissionOverride; how = "يدوي"; }
    else if (personal) { rate = +(t === "com" ? c.personalCom : c.personalRes); how = "عميل شخصي"; }
    else {
      const base = +(t === "com" ? c.comBase : c.resBase), step = +(t === "com" ? c.comStep : c.resStep), max = +(t === "com" ? c.comMax : c.resMax);
      rate = Math.min(base + (n[t] - 1) * step, max || Infinity); how = `البيعة رقم ${n[t]}`;
    }
    return { v, type: t === "com" ? "تجاري" : "سكني", lead: personal ? "شخصي" : "شركة", rate, how, amount: ((+v.price || 0) * rate) / 1000 };
  });
}
const commissionTotal = (uid, month) => commissionLines(uid, month).reduce((s, l) => s + l.amount, 0);
const adjFor = (uid, month) => S.adjustments.filter((a) => a.salesId === uid && (month === "all" || a.month === month));
const digits = (p) => String(p || "").replace(/[^\d]/g, "");
function waNumber(p) {
  let d = digits(p);
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("01")) d = "2" + d;      // موبايل مصري
  else if (d.length === 10 && d.startsWith("1")) d = "20" + d;
  return d;
}
function toast(msg, err = false) {
  const t = $("#toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = "toast"), 2800);
}
function errMsg(e) {
  const c = e?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "الإيميل أو الباسورد غلط";
  if (c.includes("too-many-requests")) return "محاولات كتير، استنى شوية وجرب تاني";
  if (c.includes("email-already-in-use")) return "الإيميل ده عليه حساب بالفعل";
  if (c.includes("invalid-email")) return "الإيميل مكتوب غلط";
  if (c.includes("permission-denied")) return "مش مسموح لك تعمل كده";
  if (c.includes("network")) return "مفيش إنترنت، جرب تاني";
  return "حصل خطأ، جرب تاني";
}
const ICON = {
  home: '<svg viewBox="0 0 24 24"><path d="M12 3 2 12h3v8h6v-6h2v6h6v-8h3z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M3 5h2v2H3zm4 0h14v2H7zM3 11h2v2H3zm4 0h14v2H7zm-4 6h2v2H3zm4 0h14v2H7z"/></svg>',
  msg: '<svg viewBox="0 0 24 24"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 9h12v2H6zm8 5H6v-2h8zm4-6H6V6h12z"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M5 9h3v11H5zm5.5-5h3v16h-3zM16 13h3v7h-3z"/></svg>',
  team: '<svg viewBox="0 0 24 24"><path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.7a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 16.5 12 3.5 3.5 0 0 1 13 15.5z"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.2 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .6 3.6 1 1 0 0 1-.3 1z"/></svg>',
  wa: '<svg viewBox="0 0 24 24"><path d="M17.5 14.4c-.3-.1-1.8-.9-2-1s-.5-.1-.7.1-.8 1-1 1.2-.4.2-.7.1a8.1 8.1 0 0 1-4-3.5c-.3-.5.3-.5.9-1.6a.6.6 0 0 0 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6a1.1 1.1 0 0 0-.8.4 3.4 3.4 0 0 0-1 2.5 5.9 5.9 0 0 0 1.2 3.1 13.5 13.5 0 0 0 5.2 4.6c1.9.8 2.7.9 3.6.8a3.1 3.1 0 0 0 2-1.4 2.5 2.5 0 0 0 .2-1.4c-.1-.1-.3-.2-.6-.3zM12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M19 8H5a3 3 0 0 0-3 3v6h4v4h12v-4h4v-6a3 3 0 0 0-3-3zm-3 11H8v-5h8zm3-7a1 1 0 1 1 1-1 1 1 0 0 1-1 1zM18 3H6v4h12z"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7zM5 18v2h14v-2z"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6v-5a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v5l-2 2v1h16v-1z"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 12h-4a3 3 0 0 1-6 0H5V5h14z"/></svg>',
};

// القيم الافتراضية للإعدادات
const DEFAULT_SETTINGS = {
  projects: ["مشروع 1", "مشروع 2"],
  areas: ["التجمع الخامس", "الشيخ زايد", "6 أكتوبر", "العاصمة الإدارية", "المستقبل سيتي"],
  sources: ["فيسبوك", "إنستجرام", "تيك توك", "ترشيح من عميل", "إعلان طرق", "زيارة مباشرة", "أخرى"],
  lossReasons: ["السعر عالي", "المكان مش مناسب", "نظام السداد", "بيقارن بمشروع تاني", "مستني يستشير العيلة", "المساحات مش مناسبة", "بيتفرج بس / مش جاد", "أخرى"],
  // العمولة بالألف (‰)
  commission: { resBase: 4, resStep: 1, resMax: 6, comBase: 6, comStep: 1, comMax: 8, personalRes: 8, personalCom: 10 },
  // أوزان الـ KPI (المجموع 100)
  kpiWeights: { visits: 15, contracts: 20, sales: 15, calls: 10, newNumbers: 10, scheduled: 10, commitment: 10, attendance: 10 },
  // بونص البنود: لو السيلز حقق النسبة دي أو أكتر من البند ياخد المبلغ ده (0 = البند للتقييم بس)
  kpiBonus: {},
  // بنود KPI إضافية بيضيفها المدير، وبيقيّم فيها كل سيلز بنفسه من 100 كل شهر
  kpiCustom: [],
  // بونص على التقييم الكلي
  kpiScoreBonus: { threshold: 85, amount: 0 },
  workStart: "10:00",
  weekend: [5],          // الجمعة
  lastBackupAt: "",
  remindDays: 30,
  templates: {
    visited: "أهلاً أ/ {العميل} 👋\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nسعدنا جداً بزيارتك لمشروع {المشروع}، وحبيت أطمن عليك. لو عندك أي استفسار أنا موجود في أي وقت.",
    booked: "أهلاً أ/ {العميل} 🌟\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nمبروك حجزك في مشروع {المشروع}! أنا اللي هتابع معاك حجزك خطوة بخطوة، ولو احتجت أي حاجة كلمني على طول.",
    contracted: "أهلاً أ/ {العميل} 🏡\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nألف مبروك تعاقدك في مشروع {المشروع}، وشكراً على ثقتك فينا. حبيت أطمن عليك وأفكرك إننا معاك في أي وقت.",
  },
};
const settings = () => ({
  ...DEFAULT_SETTINGS, ...(S.settings || {}),
  templates: { ...DEFAULT_SETTINGS.templates, ...(S.settings?.templates || {}) },
  commission: { ...DEFAULT_SETTINGS.commission, ...(S.settings?.commission || {}) },
  kpiWeights: { ...DEFAULT_SETTINGS.kpiWeights, ...(S.settings?.kpiWeights || {}) },
  kpiBonus: { ...(S.settings?.kpiBonus || {}) },
  kpiCustom: S.settings?.kpiCustom || [],
  kpiScoreBonus: { ...DEFAULT_SETTINGS.kpiScoreBonus, ...(S.settings?.kpiScoreBonus || {}) },
});

// حالة الزيارة
const stageOf = (v) => (v.contracted ? "contracted" : v.booked ? "booked" : v.siteVisit ? "site" : "visit");
const STAGE_LABEL = { contracted: "تعاقد", booked: "حجز", site: "نزل الموقع", visit: "زيارة" };
const userName = (id) => S.users.find((u) => u.id === id)?.name || (id === S.user?.uid ? S.me?.name : "") || "";

// ============================ الدخول ===============================
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; $("#loginMsg").textContent = "";
  try { await signInWithEmailAndPassword(auth, $("#loginEmail").value.trim(), $("#loginPass").value); }
  catch (err) { $("#loginMsg").textContent = errMsg(err); }
  btn.disabled = false;
});
$("#forgotBtn").addEventListener("click", async () => {
  const email = $("#loginEmail").value.trim();
  if (!email) { $("#loginMsg").textContent = "اكتب إيميلك الأول وبعدين دوس «نسيت الباسورد»"; return; }
  try { await sendPasswordResetEmail(auth, email); $("#loginMsg").textContent = "بعتنالك إيميل فيه رابط تغيير الباسورد (بص في الـ Spam كمان)"; }
  catch (err) { $("#loginMsg").textContent = errMsg(err); }
});
$("#logoutBtn").addEventListener("click", () => { if (confirm("عايز تخرج من الأبلكيشن؟")) signOut(auth); });

function showOnly(id) {
  ["splash", "login", "app"].forEach((x) => $("#" + x).classList.toggle("hidden", x !== id));
}

onAuthStateChanged(auth, async (user) => {
  S.unsub.forEach((u) => u()); S.unsub = [];
  S.user = user; S.me = null; S.visits = []; S.users = []; S.daily = []; S.adjustments = []; S.ratings = [];
  if (!user) { showOnly("login"); return; }
  showOnly("splash");
  try {
    const ref = doc(db, "users", user.uid);
    let snap = await getDoc(ref);
    // أول مرة صاحب النظام يدخل: نعمل له حساب مدير
    if (!snap.exists() && OWNER_EMAILS.map((x) => x.toLowerCase()).includes((user.email || "").toLowerCase())) {
      await setDoc(ref, { name: "المدير", email: user.email, phone: "", role: "admin", active: true, createdAt: serverTimestamp() });
      snap = await getDoc(ref);
    }
    if (!snap.exists()) return blocked("حسابك لسه مش متفعّل في النظام. كلّم المدير يضيفك.");
    S.me = { id: user.uid, ...snap.data() };
    if (!S.me.active) return blocked("حسابك متوقف. كلّم المدير.");
    startListeners();
    showOnly("app");
    $("#topUser").textContent = `${S.me.name}${S.me.role !== "sales" ? " • " + ROLE_LABEL[S.me.role] : ""}`;
    if (!location.hash) location.hash = seesTeam() ? "#admin" : "#home";
    $("#helpBtn").href = "guide.html#" + (isAdmin() ? "manager" : seesTeam() ? "leader" : "sales");
    render();
  } catch (err) {
    console.error(err);
    blocked("مش قادر أتصل بالسيستم دلوقتي. اتأكد من الإنترنت وجرب تاني.");
  }
});

function blocked(text) {
  showOnly("login");
  $("#loginMsg").textContent = text;
  signOut(auth);
}

function startListeners() {
  const uid = S.user.uid;
  const sortV = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAtMs || 0) - (a.createdAtMs || 0);
  const err = (e) => console.error(e);
  // الإعدادات
  S.unsub.push(onSnapshot(doc(db, "settings", "main"), (s) => { S.settings = s.exists() ? s.data() : null; softRender(); }, err));
  // بيسمع لكذا مصدر ويجمعهم في مكان واحد (للتيم ليدر: بتاعه + بتاع فريقه)
  const listen = (key, queries, sorter) => {
    const parts = queries.map(() => []);
    queries.forEach((q, i) => S.unsub.push(onSnapshot(q, (snap) => {
      parts[i] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const map = new Map(); parts.flat().forEach((x) => map.set(x.id, x));
      S[key] = [...map.values()]; if (sorter) S[key].sort(sorter);
      softRender();
    }, (e) => { console.error(e); if (key === "visits") toast("مش قادر أجيب الزيارات", true); })));
  };
  const own = (c) => query(collection(db, c), where("salesId", "==", uid));
  const team = (c) => query(collection(db, c), where("leaderId", "==", uid));
  const sc = scopeOf();
  const scoped = (c) => (sc === "all" ? [collection(db, c)] : sc === "team" ? [own(c), team(c)] : [own(c)]);
  listen("visits", scoped("visits"), sortV);
  listen("daily", can("daily") ? scoped("daily") : [own("daily")]);
  listen("ratings", can("kpi") ? scoped("kpiRatings") : [own("kpiRatings")]);
  listen("adjustments", can("money") ? scoped("adjustments") : [own("adjustments")]);
  const byName = (a, b) => ({ admin: 0, manager: 1, leader: 2, sales: 3 }[a.role] ?? 3) - ({ admin: 0, manager: 1, leader: 2, sales: 3 }[b.role] ?? 3) || (a.name || "").localeCompare(b.name || "", "ar");
  if (sc === "all") listen("users", [collection(db, "users")], byName);
  // حسابات قديمة من غير صلاحيات مكتوبة: المدير الكامل بيكتبلها صلاحيات القالب بتاعها مرة واحدة
  if (isAdmin()) setTimeout(function migrate() {
    if (!S.users.length) return setTimeout(migrate, 1500);
    S.users.filter((u) => u.role !== "admin" && !u.perms).forEach((u) => updateDoc(doc(db, "users", u.id), { perms: permsOf(u) }).catch(() => {}));
  }, 1500);
  else if (sc === "team") listen("users", [query(collection(db, "users"), where("leaderId", "==", uid))], byName);
  // ملفي أنا (لو المدير وقفني أو غيّر صلاحيتي وانا فاتح)
  S.unsub.push(onSnapshot(doc(db, "users", uid), (s) => {
    if (!s.exists()) return;
    const before = JSON.stringify([S.me?.role, S.me?.leaderId, S.me?.perms || null]);
    S.me = { id: s.id, ...s.data() };
    if (!S.me.active) blocked("حسابك اتوقف. كلّم المدير.");
    else if (JSON.stringify([S.me.role, S.me.leaderId, S.me.perms || null]) !== before) location.reload();
  }, err));
}

// ============================ التنقل ===============================
const NAV_SALES = [
  { h: "#home", t: "الرئيسية", i: ICON.home },
  { h: "#visits", t: "زياراتي", i: ICON.list },
  { h: "#new", fab: true, i: ICON.plus },
  { h: "#daily", t: "تقريري", i: ICON.bell },
  { h: "#account", t: "حسابي", i: ICON.chart },
];
const NAV_LEADER = [
  { h: "#admin", t: "التقارير", i: ICON.chart },
  { h: "#all", t: "الزيارات", i: ICON.list },
  { h: "#new", fab: true, i: ICON.plus },
  { h: "#daily", t: "اليومي", i: ICON.bell },
  { h: "#account", t: "حسابي", i: ICON.home },
];
const NAV_ADMIN = [
  { h: "#admin", t: "التقارير", i: ICON.chart },
  { h: "#all", t: "الزيارات", i: ICON.list },
  { h: "#new", fab: true, i: ICON.plus },
  { h: "#daily", t: "اليومي", i: ICON.bell },
  { h: "#team", t: "الفريق", i: ICON.team },
];
function renderNav(route) {
  const items = isAdmin() ? NAV_ADMIN : isLeader() ? NAV_LEADER.map((n) => (n.h === "#daily" && !can("daily") ? { ...n, h: "#mydaily", t: "تقريري" } : n)) : NAV_SALES;
  $("#nav").innerHTML = items.map((n) => n.fab
    ? `<button class="nav-fab" data-h="${n.h}" aria-label="زيارة جديدة">${n.i}</button>`
    : `<button class="nav-btn ${route === n.h ? "active" : ""}" data-h="${n.h}">${n.i}<span>${n.t}</span></button>`).join("");
  $("#nav").querySelectorAll("[data-h]").forEach((b) => b.onclick = () => { location.hash = b.dataset.h; });
}
window.addEventListener("hashchange", () => { closeModal(); render(); });
$("#view").addEventListener("input", () => { $("#view").dataset.dirty = "1"; });
$("#view").addEventListener("click", (e) => { if (e.target.closest("form .chip, form .seg button, #srcChips, #wkChips")) $("#view").dataset.dirty = "1"; });

// إعادة رسم بدون ما نبوّظ فورم مفتوح
function softRender() {
  const r = location.hash.split("/")[0];
  // لو فيه حد بيكتب في فورم، مانرسمش الصفحة من تاني عشان مايضيعش اللي كتبه
  if ($("#view").dataset.dirty === "1" || !$("#modal").classList.contains("hidden")) return;
  render();
}

function render() {
  if (!S.me) return;
  const [route, arg] = location.hash.split("/");
  renderNav(route);
  const v = $("#view");
  if (v.dataset.route !== location.hash) window.scrollTo(0, 0);
  v.dataset.route = location.hash; v.dataset.dirty = "";
  const pages = {
    "#home": pageHome, "#visits": pageVisits, "#new": () => pageForm(), "#edit": () => pageForm(arg),
    "#followups": pageFollowups, "#messages": pageMessages,
    "#admin": pageAdmin, "#all": pageVisits, "#team": pageTeam, "#settings": pageSettings,
    "#daily": pageDaily, "#mydaily": pageMyDaily, "#account": (x) => pageStatement(x), "#statement": (x) => pageStatement(x, arg), "#kpi": pageKpi,
  };
  const fn = pages[route] || (seesTeam() ? pageAdmin : pageHome);
  const adminOnly = ["#team", "#settings"], teamOnly = ["#admin", "#all"];
  const blocked = (!isAdmin() && adminOnly.includes(route)) || (!seesTeam() && teamOnly.includes(route))
    || (route === "#kpi" && !(seesTeam() && can("kpi"))) || (route === "#statement" && !(seesTeam() && can("money")));
  if (blocked) { location.hash = seesTeam() ? "#admin" : "#home"; return; }
  fn(v);
}

// ======================= مكونات مشتركة =======================
function monthsAvailable() {
  const set = new Set([thisMonth()]);
  S.visits.forEach((v) => v.date && set.add(v.date.slice(0, 7)));
  // آخر 12 شهر دايماً موجودين
  const d = new Date(); for (let i = 0; i < 12; i++) { set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); d.setMonth(d.getMonth() - 1); }
  return [...set].sort().reverse();
}
function monthSelect(id, value, withAll = false) {
  return `<select class="input" id="${id}">${withAll ? `<option value="all" ${value === "all" ? "selected" : ""}>كل الشهور</option>` : ""}
    ${monthsAvailable().map((m) => `<option value="${m}" ${m === value ? "selected" : ""}>${monthLabel(m)}</option>`).join("")}</select>`;
}
function stats(list) {
  return {
    visits: list.length,
    site: list.filter((v) => v.siteVisit).length,
    booked: list.filter((v) => v.booked).length,
    contracted: list.filter((v) => v.contracted).length,
  };
}
function kpis(s) {
  return `<div class="kpis">
    <div class="kpi"><div class="n">${s.visits}</div><div class="l">الزيارات</div></div>
    <div class="kpi k2"><div class="n">${s.site}</div><div class="l">نزلوا الموقع</div><div class="p">${pct(s.site, s.visits)}%</div></div>
    <div class="kpi k3"><div class="n">${s.booked}</div><div class="l">حجز</div><div class="p">${pct(s.booked, s.visits)}%</div></div>
    <div class="kpi k4"><div class="n">${s.contracted}</div><div class="l">تعاقد</div><div class="p">${pct(s.contracted, s.visits)}%</div></div>
  </div>${s.sales !== undefined && seesMoney() ? `<div class="money-row">
    <div class="kpi money"><div class="l">قيمة التعاقدات</div><div class="n">${money(s.sales)}</div></div>
    ${s.commission !== undefined ? `<div class="kpi money"><div class="l">العمولة</div><div class="n">${money(s.commission)}</div></div>` : ""}
  </div>` : ""}`;
}
// شريط التارجت
function targetBars(u, s) {
  const items = [
    ["الزيارات", s.visits, +u.targetVisits || 0, (x) => x],
    ["التعاقدات", s.contracted, +u.targetContracts || 0, (x) => x],
    ["قيمة المبيعات", s.sales, +u.targetSales || 0, money],
  ].filter((x) => x[2] > 0);
  if (!items.length) return "";
  return items.map(([l, got, tgt, f]) => {
    const p = Math.min(100, pct(got, tgt));
    return `<div class="tbar"><div class="tbar-top"><b>${l}</b><span>${f(got)} من ${f(tgt)} <b class="${p >= 100 ? "ok" : ""}">${pct(got, tgt)}%</b></span></div>
      <div class="tbar-track"><div class="tbar-fill ${p >= 100 ? "done" : p >= 60 ? "mid" : ""}" style="width:${p}%"></div></div></div>`;
  }).join("");
}
const isDue = (v) => v.followUp && v.followUp <= today() && !v.contracted && !v.followDone;
function visitCard(v, opts = {}) {
  const st = stageOf(v);
  const b = [];
  if (v.siteVisit) b.push('<span class="badge blue">نزل الموقع</span>');
  if (v.booked) b.push('<span class="badge amber">حجز</span>');
  if (v.contracted) b.push(`<span class="badge green">تعاقد${v.contractDate ? " " + fmtDate(v.contractDate) : ""}</span>`);
  if ((v.booked || v.contracted) && +v.price && seesMoney()) b.push(`<span class="badge green">${money(v.price)}${v.unit ? " • " + esc(v.unit) : ""}</span>`);
  if (!v.booked && v.lostReason) b.push(`<span class="badge">ماحجزش: ${esc(v.lostReason)}</span>`);
  if (isDue(v)) b.push(`<span class="badge red">متابعة ${v.followUp < today() ? "متأخرة" : "النهارده"}</span>`);
  else if (v.followUp && !v.contracted && !v.followDone) b.push(`<span class="badge">متابعة ${fmtDate(v.followUp)}</span>`);
  if (seesTeam() || opts.showSales) b.push(`<span class="badge wine">${esc(v.salesName || userName(v.salesId))}</span>`);
  if (v.originalSalesId && v.originalSalesId !== v.salesId) b.push(`<span class="badge">جابه: ${esc(v.originalSalesName || userName(v.originalSalesId))}</span>`);
  if (opts.dup) b.push('<span class="badge red">مكرر عند سيلز تاني</span>');
  return `<div class="vcard st-${st}" data-edit="${v.id}">
    <div class="top-line"><div class="name">${esc(v.clientName)}</div><div class="muted small">${fmtDate(v.date)}</div></div>
    <div class="meta">${esc(v.project || "—")} • ${esc(v.area || "—")}${v.source ? " • " + esc(v.source) : ""}</div>
    <div class="badges">${b.join("")}</div>
    ${v.notes ? `<div class="meta" style="margin-top:6px">📝 ${esc(v.notes)}</div>` : ""}
    <div class="acts">
      <a class="btn sm ghost" href="tel:${esc(digits(v.phone))}" data-stop>${ICON.phone}${esc(v.phone)}</a>
      <a class="btn sm green" href="https://wa.me/${waNumber(v.phone)}" target="_blank" rel="noopener" data-stop>${ICON.wa}واتساب</a>
      ${opts.followBtn && isDue(v) ? `<button class="btn sm wine" data-done="${v.id}" data-stop>تمت المتابعة ✓</button>` : ""}
    </div>
  </div>`;
}
function bindCards(root) {
  root.querySelectorAll("[data-stop]").forEach((el) => el.addEventListener("click", (e) => e.stopPropagation()));
  root.querySelectorAll("[data-edit]").forEach((el) => el.addEventListener("click", () => (location.hash = "#edit/" + el.dataset.edit)));
  root.querySelectorAll("[data-done]").forEach((el) => el.addEventListener("click", () => followDone(el.dataset.done)));
}
const emptyBox = (t) => `<div class="empty">${ICON.inbox}${t}</div>`;

async function followDone(id) {
  const v = S.visits.find((x) => x.id === id); if (!v) return;
  openModal(`<h3>تمت المتابعة مع ${esc(v.clientName)}</h3>
    <div class="field"><label>ميعاد المتابعة الجاية (اختياري)</label><input type="date" class="input" id="nextF"></div>
    <div class="field"><label>ملاحظة</label><textarea class="input" id="nextN" placeholder="اتكلمنا في إيه؟">${esc(v.notes || "")}</textarea></div>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="okF">حفظ</button></div>`);
  $("#okF").onclick = async () => {
    const nf = $("#nextF").value;
    try {
      await updateDoc(doc(db, "visits", id), { followUp: nf || v.followUp || "", followDone: !nf, notes: $("#nextN").value.trim(), lastContactAt: today(), updatedAt: serverTimestamp() });
      closeModal(); toast("اتسجلت المتابعة ✓"); render();
    } catch (e) { toast(errMsg(e), true); }
  };
}

// ============================ الرئيسية (سيلز) ============================
function pageHome(v) {
  const m = thisMonth();
  const s = periodStats(S.visits, m, (x) => (x.originalSalesId || x.salesId) === S.user.uid);
  s.commission = commissionTotal(S.user.uid, m);
  const due = S.visits.filter(isDue).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const recent = S.visits.slice(0, 5);
  const bars = targetBars(S.me, s);
  v.innerHTML = `
    <div class="card hero">
      <div class="hello">أهلاً ${esc(S.me.name)} 👋</div>
      <div class="sub">ده ملخص شغلك في ${monthLabel(m)}</div>
    </div>
    ${dailyPrompt()}
    ${bars ? `<div class="card"><h3>🎯 التارجت بتاعك الشهر ده</h3>${bars}</div>` : ""}
    ${kpis(s)}
    <button class="btn gold block" style="margin-bottom:12px;padding:15px;font-size:17px" onclick="location.hash='#new'">${ICON.plus} سجّل زيارة جديدة</button>
    <div class="quick no-print">
      <button onclick="location.hash='#followups'">${ICON.bell}<span>المتابعات</span></button>
      <button onclick="location.hash='#messages'">${ICON.msg}<span>رسايل العملاء</span></button>
      <button onclick="location.hash='#account'">${ICON.chart}<span>العمولة والـ KPI</span></button>
    </div>
    <div class="card"><h3>${ICON.bell.replace("<svg", '<svg width="20" height="20" style="fill:var(--wine)"')} متابعات مستنياك (${due.length})</h3>
      <div class="list">${due.slice(0, 5).map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات النهارده 👌")}</div>
      ${due.length > 5 ? `<button class="btn ghost block" style="margin-top:10px" onclick="location.hash='#followups'">شوف الكل</button>` : ""}
    </div>
    <div class="card"><h3>آخر زياراتك</h3><div class="list">${recent.map((x) => visitCard(x)).join("") || emptyBox("لسه مفيش زيارات. سجّل أول زيارة من الزرار اللي فوق")}</div></div>`;
  bindCards(v);
}

function dailyPrompt() {
  if (settings().weekend.includes(new Date().getDay())) return "";
  const r = dailyOf(S.user.uid, today());
  if (!r?.morning) return `<div class="card prompt-card" onclick="location.hash='#daily'"><b>☀️ صباح الخير! ابعت تقرير الصبح</b><span class="small">اكتب متابعات النهارده كام، والمتأخر كام، والزيارات كام.</span></div>`;
  if (!r.evening && new Date().getHours() >= 15) return `<div class="card prompt-card eve" onclick="location.hash='#daily'"><b>🌙 متنساش تقرير آخر اليوم</b><span class="small">اكتب خلّصت كام من المتابعات والمتأخر والزيارات.</span></div>`;
  return "";
}

// ============================ المتابعات ============================
function pageFollowups(v) {
  const pool = isLeader() ? S.visits.filter((x) => x.salesId === S.user.uid) : S.visits;
  const due = pool.filter(isDue).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const upcoming = pool.filter((x) => x.followUp && x.followUp > today() && !x.contracted && !x.followDone).sort((a, b) => a.followUp.localeCompare(b.followUp));
  v.innerHTML = `<div class="page-title"><h2>المتابعات</h2></div>
    <div class="card"><h3>النهارده والمتأخرة (${due.length})</h3><div class="list">${due.map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات متأخرة 👌")}</div></div>
    <div class="card"><h3>الجاية (${upcoming.length})</h3><div class="list">${upcoming.map((x) => visitCard(x)).join("") || emptyBox("مفيش متابعات جاية")}</div></div>`;
  bindCards(v);
}

// ============================ قائمة الزيارات ============================
function pageVisits(v) {
  const F = S.filters; if (!F.month) F.month = thisMonth();
  const admin = seesTeam();
  const sales = S.users.filter((u) => u.role !== "admin" || S.visits.some((x) => x.salesId === u.id));
  const dupPhones = admin ? duplicatePhones() : new Set();
  let list = S.visits.filter((x) => F.month === "all" || x.date?.startsWith(F.month));
  if (admin && F.sales !== "all") list = list.filter((x) => x.salesId === F.sales || x.originalSalesId === F.sales);
  if (F.status !== "all") list = list.filter((x) => (F.status === "site" ? x.siteVisit : F.status === "booked" ? x.booked : F.status === "contracted" ? x.contracted : F.status === "due" ? isDue(x) : true));
  const q = F.q.trim().toLowerCase();
  if (q) list = list.filter((x) => [x.clientName, x.phone, x.project, x.area, x.notes].join(" ").toLowerCase().includes(q));
  const chips = [["all", "الكل"], ["site", "نزل الموقع"], ["booked", "حجز"], ["contracted", "تعاقد"], ["due", "متابعة"]];
  const salesLabel = admin && F.sales !== "all" ? (S.users.find((u) => u.id === F.sales)?.name || "") : (admin ? "كل السيلز" : S.me.name);
  const statusLabel = chips.find((c) => c[0] === F.status)?.[1];
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">شيت الزيارات — ${monthLabel(F.month)}</div>
      <div>${esc(salesLabel)}${F.status !== "all" ? " • " + statusLabel : ""} • عدد الزيارات: ${list.length} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="print-only print-table">${printTable(list, admin)}</div>
    <div class="page-title no-print"><h2>${admin ? "كل الزيارات" : "زياراتي"}</h2>
      <div class="row">${admin && can("export") ? `<button class="btn sm ghost" id="csv">${ICON.dl}Excel</button>` : ""}${canPrint() ? `<button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div></div>
    <div class="no-print screen-part">
    <div class="toolbar">
      ${monthSelect("fMonth", F.month, true)}
      ${admin ? `<select class="input" id="fSales"><option value="all">كل السيلز</option>${sales.map((u) => `<option value="${u.id}" ${F.sales === u.id ? "selected" : ""}>${esc(u.name)}${u.active ? "" : " (متوقف)"}</option>`).join("")}</select>` : ""}
      <input class="input" id="fQ" placeholder="🔍 دور بالاسم أو التليفون أو المشروع" value="${esc(F.q)}">
    </div>
    <div class="chips" style="margin-bottom:12px">${chips.map(([k, t]) => `<button class="chip ${F.status === k ? "on" : ""}" data-st="${k}">${t}</button>`).join("")}</div>
    ${kpis(stats(list))}
    <div class="list" id="vlist">${list.map((x) => visitCard(x, { dup: dupPhones.has(digits(x.phone)) })).join("") || emptyBox("مفيش زيارات بالاختيارات دي")}</div>
    </div>`;
  $("#fMonth").onchange = (e) => { F.month = e.target.value; render(); };
  if (admin) $("#fSales").onchange = (e) => { F.sales = e.target.value; render(); };
  let t; $("#fQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; render(); const i = $("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); };
  v.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { F.status = b.dataset.st; render(); });
  if ($("#csv")) $("#csv").onclick = () => exportCSV(list, `زيارات-${F.month}`);
  bindCards(v);
}

function printTable(list, admin) {
  const yn = (b) => (b ? "✓" : "—");
  const tot = stats(list);
  return `<table class="t pt">
    <thead><tr><th>#</th><th>التاريخ</th><th>العميل</th><th>التليفون</th><th>المشروع</th><th>المنطقة</th><th>المصدر</th>
      <th>نزل الموقع</th><th>حجز</th><th>تعاقد</th><th>القيمة</th><th>المتابعة</th>${admin ? "<th>السيلز</th>" : ""}<th>ملاحظات / سبب عدم الحجز</th></tr></thead>
    <tbody>${list.map((v, i) => `<tr><td>${i + 1}</td><td>${fmtDate(v.date)}</td><td>${esc(v.clientName)}</td><td dir="ltr">${esc(v.phone)}</td>
      <td>${esc(v.project)}</td><td>${esc(v.area)}</td><td>${esc(v.source)}</td><td>${yn(v.siteVisit)}</td><td>${yn(v.booked)}</td><td>${yn(v.contracted)}</td>
      <td>${+v.price && seesMoney() ? money(v.price) : ""}</td><td>${fmtDate(v.followUp)}</td>${admin ? `<td>${esc(v.salesName)}</td>` : ""}
      <td class="wrap">${esc([!v.booked && v.lostReason ? "ماحجزش: " + v.lostReason : "", v.notes].filter(Boolean).join(" • "))}</td></tr>`).join("")}
      <tr class="total"><td colspan="7">الإجمالي: ${tot.visits} زيارة</td><td>${tot.site}</td><td>${tot.booked}</td><td>${tot.contracted}</td><td colspan="${admin ? 4 : 3}"></td></tr>
    </tbody></table>`;
}

function duplicatePhones() {
  const by = {};
  S.visits.forEach((x) => { const p = digits(x.phone); if (!p) return; (by[p] ||= new Set()).add(x.originalSalesId || x.salesId); });
  return new Set(Object.keys(by).filter((p) => by[p].size > 1));
}

// ============================ فورم الزيارة ============================
function pageForm(id) {
  const v = $("#view");
  const ex = id ? S.visits.find((x) => x.id === id) : null;
  if (id && !ex) { v.innerHTML = emptyBox("الزيارة دي مش موجودة"); return; }
  const readOnly = ex && !isAdmin() && ex.salesId !== S.user.uid && !can("editVisits");
  const st = settings();
  const d = ex || { date: today(), siteVisit: false, booked: false, contracted: false, source: "" };
  const admin = isAdmin();
  const salesOpts = S.users.filter((u) => u.active);
  const seg = (key, val) => `<div class="seg" data-seg="${key}"><button type="button" class="yes ${val ? "on" : ""}" data-v="1">نعم</button><button type="button" class="no ${!val ? "on" : ""}" data-v="0">لا</button></div>`;
  v.innerHTML = `
    <div class="page-title"><h2>${ex ? "تعديل زيارة" : "زيارة جديدة"}</h2><button class="btn sm ghost" onclick="history.back()">رجوع</button></div>
    <form class="card" id="vf" autocomplete="off">
      ${admin ? `<div class="field"><label>السيلز المسؤول</label><select class="input" id="salesId">${salesOpts.map((u) => `<option value="${u.id}" ${(ex ? ex.salesId : S.user.uid) === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></div>` : ""}
      <div class="grid2">
        <div class="field"><label>تاريخ الزيارة <span class="req">*</span></label><input type="date" class="input" id="date" value="${esc(d.date)}" required></div>
        <div class="field"><label>اسم العميل <span class="req">*</span></label><input class="input" id="clientName" value="${esc(d.clientName || "")}" required></div>
        <div class="field"><label>رقم التليفون <span class="req">*</span></label><input class="input ltr" id="phone" inputmode="tel" value="${esc(d.phone || "")}" required placeholder="01xxxxxxxxx"></div>
        <div class="field"><label>المشروع</label><input class="input" id="project" list="dlP" value="${esc(d.project || "")}"><datalist id="dlP">${st.projects.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
        <div class="field"><label>المنطقة</label><input class="input" id="area" list="dlA" value="${esc(d.area || "")}"><datalist id="dlA">${st.areas.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
        <div class="field"><label>ميعاد المتابعة</label><input type="date" class="input" id="followUp" value="${esc(d.followUp || "")}"></div>
      </div>
      <div class="field"><label>مصدر العميل</label><div class="chips" id="srcChips">${st.sources.map((s) => `<button type="button" class="chip ${d.source === s ? "on" : ""}" data-src="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>
      <div class="grid2">
        <div class="field"><label>نزل الموقع؟</label>${seg("siteVisit", d.siteVisit)}</div>
        <div class="field"><label>حجز؟</label>${seg("booked", d.booked)}</div>
        <div class="field"><label>تعاقد؟</label>${seg("contracted", d.contracted)}</div>
      </div>
      <div id="boxLost" class="sub-box">
        <div class="field" style="margin:0"><label>ليه ماحجزش؟</label><div class="chips" id="lostChips">${st.lossReasons.map((s) => `<button type="button" class="chip ${d.lostReason === s ? "on" : ""}" data-lost="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>
      </div>
      <div id="boxDeal" class="sub-box">
        <div class="grid2">
          <div class="field"><label>الوحدة</label><input class="input" id="unit" value="${esc(d.unit || "")}" placeholder="مثلاً: شقة 3 غرف - B12"></div>
          <div class="field"><label>قيمة الوحدة (ج.م)</label><input class="input ltr" id="price" type="number" min="0" inputmode="numeric" value="${esc(d.price || "")}" placeholder="0"></div>
          <div class="field" id="boxCDate"><label>تاريخ التعاقد</label><input type="date" class="input" id="contractDate" value="${esc(d.contractDate || "")}"></div>
          <div class="field"><label>نوع الوحدة</label><div class="chips">${["سكني", "تجاري"].map((t) => `<button type="button" class="chip ${(d.propertyType || "سكني") === t ? "on" : ""}" data-ptype="${t}">${t}</button>`).join("")}</div></div>
          <div class="field"><label>العميل ده</label><div class="chips">${[["شركة", "عميل الشركة"], ["شخصي", "عميل شخصي (جبته بنفسي)"]].map(([k, t]) => `<button type="button" class="chip ${(d.leadType || "شركة") === k ? "on" : ""}" data-ltype="${k}">${t}</button>`).join("")}</div></div>
          ${admin ? `<div class="field"><label>نسبة عمولة يدوي ‰ (اختياري)</label><input class="input ltr" id="ovrF" type="number" min="0" step="0.5" value="${esc(d.commissionOverride ?? "")}" placeholder="سيبها فاضية للحساب الأوتوماتيك"></div>` : ""}
        </div>
      </div>
      <div class="field"><label>ملاحظات</label><textarea class="input" id="notes" placeholder="العميل عايز إيه؟ الخطوة الجاية؟">${esc(d.notes || "")}</textarea></div>
      <p id="dupWarn" class="badge red hidden" style="display:block;margin-bottom:12px"></p>
      ${readOnly ? '<p class="badge" style="display:block;text-align:center;padding:10px">👁️ عرض بس — مش مسموح لك تعدّل زيارات غيرك</p>' : `<button class="btn gold block" type="submit" id="saveBtn" style="padding:15px;font-size:17px">${ex ? "حفظ التعديل" : "حفظ الزيارة"}</button>`}
      ${ex && (admin || can("deleteVisits")) ? `<button class="btn red block" type="button" id="delBtn" style="margin-top:10px">مسح الزيارة</button>` : ""}
    </form>`;
  const vals = { siteVisit: !!d.siteVisit, booked: !!d.booked, contracted: !!d.contracted, source: d.source || "", lostReason: d.lostReason || "", propertyType: d.propertyType || "سكني", leadType: d.leadType || "شركة" };
  v.querySelectorAll("[data-ptype]").forEach((b) => b.onclick = () => { vals.propertyType = b.dataset.ptype; v.querySelectorAll("[data-ptype]").forEach((x) => x.classList.toggle("on", x === b)); });
  v.querySelectorAll("[data-ltype]").forEach((b) => b.onclick = () => { vals.leadType = b.dataset.ltype; v.querySelectorAll("[data-ltype]").forEach((x) => x.classList.toggle("on", x === b)); });
  const syncBoxes = () => {
    $("#boxLost").classList.toggle("hidden", vals.booked || vals.contracted);
    $("#boxDeal").classList.toggle("hidden", !(vals.booked || vals.contracted));
    $("#boxCDate").classList.toggle("hidden", !vals.contracted);
    if (vals.contracted && !$("#contractDate").value) $("#contractDate").value = today();
  };
  v.querySelectorAll("[data-seg]").forEach((sg) => sg.querySelectorAll("button").forEach((b) => b.onclick = () => {
    const key = sg.dataset.seg; vals[key] = b.dataset.v === "1";
    // اللي تعاقد أكيد حجز، واللي حجز أكيد نزل الموقع (نظبطها لوحدها)
    if (key === "contracted" && vals.contracted) { vals.booked = true; vals.siteVisit = true; }
    if (key === "booked" && vals.booked) vals.siteVisit = true;
    if (key === "booked" && !vals.booked) vals.contracted = false;
    v.querySelectorAll("[data-seg]").forEach((g) => g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", (x.dataset.v === "1") === vals[g.dataset.seg])));
    syncBoxes();
  }));
  syncBoxes();
  v.querySelectorAll("[data-lost]").forEach((b) => b.onclick = () => { vals.lostReason = vals.lostReason === b.dataset.lost ? "" : b.dataset.lost; v.querySelectorAll("[data-lost]").forEach((x) => x.classList.toggle("on", x.dataset.lost === vals.lostReason)); });
  v.querySelectorAll("[data-src]").forEach((b) => b.onclick = () => { vals.source = vals.source === b.dataset.src ? "" : b.dataset.src; v.querySelectorAll("[data-src]").forEach((x) => x.classList.toggle("on", x.dataset.src === vals.source)); });
  $("#phone").addEventListener("blur", () => {
    const p = digits($("#phone").value); const w = $("#dupWarn");
    const other = p && S.visits.find((x) => digits(x.phone) === p && x.id !== id);
    if (other) { w.textContent = `⚠️ الرقم ده متسجل قبل كده: ${other.clientName} (${fmtDate(other.date)})`; w.classList.remove("hidden"); } else w.classList.add("hidden");
  });
  if (readOnly) v.querySelectorAll("#vf input, #vf textarea, #vf select, #vf .seg button, #vf .chip").forEach((el) => (el.disabled = true));
  $("#vf").onsubmit = async (e) => {
    e.preventDefault();
    if (readOnly) return;
    const phone = $("#phone").value.trim();
    if (digits(phone).length < 8) { toast("رقم التليفون ناقص", true); return; }
    const salesId = admin ? $("#salesId").value : S.user.uid;
    const salesUser = admin ? S.users.find((u) => u.id === salesId) : S.me;
    const salesName = salesUser?.name || "";
    const leaderId = admin ? (salesUser?.leaderId || "") : myLeaderId();
    const data = {
      date: $("#date").value, clientName: $("#clientName").value.trim(), phone,
      project: $("#project").value.trim(), area: $("#area").value.trim(), source: vals.source,
      siteVisit: vals.siteVisit, booked: vals.booked, contracted: vals.contracted,
      followUp: $("#followUp").value, notes: $("#notes").value.trim(), updatedAt: serverTimestamp(),
      lostReason: vals.booked || vals.contracted ? "" : vals.lostReason,
      unit: vals.booked || vals.contracted ? $("#unit").value.trim() : "",
      price: vals.booked || vals.contracted ? Math.max(0, +$("#price").value || 0) : 0,
      contractDate: vals.contracted ? ($("#contractDate").value || today()) : "",
      propertyType: vals.propertyType, leadType: vals.leadType,
    };
    if (admin) { const o = $("#ovrF")?.value.trim(); data.commissionOverride = o === "" || o === undefined ? null : +o; }
    if (ex && ex.followUp !== data.followUp) data.followDone = false;
    const btn = $("#saveBtn"); btn.disabled = true;
    try {
      if (ex) {
        if (admin) { data.salesId = salesId; data.salesName = salesName; data.leaderId = leaderId; }
        await updateDoc(doc(db, "visits", ex.id), data);
        toast("اتحفظ التعديل ✓");
      } else {
        await addDoc(collection(db, "visits"), {
          ...data, salesId, salesName, originalSalesId: salesId, originalSalesName: salesName, leaderId,
          followDone: false, lastMsgAt: "", createdBy: S.user.uid, createdAt: serverTimestamp(), createdAtMs: Date.now(),
        });
        toast("اتسجلت الزيارة ✓");
      }
      location.hash = seesTeam() ? "#all" : "#visits";
    } catch (err) { console.error(err); toast(errMsg(err), true); btn.disabled = false; }
  };
  if ($("#delBtn")) $("#delBtn").onclick = async () => {
    if (!confirm(`متأكد إنك عايز تمسح زيارة ${ex.clientName}؟ مش هينفع ترجعها.`)) return;
    try { await deleteDoc(doc(db, "visits", ex.id)); toast("اتمسحت"); location.hash = seesTeam() ? "#all" : "#visits"; } catch (err) { toast(errMsg(err), true); }
  };
}

// ============================ الرسايل ============================
function clientsForMessages() {
  // عميل واحد لكل رقم (آخر حالة ليه)
  const by = {};
  S.visits.forEach((v) => {
    const p = digits(v.phone); if (!p) return;
    const c = by[p] ||= { phone: v.phone, p, name: v.clientName, project: v.project, area: v.area, salesId: v.salesId, salesName: v.salesName, stage: "visit", lastMsgAt: "", ids: [], date: v.date };
    c.ids.push(v.id);
    const rank = { visit: 0, site: 1, booked: 2, contracted: 3 };
    const st = stageOf(v);
    if (rank[st] >= rank[c.stage]) { c.stage = st; c.project = v.project || c.project; }
    if ((v.date || "") > (c.date || "")) { c.date = v.date; c.name = v.clientName; c.salesId = v.salesId; c.salesName = v.salesName; }
    if ((v.lastMsgAt || "") > c.lastMsgAt) c.lastMsgAt = v.lastMsgAt;
  });
  return Object.values(by);
}
const tplKey = (stage) => (stage === "contracted" ? "contracted" : stage === "booked" ? "booked" : "visited");
function fillTpl(tpl, c) {
  const sales = c.salesId === S.user.uid ? S.me.name : (c.salesName || S.me.name);
  return tpl.replaceAll("{العميل}", c.name || "").replaceAll("{المشروع}", c.project || "").replaceAll("{السيلز}", sales).replaceAll("{المنطقة}", c.area || "");
}
function pageMessages(v) {
  const F = S.filters; const st = settings();
  const all = clientsForMessages();
  const needs = (c) => !c.lastMsgAt || daysBetween(c.lastMsgAt, today()) >= (+st.remindDays || 30);
  const tabs = [
    ["due", "محتاجين تواصل", all.filter(needs)],
    ["visited", "نزلوا زيارة", all.filter((c) => c.stage === "visit" || c.stage === "site")],
    ["booked", "حجزوا", all.filter((c) => c.stage === "booked")],
    ["contracted", "تعاقدوا", all.filter((c) => c.stage === "contracted")],
  ];
  const cur = tabs.find((t) => t[0] === F.msgTab) || tabs[0];
  const list = cur[2].sort((a, b) => (a.lastMsgAt || "").localeCompare(b.lastMsgAt || ""));
  v.innerHTML = `
    <div class="page-title"><h2>رسايل العملاء</h2>${isAdmin() ? `<button class="btn sm ghost" onclick="location.hash='#settings'">${ICON.gear}تعديل الرسايل</button>` : ""}</div>
    <div class="chips" style="margin-bottom:12px">${tabs.map(([k, t, l]) => `<button class="chip ${cur[0] === k ? "on" : ""}" data-tab="${k}">${t} (${l.length})</button>`).join("")}</div>
    ${cur[0] === "due" ? `<p class="muted small" style="margin:0 2px 12px">العملاء اللي مابعتلهمش رسالة من ${st.remindDays} يوم أو أكتر.</p>` : `<div class="card"><h3>الرسالة الجاهزة</h3><div class="tpl-preview">${esc(st.templates[cur[0]])}</div><p class="muted small" style="margin:8px 0 0">الأبلكيشن بيحط اسم العميل والمشروع واسمك مكان الكلام اللي بين { } لوحده.</p></div>`}
    <div class="list">${list.map((c) => `
      <div class="vcard st-${c.stage}">
        <div class="top-line"><div class="name">${esc(c.name)}</div><span class="badge ${c.stage === "contracted" ? "green" : c.stage === "booked" ? "amber" : "blue"}">${STAGE_LABEL[c.stage]}</span></div>
        <div class="meta">${esc(c.project || "—")} • ${esc(c.phone)}${seesTeam() ? " • " + esc(c.salesName || "") : ""}</div>
        <div class="msg-state ${c.lastMsgAt ? "muted" : ""}" style="margin-top:4px;color:${c.lastMsgAt ? "" : "var(--red)"}">${c.lastMsgAt ? `آخر رسالة: ${fmtDate(c.lastMsgAt)} (من ${daysBetween(c.lastMsgAt, today())} يوم)` : "لسه مابعتلوش رسالة"}</div>
        <div class="acts"><button class="btn sm green" data-wa="${c.p}">${ICON.wa}ابعت رسالة واتساب</button></div>
      </div>`).join("") || emptyBox("مفيش عملاء هنا")}</div>`;
  v.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => { F.msgTab = b.dataset.tab; render(); });
  v.querySelectorAll("[data-wa]").forEach((b) => b.onclick = async () => {
    const c = all.find((x) => x.p === b.dataset.wa); if (!c) return;
    const text = fillTpl(st.templates[tplKey(c.stage)], c);
    window.open(`https://wa.me/${waNumber(c.phone)}?text=${encodeURIComponent(text)}`, "_blank");
    try {
      const batch = writeBatch(db);
      c.ids.forEach((id) => { const vv = S.visits.find((x) => x.id === id); if (vv && (isAdmin() || vv.salesId === S.user.uid)) batch.update(doc(db, "visits", id), { lastMsgAt: today() }); });
      await batch.commit();
    } catch (e) { console.error(e); }
  });
}

// ============================ تقارير المدير ============================
function pageAdmin(v) {
  const F = S.filters; if (!F.month) F.month = thisMonth();
  const monthList = S.visits.filter((x) => inMonth(x.date, F.month));
  const people = S.users.filter((u) => u.role !== "admin" || S.visits.some((x) => x.originalSalesId === u.id));
  const rows = people.map((u) => {
    const due = S.visits.filter((x) => x.salesId === u.id && isDue(x)).length;
    return { u, ...periodStats(S.visits, F.month, (x) => (x.originalSalesId || x.salesId) === u.id), due, comm: commissionTotal(u.id, F.month) };
  });
  const tot = periodStats(S.visits, F.month); tot.due = S.visits.filter(isDue).length;
  const best = Math.max(0, ...rows.map((r) => r.contracted));
  const comm = seesMoney();
  tot.commission = rows.reduce((a, r) => a + r.comm, 0);
  const tgtCell = (r) => {
    if (F.month === "all") return "—";
    const parts = [];
    if (+r.u.targetVisits) parts.push(`زيارات ${pct(r.visits, r.u.targetVisits)}%`);
    if (+r.u.targetContracts) parts.push(`تعاقد ${pct(r.contracted, r.u.targetContracts)}%`);
    if (+r.u.targetSales && seesMoney()) parts.push(`مبيعات ${pct(r.sales, r.u.targetSales)}%`);
    return parts.join("<br>") || '<span class="muted">مفيش</span>';
  };
  // أسباب عدم الحجز
  const lost = {}; monthList.filter((x) => !x.booked && !x.contracted).forEach((x) => { const k = x.lostReason || "مش متحدد"; lost[k] = (lost[k] || 0) + 1; });
  const lostArr = Object.entries(lost).sort((a, b) => b[1] - a[1]);
  const lostTotal = lostArr.reduce((s, x) => s + x[1], 0);
  const dups = duplicatePhones();
  const dupList = [...dups].map((p) => S.visits.filter((x) => digits(x.phone) === p));
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">تقرير زيارات السيلز — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>تقارير السيلز</h2>
      <div class="row">${canPrint() ? `<button class="btn sm ghost" id="csv">${ICON.dl}Excel</button><button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div></div>
    ${isAdmin() && backupDue() ? `<div class="card backup-card no-print"><div><b>💾 وقت النسخة الاحتياطية</b><div class="small">${settings().lastBackupAt ? `آخر نسخة كانت ${fmtDate(settings().lastBackupAt)}` : "لسه ماخدتش أي نسخة"}. خد نسخة Excel دلوقتي واحتفظ بيها عندك.</div></div><button class="btn gold sm" id="bkBtn">${ICON.dl}خد نسخة</button></div>` : ""}
    <div class="quick no-print">
      ${can("kpi") ? `<button onclick="location.hash='#kpi'">${ICON.chart}<span>KPI</span></button>` : ""}
      ${can("daily") ? `<button onclick="location.hash='#daily'">${ICON.bell}<span>التقارير اليومية</span></button>` : ""}
      <button onclick="location.hash='#messages'">${ICON.msg}<span>الرسايل</span></button>
      ${isAdmin() ? `<button onclick="location.hash='#settings'">${ICON.gear}<span>الإعدادات</span></button>` : `<button onclick="location.hash='#followups'">${ICON.bell}<span>متابعاتي</span></button>`}
    </div>
    <div class="toolbar no-print">${monthSelect("aMonth", F.month, true)}</div>
    ${kpis(tot)}
    <div class="card"><h3>أداء كل سيلز — ${monthLabel(F.month)}</h3>
      <div class="table-wrap"><table class="t">
        <thead><tr><th>السيلز</th><th>الزيارات</th><th>نزل الموقع</th><th>حجز</th><th>تعاقد</th><th>% الحجز</th><th>% التعاقد</th>${comm ? "<th>قيمة التعاقدات</th><th>العمولة</th>" : ""}<th>التارجت</th><th>متابعات متأخرة</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td>${esc(r.u.name)}${r.u.active ? "" : ' <span class="badge red">متوقف</span>'}</td>
          <td>${r.visits}</td><td>${r.site}</td><td>${r.booked}</td>
          <td class="${r.contracted && r.contracted === best ? "top-star" : ""}">${r.contracted}${r.contracted && r.contracted === best ? " ⭐" : ""}</td>
          <td>${pct(r.booked, r.visits)}%</td><td>${pct(r.contracted, r.visits)}%</td>
          ${comm ? `<td>${money(r.sales)}</td><td>${money(r.comm)}</td>` : ""}<td class="small">${tgtCell(r)}</td>
          <td>${r.due ? `<span class="badge amber">${r.due}</span>` : "0"}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">لسه مفيش سيلز. ضيفهم من صفحة «الفريق»</td></tr>`}
          <tr class="total"><td>الإجمالي</td><td>${tot.visits}</td><td>${tot.site}</td><td>${tot.booked}</td><td>${tot.contracted}</td><td>${pct(tot.booked, tot.visits)}%</td><td>${pct(tot.contracted, tot.visits)}%</td>${comm ? `<td>${money(tot.sales)}</td><td>${money(tot.commission)}</td>` : ""}<td></td><td>${tot.due}</td></tr>
        </tbody></table></div>
      <p class="muted small" style="margin:8px 2px 0">كل زيارة بتتحسب للسيلز اللي جابها، حتى لو اتنقلت لسيلز تاني بعدين. والتعاقد وقيمته بيتحسبوا في شهر التعاقد.</p>
    </div>
    <div class="card"><h3>ليه العملاء ماحجزوش؟ — ${monthLabel(F.month)}</h3>
      ${lostArr.length ? lostArr.map(([k, n]) => `<div class="tbar"><div class="tbar-top"><b>${esc(k)}</b><span>${n} عميل <b>${pct(n, lostTotal)}%</b></span></div>
        <div class="tbar-track"><div class="tbar-fill lost" style="width:${pct(n, lostTotal)}%"></div></div></div>`).join("") : '<p class="muted" style="margin:0">مفيش عملاء ماحجزوش في الفترة دي.</p>'}
    </div>
    ${dupList.length ? `<div class="card no-print"><h3>⚠️ عملاء متسجلين عند أكتر من سيلز (${dupList.length})</h3><div class="list">${dupList.map((g) => `<div class="vcard"><div class="name">${esc(g[0].clientName)} • ${esc(g[0].phone)}</div><div class="meta">${g.map((x) => `${esc(x.originalSalesName || x.salesName)} (${fmtDate(x.date)})`).join(" ، ")}</div></div>`).join("")}</div></div>` : ""}
    ${isAdmin() ? `<div class="row no-print" style="margin-top:6px"><button class="btn ghost" id="bk2">${ICON.dl}نسخة احتياطية كاملة (Excel)</button></div>` : ""}`;
  $("#aMonth").onchange = (e) => { F.month = e.target.value; render(); };
  if ($("#bkBtn")) $("#bkBtn").onclick = doBackup;
  if ($("#bk2")) $("#bk2").onclick = doBackup;
  if ($("#csv")) $("#csv").onclick = () => exportCSV(monthList, `تقرير-${F.month}`);
  if (scopeOf() === "team") $(".page-title h2").textContent = "تقارير فريقي";
}

function exportCSV(list, name) {
  const H = ["تاريخ الزيارة", "اسم العميل", "رقم التليفون", "المشروع", "المنطقة", "مصدر العميل", "نزل الموقع", "حجز", "تعاقد", "تاريخ التعاقد", "الوحدة", "القيمة", "سبب عدم الحجز", "ميعاد المتابعة", "ملاحظات", "السيلز الحالي", "السيلز اللي جابه"];
  const yn = (b) => (b ? "نعم" : "لا");
  const rows = list.map((v) => [fmtDate(v.date), v.clientName, "\u200E" + (v.phone || ""), v.project, v.area, v.source, yn(v.siteVisit), yn(v.booked), yn(v.contracted), fmtDate(v.contractDate), v.unit, seesMoney() ? +v.price || "" : "", v.booked ? "" : v.lostReason, fmtDate(v.followUp), v.notes, v.salesName, v.originalSalesName]);
  const csv = [H, ...rows].map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `${name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ============================ الفريق ============================
function pageTeam(v) {
  const count = (id) => S.visits.filter((x) => x.salesId === id).length;
  const made = (id) => S.visits.filter((x) => x.originalSalesId === id).length;
  v.innerHTML = `
    <div class="page-title"><h2>الفريق</h2><button class="btn sm gold" id="addU">${ICON.plus}إضافة حساب</button></div>
    <div class="list">${S.users.map((u) => `
      <div class="vcard" style="cursor:default;border-right-color:${u.active ? "var(--gold)" : "var(--red)"}">
        <div class="top-line"><div class="name">${esc(u.name)}</div>
          <span class="badge ${u.role === "admin" ? "wine" : u.role === "sales" ? "" : "amber"}">${ROLE_LABEL[u.role] || "سيلز"}</span><span class="badge ${u.active ? "green" : "red"}">${u.active ? "شغال" : "متوقف"}</span></div>
        <div class="meta" style="direction:ltr;text-align:right">${esc(u.email)}${u.phone ? " • " + esc(u.phone) : ""}</div>
        <div class="meta">عملاء معاه دلوقتي: <b>${count(u.id)}</b> • زيارات جابها: <b>${made(u.id)}</b></div>
        ${u.role !== "admin" ? `<div class="meta">👁️ يشوف: <b>${SCOPES[permsOf(u).scope]}</b>${u.leaderId ? ` • تبع: <b>${esc(S.users.find((x) => x.id === u.leaderId)?.name || "")}</b>` : ""}</div>` : ""}
        ${u.role !== "admin" && permsOf(u).scope === "team" ? `<div class="meta">👥 فريقه: <b>${esc(S.users.filter((x) => x.leaderId === u.id).map((x) => x.name).join("، ") || "لسه مفيش")}</b></div>` : ""}
        ${u.role !== "admin" ? `<div class="meta">🎯 التارجت الشهري: ${[+u.targetVisits ? `${u.targetVisits} زيارة` : "", +u.targetContracts ? `${u.targetContracts} تعاقد` : "", +u.targetSales ? money(u.targetSales) : "", +u.targetCalls ? `${u.targetCalls} مكالمة` : "", +u.targetNewNumbers ? `${u.targetNewNumbers} رقم جديد` : "", +u.targetScheduled ? `${u.targetScheduled} زيارة متحددة` : ""].filter(Boolean).join(" • ") || "مش متحدد"}</div>` : ""}
        ${u.id !== S.user.uid ? `<div class="acts">
          <button class="btn sm gold" data-tgt="${u.id}">🎯 التارجت</button>
          ${u.role !== "admin" ? `<button class="btn sm wine" onclick="location.hash='#statement/${u.id}'">كشف الحساب</button>` : ""}
          <button class="btn sm ghost" data-ren="${u.id}">تعديل الاسم</button>
          <button class="btn sm ghost" data-role="${u.id}">🔑 الصلاحيات</button>
          <button class="btn sm ${u.active ? "red" : "wine"}" data-act="${u.id}">${u.active ? "إيقاف الحساب" : "تشغيل الحساب"}</button>
          ${count(u.id) ? `<button class="btn sm wine" data-move="${u.id}">نقل عملاؤه لسيلز تاني</button>` : ""}
          <button class="btn sm ghost" data-reset="${u.email}">ابعت رابط الباسورد</button>
        </div>` : `<div class="acts"><button class="btn sm ghost" data-ren="${u.id}">تعديل اسمي</button></div>`}
      </div>`).join("")}</div>
    <div class="card" style="margin-top:14px"><h3>لما سيلز يمشي</h3>
      <p class="muted" style="margin:0">١) دوس <b>«نقل عملاؤه لسيلز تاني»</b> واختار السيلز الجديد، كل العملاء والمتابعات هتروح له.<br>٢) دوس <b>«إيقاف الحساب»</b> فمايقدرش يدخل تاني.<br>شغله القديم بيفضل محسوب باسمه في التقارير، ومفيش أي حاجة بتتمسح.</p></div>`;
  $("#addU").onclick = addUserModal;
  v.querySelectorAll("[data-role]").forEach((b) => b.onclick = () => roleModal(S.users.find((x) => x.id === b.dataset.role)));
  v.querySelectorAll("[data-act]").forEach((b) => b.onclick = async () => {
    const u = S.users.find((x) => x.id === b.dataset.act);
    const msg = u.active ? `إيقاف حساب ${u.name}؟ مش هيقدر يدخل الأبلكيشن، وشغله هيفضل محفوظ.` : `تشغيل حساب ${u.name} تاني؟`;
    if (!confirm(msg)) return;
    try { await updateDoc(doc(db, "users", u.id), { active: !u.active }); toast(u.active ? "اتوقف الحساب" : "الحساب اشتغل"); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-move]").forEach((b) => b.onclick = () => moveModal(b.dataset.move));
  v.querySelectorAll("[data-tgt]").forEach((b) => b.onclick = () => {
    const u = S.users.find((x) => x.id === b.dataset.tgt);
    openModal(`<h3>🎯 تارجت ${esc(u.name)} الشهري</h3>
      <p class="muted small" style="margin-top:0">سيب الخانة فاضية لو مش عايز تحدد تارجت ليها. التارجت بيتطبق على كل شهر.</p>
      <div class="field"><label>عدد الزيارات</label><input class="input ltr" id="tgV" type="number" min="0" inputmode="numeric" value="${esc(u.targetVisits || "")}"></div>
      <div class="field"><label>عدد التعاقدات</label><input class="input ltr" id="tgC" type="number" min="0" inputmode="numeric" value="${esc(u.targetContracts || "")}"></div>
      <div class="field"><label>قيمة المبيعات (ج.م)</label><input class="input ltr" id="tgS" type="number" min="0" inputmode="numeric" value="${esc(u.targetSales || "")}"></div>
      <div class="grid2">
        <div class="field"><label>المكالمات في الشهر</label><input class="input ltr" id="tgK" type="number" min="0" inputmode="numeric" value="${esc(u.targetCalls || "")}"></div>
        <div class="field"><label>أرقام جديدة في الشهر</label><input class="input ltr" id="tgN" type="number" min="0" inputmode="numeric" value="${esc(u.targetNewNumbers || "")}"></div>
        <div class="field"><label>زيارات يحددها في الشهر</label><input class="input ltr" id="tgH" type="number" min="0" inputmode="numeric" value="${esc(u.targetScheduled || "")}"></div>
      </div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="tgOk">حفظ</button></div>`);
    $("#tgOk").onclick = async () => {
      try {
        await updateDoc(doc(db, "users", u.id), { targetVisits: +$("#tgV").value || 0, targetContracts: +$("#tgC").value || 0, targetSales: +$("#tgS").value || 0, targetCalls: +$("#tgK").value || 0, targetNewNumbers: +$("#tgN").value || 0, targetScheduled: +$("#tgH").value || 0 });
        closeModal(); toast("اتحفظ التارجت ✓");
      } catch (e) { toast(errMsg(e), true); }
    };
  });
  v.querySelectorAll("[data-reset]").forEach((b) => b.onclick = async () => {
    try { await sendPasswordResetEmail(auth, b.dataset.reset); toast("اتبعت إيميل تعيين الباسورد ✓"); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-ren]").forEach((b) => b.onclick = () => {
    const u = S.users.find((x) => x.id === b.dataset.ren);
    openModal(`<h3>تعديل البيانات</h3>
      <div class="field"><label>الاسم</label><input class="input" id="rn" value="${esc(u.name)}"></div>
      <div class="field"><label>الموبايل</label><input class="input ltr" id="rp" value="${esc(u.phone || "")}"></div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="rok">حفظ</button></div>`);
    $("#rok").onclick = async () => {
      const name = $("#rn").value.trim(); if (!name) return;
      try {
        await updateDoc(doc(db, "users", u.id), { name, phone: $("#rp").value.trim() });
        // نحدث الاسم على زياراته
        const mine = S.visits.filter((x) => x.salesId === u.id || x.originalSalesId === u.id);
        for (let i = 0; i < mine.length; i += 400) {
          const batch = writeBatch(db);
          mine.slice(i, i + 400).forEach((x) => { const up = {}; if (x.salesId === u.id) up.salesName = name; if (x.originalSalesId === u.id) up.originalSalesName = name; batch.update(doc(db, "visits", x.id), up); });
          await batch.commit();
        }
        if (u.id === S.user.uid) $("#topUser").textContent = `${name} • مدير`;
        closeModal(); toast("اتحفظ ✓"); render();
      } catch (e) { toast(errMsg(e), true); }
    };
  });
}

// ---------- محرر الصلاحيات (قالب جاهز + تشغيل/قفل كل صلاحية) ----------
function permEditor(u = {}) {
  const role = u.role || "sales";
  const p = permsOf({ ...u, role });
  const leaders = S.users.filter((x) => x.active && x.id !== u.id && x.role !== "admin" && permsOf(x).scope === "team");
  return `<div class="field"><label>نوع الحساب (اختار قالب وبعدين عدّل اللي تحبه)</label>
      <div class="chips" id="pePreset">${Object.entries(PRESETS).map(([k, v]) => `<button type="button" class="chip ${k === role ? "on" : ""}" data-preset="${k}">${v.label}</button>`).join("")}</div></div>
    <div id="peBody" ${role === "admin" ? 'style="display:none"' : ""}>
      <div class="field"><label>يشوف شغل مين؟</label>
        <div class="seg" id="peScope">${Object.entries(SCOPES).map(([k, t]) => `<button type="button" class="${p.scope === k ? "on yes" : ""}" data-scope="${k}">${t}</button>`).join("")}</div></div>
      <div class="perm-list" id="pePerms">${PERMS.map((x) => `<label class="perm"><span><b>${x.label}</b><small>${x.help}</small></span>
        <input type="checkbox" class="switch" data-perm="${x.key}" ${p[x.key] ? "checked" : ""}></label>`).join("")}</div>
      <div class="field" style="margin-top:12px"><label>تبع مين؟ (التيم ليدر بتاعه)</label>
        <select class="input" id="peLeader"><option value="">تبع المدير على طول</option>${leaders.map((l) => `<option value="${l.id}" ${l.id === u.leaderId ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select></div>
    </div>
    <p class="badge wine" id="peAdminNote" style="display:${role === "admin" ? "block" : "none"};padding:10px">⚠️ المدير الكامل بيشوف ويعدّل كل حاجة زيك بالظبط (للشريك بس).</p>`;
}
function bindPermEditor() {
  const st = { role: $("#pePreset .chip.on")?.dataset.preset || "sales" };
  const apply = (perms) => {
    $("#peScope").querySelectorAll("button").forEach((b) => (b.className = b.dataset.scope === perms.scope ? "on yes" : ""));
    $("#pePerms").querySelectorAll("[data-perm]").forEach((c) => (c.checked = !!perms[c.dataset.perm]));
  };
  $("#pePreset").querySelectorAll("[data-preset]").forEach((b) => b.onclick = () => {
    st.role = b.dataset.preset;
    $("#pePreset").querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === b));
    $("#peBody").style.display = st.role === "admin" ? "none" : "";
    $("#peAdminNote").style.display = st.role === "admin" ? "block" : "none";
    if (st.role !== "admin") apply(permsOf({ role: st.role }));
  });
  $("#peScope").querySelectorAll("button").forEach((b) => b.onclick = () => $("#peScope").querySelectorAll("button").forEach((x) => (x.className = x === b ? "on yes" : "")));
  return () => {
    if (st.role === "admin") return { role: "admin", perms: {}, leaderId: "" };
    const perms = { scope: $("#peScope .on")?.dataset.scope || "own" };
    $("#pePerms").querySelectorAll("[data-perm]").forEach((c) => (perms[c.dataset.perm] = c.checked));
    return { role: st.role, perms, leaderId: $("#peLeader").value };
  };
}
function roleModal(u) {
  openModal(`<h3>صلاحيات ${esc(u.name)}</h3>${permEditor(u)}
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="rlOk">حفظ</button></div>`);
  const read = bindPermEditor();
  $("#rlOk").onclick = async () => {
    const r = read();
    if (r.role === "admin" && u.role !== "admin" && !confirm(`${u.name} هيبقى عنده صلاحيات كاملة زيك (كل البيانات والفلوس). متأكد؟`)) return;
    const btn = $("#rlOk"); btn.disabled = true;
    try {
      await updateDoc(doc(db, "users", u.id), r);
      // نحدّث "تبع مين" على شغله القديم عشان التيم ليدر الجديد يشوفه
      if ((u.leaderId || "") !== r.leaderId) {
        const refs = [...S.visits.filter((x) => x.salesId === u.id).map((x) => doc(db, "visits", x.id)), ...S.daily.filter((x) => x.salesId === u.id).map((x) => doc(db, "daily", x.id)),
          ...S.adjustments.filter((x) => x.salesId === u.id).map((x) => doc(db, "adjustments", x.id)), ...S.ratings.filter((x) => x.salesId === u.id).map((x) => doc(db, "kpiRatings", x.id))];
        for (let i = 0; i < refs.length; i += 400) { const batch = writeBatch(db); refs.slice(i, i + 400).forEach((x) => batch.update(x, { leaderId: r.leaderId })); await batch.commit(); }
      }
      closeModal(); toast("اتحفظت الصلاحيات ✓");
    } catch (e) { console.error(e); toast(errMsg(e), true); btn.disabled = false; }
  };
}

function addUserModal() {
  openModal(`<h3>إضافة حساب جديد</h3>
    <div class="field"><label>الاسم <span class="req">*</span></label><input class="input" id="nuName"></div>
    <div class="field"><label>الإيميل <span class="req">*</span></label><input class="input ltr" id="nuEmail" type="email" inputmode="email"></div>
    <div class="field"><label>الموبايل</label><input class="input ltr" id="nuPhone" inputmode="tel"></div>
    ${permEditor()}
    <p class="muted small">هيتبعت له إيميل فيه رابط يعمل منه الباسورد بتاعه بنفسه، وبعدها يدخل الأبلكيشن على طول.</p>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="nuOk">إضافة</button></div>`);
  const read = bindPermEditor();
  $("#nuOk").onclick = async () => {
    const name = $("#nuName").value.trim(), email = $("#nuEmail").value.trim().toLowerCase(), phone = $("#nuPhone").value.trim();
    if (!name || !email) { toast("اكتب الاسم والإيميل", true); return; }
    const r = read();
    if (r.role === "admin" && !confirm(`${name} هيبقى عنده صلاحيات كاملة زيك (كل البيانات والفلوس). متأكد؟`)) return;
    const btn = $("#nuOk"); btn.disabled = true; btn.textContent = "جاري الإضافة...";
    // نعمل الحساب من نسخة تانية من Firebase عشان المدير مايخرجش
    const tmp = initializeApp(firebaseConfig, "add-" + Date.now());
    try {
      const tAuth = getAuth(tmp);
      const pass = crypto.getRandomValues(new Uint32Array(4)).join("-") + "Aa!";
      const cred = await createUserWithEmailAndPassword(tAuth, email, pass);
      await setDoc(doc(db, "users", cred.user.uid), { name, email, phone, ...r, active: true, createdAt: serverTimestamp() });
      await signOut(tAuth);
      await sendPasswordResetEmail(auth, email);
      closeModal(); toast(`اتضاف ${name} ✓ واتبعتله إيميل الباسورد`);
    } catch (e) { console.error(e); toast(errMsg(e), true); btn.disabled = false; btn.textContent = "إضافة"; }
    finally { deleteApp(tmp).catch(() => {}); }
  };
}

function moveModal(fromId) {
  const from = S.users.find((u) => u.id === fromId);
  const targets = S.users.filter((u) => u.active && u.id !== fromId);
  const list = S.visits.filter((x) => x.salesId === fromId);
  openModal(`<h3>نقل عملاء ${esc(from.name)}</h3>
    <p class="muted">هيتنقل <b>${list.length}</b> عميل بكل بياناتهم ومتابعاتهم. وكل زيارة هتفضل محسوبة في التقارير لـ ${esc(from.name)} لأنه هو اللي جابها.</p>
    <div class="field"><label>انقلهم لـ</label><select class="input" id="mvTo">${targets.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join("")}</select></div>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="mvOk" ${targets.length ? "" : "disabled"}>نقل</button></div>`);
  $("#mvOk").onclick = async () => {
    const to = S.users.find((u) => u.id === $("#mvTo").value); if (!to) return;
    const btn = $("#mvOk"); btn.disabled = true; btn.textContent = "جاري النقل...";
    try {
      for (let i = 0; i < list.length; i += 400) {
        const batch = writeBatch(db);
        list.slice(i, i + 400).forEach((x) => batch.update(doc(db, "visits", x.id), {
          salesId: to.id, salesName: to.name, leaderId: to.leaderId || "", transferredFrom: fromId, transferredFromName: from.name, transferredAt: today(),
          originalSalesId: x.originalSalesId || fromId, originalSalesName: x.originalSalesName || from.name,
        }));
        await batch.commit();
      }
      closeModal(); toast(`اتنقل ${list.length} عميل لـ ${to.name} ✓`);
    } catch (e) { toast(errMsg(e), true); btn.disabled = false; btn.textContent = "نقل"; }
  };
}

// ============================ الإعدادات ============================
function pageSettings(v) {
  if (!isAdmin()) { location.hash = "#home"; return; }
  const st = settings();
  const lines = (a) => esc((a || []).join("\n"));
  v.innerHTML = `
    <div class="page-title"><h2>الإعدادات</h2><button class="btn sm ghost" onclick="history.back()">رجوع</button></div>
    <div class="card"><h3>رسايل العملاء الجاهزة</h3>
      <p class="muted small" style="margin-top:0">استخدم {العميل} و {المشروع} و {السيلز} و {المنطقة} والأبلكيشن هيحط مكانهم البيانات لوحده.</p>
      <div class="field"><label>للي نزلوا زيارة</label><textarea class="input" id="tV" rows="5">${esc(st.templates.visited)}</textarea></div>
      <div class="field"><label>للي حجزوا</label><textarea class="input" id="tB" rows="5">${esc(st.templates.booked)}</textarea></div>
      <div class="field"><label>للي تعاقدوا</label><textarea class="input" id="tC" rows="5">${esc(st.templates.contracted)}</textarea></div>
      <div class="field"><label>نفكّر السيلز يتواصل مع العميل كل كام يوم؟</label><input class="input" id="rD" type="number" min="1" value="${esc(st.remindDays)}"></div>
    </div>
    <div class="card"><h3>القوائم</h3><p class="muted small" style="margin-top:0">كل اسم في سطر لوحده.</p>
      <div class="grid2">
        <div class="field"><label>المشاريع</label><textarea class="input" id="lP" rows="6">${lines(st.projects)}</textarea></div>
        <div class="field"><label>المناطق</label><textarea class="input" id="lA" rows="6">${lines(st.areas)}</textarea></div>
      </div>
      <div class="field"><label>مصادر العملاء</label><textarea class="input" id="lS" rows="5">${lines(st.sources)}</textarea></div>
      <div class="field"><label>أسباب عدم الحجز</label><textarea class="input" id="lL" rows="6">${lines(st.lossReasons)}</textarea></div>
    </div>
    <div class="card"><h3>العمولة (في الألف ‰ من قيمة الوحدة)</h3>
      <p class="muted small" style="margin-top:0">عميل الشركة: أول بيعة في الشهر بالنسبة الأساسية، وكل بيعة بعدها من نفس النوع بتزيد بالقيمة اللي تحددها، لحد الحد الأقصى. والعميل الشخصي نسبته ثابتة. وتقدر تغيّر نسبة أي بيعة بإيدك من صفحتها.</p>
      <div class="table-wrap"><table class="t settings-t">
        <thead><tr><th></th><th>أول بيعة ‰</th><th>الزيادة كل بيعة ‰</th><th>الحد الأقصى ‰</th><th>عميل شخصي ‰</th></tr></thead>
        <tbody>
          <tr><td>سكني</td><td>${numIn("cRB", st.commission.resBase)}</td><td>${numIn("cRS", st.commission.resStep)}</td><td>${numIn("cRM", st.commission.resMax)}</td><td>${numIn("cPR", st.commission.personalRes)}</td></tr>
          <tr><td>تجاري</td><td>${numIn("cCB", st.commission.comBase)}</td><td>${numIn("cCS", st.commission.comStep)}</td><td>${numIn("cCM", st.commission.comMax)}</td><td>${numIn("cPC", st.commission.personalCom)}</td></tr>
        </tbody></table></div>
    </div>
    <div class="card"><h3>الـ KPI والحضور</h3>
      <p class="muted small" style="margin-top:0"><b>الوزن:</b> أهمية البند في التقييم (المجموع 100). <b>البونص:</b> مبلغ بياخده السيلز لو حقق النسبة اللي جنبه أو أكتر، ولو سيبته 0 يبقى البند للتقييم بس. البنود الأساسية تارجتها بيتحدد لكل سيلز من «الفريق»، والبنود الإضافية انت بتقيّم فيها كل سيلز من 100 من صفحة KPI.</p>
      <div class="table-wrap"><table class="t settings-t kpi-t">
        <thead><tr><th>البند</th><th>الوزن</th><th>بونص (ج.م)</th><th>لو حقق %</th><th></th></tr></thead>
        <tbody>${KPI_DEFS.map((k) => `<tr><td>${k.label}</td><td>${numIn("kw_" + k.key, st.kpiWeights[k.key], "1")}</td><td>${numIn("kb_" + k.key, st.kpiBonus[k.key]?.amount || 0, "50")}</td><td>${numIn("kt_" + k.key, st.kpiBonus[k.key]?.threshold || 100, "5")}</td><td></td></tr>`).join("")}</tbody>
        <tbody id="custRows"></tbody>
      </table></div>
      <button type="button" class="btn sm ghost" id="addCust" style="margin-top:10px">${ICON.plus}إضافة بند جديد</button>
      <p class="small" id="wSum" style="margin:10px 0 6px"></p>
      <div class="sub-box" style="margin-top:8px"><b>🎁 بونص على التقييم الكلي:</b>
        <div class="row" style="margin-top:8px">لو التقييم ${numIn("sbT", st.kpiScoreBonus.threshold, "1")} من 100 أو أكتر ياخد ${numIn("sbA", st.kpiScoreBonus.amount, "50")} ج.م</div></div>
      <div class="grid2">
        <div class="field"><label>ميعاد بداية الشغل (تقرير الصبح بعده = تأخير)</label><input class="input ltr" id="wStart" type="time" value="${esc(st.workStart)}"></div>
        <div class="field"><label>أيام الإجازة الأسبوعية</label><div class="chips" id="wkChips">${["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"].map((d, i) => `<button type="button" class="chip ${st.weekend.includes(i) ? "on" : ""}" data-wd="${i}">${d}</button>`).join("")}</div></div>
      </div>
    </div>
    <button class="btn gold block" id="sSave" style="padding:15px">حفظ الإعدادات</button>`;
  const arr = (id) => $(id).value.split("\n").map((x) => x.trim()).filter(Boolean);
  const n = (id) => Math.max(0, +$(id).value || 0);
  const wk = new Set(st.weekend);
  v.querySelectorAll("[data-wd]").forEach((b) => b.onclick = () => { const d = +b.dataset.wd; wk.has(d) ? wk.delete(d) : wk.add(d); b.classList.toggle("on", wk.has(d)); });
  let cust = st.kpiCustom.map((c) => ({ ...c }));
  const readCust = () => { cust = cust.map((c) => ({ id: c.id, label: $(`#cl_${c.id}`)?.value.trim() ?? c.label, weight: n(`#cw_${c.id}`), amount: n(`#cb_${c.id}`), threshold: n(`#ct_${c.id}`) || 100 })); };
  const drawCust = () => {
    $("#custRows").innerHTML = cust.map((c) => `<tr class="cust"><td><input class="input" id="cl_${c.id}" value="${esc(c.label)}" placeholder="اسم البند"></td><td>${numIn("cw_" + c.id, c.weight, "1")}</td><td>${numIn("cb_" + c.id, c.amount, "50")}</td><td>${numIn("ct_" + c.id, c.threshold || 100, "5")}</td><td><button type="button" class="icon-x" data-delc="${c.id}">✕</button></td></tr>`).join("");
    $("#custRows").querySelectorAll("[data-delc]").forEach((b) => b.onclick = () => { readCust(); cust = cust.filter((c) => c.id !== b.dataset.delc); drawCust(); sumW(); });
    $("#custRows").querySelectorAll("input").forEach((i) => i.addEventListener("input", sumW));
  };
  const sumW = () => { const t = KPI_DEFS.reduce((a, k) => a + n("#kw_" + k.key), 0) + cust.reduce((a, c) => a + ($(`#cw_${c.id}`) ? n(`#cw_${c.id}`) : +c.weight || 0), 0); $("#wSum").innerHTML = `مجموع الأوزان: <b style="color:${t === 100 ? "var(--green)" : "var(--red)"}">${t}</b> من 100${t === 100 ? " ✓" : " (الأحسن يبقى 100)"}`; };
  $("#addCust").onclick = () => { readCust(); cust.push({ id: "c" + Date.now().toString(36), label: "", weight: 0, amount: 0, threshold: 100 }); drawCust(); sumW(); $("#custRows tr:last-child input").focus(); };
  drawCust();
  KPI_DEFS.forEach((k) => $("#kw_" + k.key).addEventListener("input", sumW)); sumW();
  $("#sSave").onclick = async () => {
    try {
      await setDoc(doc(db, "settings", "main"), {
        templates: { visited: $("#tV").value, booked: $("#tB").value, contracted: $("#tC").value },
        remindDays: Math.max(1, +$("#rD").value || 30),
        projects: arr("#lP"), areas: arr("#lA"), sources: arr("#lS"), lossReasons: arr("#lL"),
        commission: { resBase: n("#cRB"), resStep: n("#cRS"), resMax: n("#cRM"), personalRes: n("#cPR"), comBase: n("#cCB"), comStep: n("#cCS"), comMax: n("#cCM"), personalCom: n("#cPC") },
        kpiWeights: Object.fromEntries(KPI_DEFS.map((k) => [k.key, n("#kw_" + k.key)])),
        kpiBonus: Object.fromEntries(KPI_DEFS.map((k) => [k.key, { amount: n("#kb_" + k.key), threshold: n("#kt_" + k.key) || 100 }])),
        kpiCustom: (readCust(), cust.filter((c) => c.label)),
        kpiScoreBonus: { threshold: n("#sbT") || 85, amount: n("#sbA") },
        workStart: $("#wStart").value || "10:00", weekend: [...wk],
        updatedAt: serverTimestamp(),
      }, { merge: true });
      toast("اتحفظت الإعدادات ✓");
    } catch (e) { toast(errMsg(e), true); }
  };
}

// ============================ أدوات إضافية ============================
const numIn = (id, val, step = "0.5") => `<input class="input ltr num-in" id="${id}" type="number" min="0" step="${step}" inputmode="decimal" value="${esc(val ?? 0)}">`;
const tsDate = (t) => (t?.toDate ? t.toDate() : t ? new Date(t) : null);
const localDay = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const hhmm = (d) => (d ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "");
const fmtTime = (d) => { if (!d) return ""; let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, "0"); const ap = h < 12 ? "ص" : "م"; h = h % 12 || 12; return `${h}:${m} ${ap}`; };
const dailyOf = (uid, date) => S.daily.find((r) => r.salesId === uid && r.date === date);

// أيام الشغل في الشهر (لحد النهارده)
function workingDays(month) {
  const st = settings(); const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate(); const out = [];
  for (let d = 1; d <= last; d++) {
    const ds = `${month}-${String(d).padStart(2, "0")}`;
    if (ds > today()) break;
    if (!st.weekend.includes(new Date(y, m - 1, d).getDay())) out.push(ds);
  }
  return out;
}

// ============================ KPI ============================
const KPI_DEFS = [
  { key: "visits", label: "الزيارات", target: "targetVisits", unit: "" },
  { key: "contracts", label: "التعاقدات", target: "targetContracts", unit: "" },
  { key: "sales", label: "قيمة المبيعات", target: "targetSales", unit: "money" },
  { key: "calls", label: "المكالمات", target: "targetCalls", unit: "" },
  { key: "newNumbers", label: "أرقام جديدة", target: "targetNewNumbers", unit: "" },
  { key: "scheduled", label: "زيارات اتحددت", target: "targetScheduled", unit: "" },
  { key: "commitment", label: "الالتزام بالتقارير وتخليص الخطة", fixed: true, unit: "%" },
  { key: "attendance", label: "الحضور في الميعاد", fixed: true, unit: "%" },
];
function kpiFor(u, month) {
  const st = settings();
  const ps = periodStats(S.visits, month, (x) => (x.originalSalesId || x.salesId) === u.id);
  const days = workingDays(month);
  const reps = S.daily.filter((r) => r.salesId === u.id && r.date.startsWith(month));
  const sum = (f) => reps.reduce((a, r) => a + (+r.evening?.[f] || 0), 0);
  const full = reps.filter((r) => r.morning && r.evening);
  const onTime = reps.filter((r) => { const t = tsDate(r.morning?.at); return t && localDay(t) === r.date && hhmm(t) <= st.workStart; }).length;
  // نسبة اللي خلّصه من خطة الصبح (متابعات + متأخر + زيارات)
  const planned = full.reduce((a, r) => a + (+r.morning.followups || 0) + (+r.morning.overdue || 0) + (+r.morning.visits || 0), 0);
  const doneAll = full.reduce((a, r) => a + Math.min(+r.evening.followupsDone || 0, +r.morning.followups || 0) + Math.min(+r.evening.overdueDone || 0, +r.morning.overdue || 0) + Math.min(+r.evening.visitsDone || 0, +r.morning.visits || 0), 0);
  const repPct = days.length ? (full.length / days.length) * 100 : 0;
  const clrPct = planned ? (doneAll / planned) * 100 : full.length ? 100 : 0;
  const got = {
    visits: ps.visits, contracts: ps.contracted, sales: ps.sales,
    calls: sum("calls"), newNumbers: sum("newNumbers"), scheduled: sum("scheduled"),
    commitment: Math.round((repPct + clrPct) / 2), attendance: days.length ? Math.round((onTime / days.length) * 100) : 0,
  };
  let wSum = 0, score = 0;
  const bonusOf = (key, p, active, cfg) => { const b = cfg || st.kpiBonus[key] || {}; const amt = +b.amount || 0, th = +b.threshold || 100; return { bonus: amt, th, earned: active && amt > 0 && p >= th ? amt : 0 }; };
  const items = KPI_DEFS.map((k) => {
    const w = +st.kpiWeights[k.key] || 0;
    const tgt = k.fixed ? 100 : +u[k.target] || 0;
    const active = w > 0 && tgt > 0;
    const p = active ? Math.min(100, (got[k.key] / tgt) * 100) : 0;
    if (active) { wSum += w; score += w * p; }
    return { ...k, w, tgt, got: got[k.key], p: Math.round(p), active, ...bonusOf(k.key, Math.round(p), active) };
  });
  // البنود الإضافية (تقييم المدير من 100)
  const rt = S.ratings.find((r) => r.id === `${u.id}_${month}`)?.values || {};
  st.kpiCustom.forEach((c) => {
    const w = +c.weight || 0; const val = rt[c.id];
    const rated = val !== undefined && val !== null && val !== "";
    const active = w > 0 && rated;
    const p = active ? Math.min(100, +val) : 0;
    if (active) { wSum += w; score += w * p; }
    items.push({ key: c.id, label: c.label, custom: true, w, tgt: 100, got: rated ? +val : null, p: Math.round(p), active, rated, unit: "rate", ...bonusOf(c.id, Math.round(p), active, c) });
  });
  const total = wSum ? Math.round(score / wSum) : 0;
  const sb = st.kpiScoreBonus; const scoreBonus = +sb.amount && total >= +sb.threshold ? +sb.amount : 0;
  const bonusLines = items.filter((i) => i.earned).map((i) => ({ label: `بونص KPI: ${i.label} (حقق ${i.p}%)`, amount: i.earned }));
  if (scoreBonus) bonusLines.push({ label: `بونص التقييم الكلي (${total} من 100)`, amount: scoreBonus });
  return { items, score: total, ads: sum("ads"), days: days.length, reports: full.length, onTime, ps, bonusLines, kpiBonus: bonusLines.reduce((a, b) => a + b.amount, 0) };
}
const scoreClass = (s) => (s >= 85 ? "green" : s >= 60 ? "amber" : "red");
const scoreLabel = (s) => (s >= 85 ? "ممتاز" : s >= 70 ? "كويس" : s >= 50 ? "محتاج يتحسن" : "ضعيف");
function kpiBlock(k, own = false) {
  const showMoney = own || seesMoney();
  return `<div class="score-head"><div class="score ${scoreClass(k.score)}">${k.score}<small>/100</small></div><div><b>${scoreLabel(k.score)}</b><div class="muted small">تقارير كاملة ${k.reports} من ${k.days} يوم شغل • حضور في الميعاد ${k.onTime} يوم • إعلانات ${k.ads}</div></div></div>
    ${k.items.map((i) => `<div class="tbar ${i.active ? "" : "off"}"><div class="tbar-top"><b>${i.label} <span class="muted small">(وزن ${i.w})</span>${i.bonus && showMoney ? ` <span class="badge ${i.earned ? "green" : ""}">${i.earned ? "✓ " : ""}بونص ${money(i.bonus)} عند ${i.th}%</span>` : ""}</b>
      <span>${i.active ? (i.unit === "rate" ? `تقييم المدير <b class="${i.p >= 100 ? "ok" : ""}">${i.p}%</b>` : `${i.unit === "money" ? (showMoney ? money(i.got) : "—") : i.got}${i.unit === "%" ? "%" : ""} من ${i.unit === "money" ? (showMoney ? money(i.tgt) : "—") : i.tgt}${i.unit === "%" ? "%" : ""} <b class="${i.p >= 100 ? "ok" : ""}">${i.p}%</b>`) : i.custom && i.w ? "لسه ماتقيّمش" : "مش داخل في الحساب"}</span></div>
      <div class="tbar-track"><div class="tbar-fill ${i.p >= 100 ? "done" : i.p >= 60 ? "mid" : ""}" style="width:${i.p}%"></div></div></div>`).join("")}
    ${k.kpiBonus && showMoney ? `<div class="kpi-bonus">🎁 بونص الـ KPI المستحق: <b>${money(k.kpiBonus)}</b></div>` : ""}`;
}

function pageKpi(v) {
  const F = S.filters; if (!F.month || F.month === "all") F.month = thisMonth();
  const list = S.users.filter((u) => u.role !== "admin" && u.id !== S.user.uid).map((u) => ({ u, k: kpiFor(u, F.month) })).sort((a, b) => b.k.score - a.k.score);
  const custom = settings().kpiCustom;
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">تقييم الـ KPI — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>تقييم الـ KPI</h2>${canPrint() ? `<button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div>
    <div class="toolbar no-print">${monthSelect("kMonth", F.month)}</div>
    <div class="card"><h3>الترتيب</h3><div class="table-wrap"><table class="t">
      <thead><tr><th>السيلز</th><th>التقييم</th>${seesMoney() ? "<th>بونص KPI</th>" : ""}${(list[0]?.k.items || KPI_DEFS).map((k) => `<th>${esc(k.label)}</th>`).join("")}</tr></thead>
      <tbody>${list.map(({ u, k }, i) => `<tr><td>${i === 0 && k.score ? "🥇 " : ""}${esc(u.name)}${u.active ? "" : ' <span class="badge red">متوقف</span>'}</td>
        <td><span class="badge ${scoreClass(k.score)}">${k.score}</span></td>${seesMoney() ? `<td>${k.kpiBonus ? money(k.kpiBonus) : "—"}</td>` : ""}${k.items.map((x) => `<td>${x.active ? x.p + "%" : '<span class="muted">—</span>'}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="10" class="muted">لسه مفيش سيلز</td></tr>`}</tbody>
    </table></div><p class="muted small" style="margin:8px 2px 0">دوس على اسم أي سيلز تحت عشان تشوف تفاصيله.</p></div>
    ${list.map(({ u, k }) => `<div class="card"><h3>${esc(u.name)} ${can("money") ? `<button class="btn sm ghost no-print" style="margin-inline-start:auto" onclick="location.hash='#statement/${u.id}'">كشف الحساب</button>` : ""}</h3>
      ${custom.length && can("rateKpi") ? `<div class="rate-box no-print"><b>قيّم ${esc(u.name)} في البنود الإضافية (من 100)</b>
        <div class="rate-grid">${custom.map((c) => { const it = k.items.find((x) => x.key === c.id); return `<label>${esc(c.label)}<input class="input ltr num-in" type="number" min="0" max="100" data-rate="${u.id}|${c.id}" value="${it?.rated ? it.got : ""}" placeholder="—"></label>`; }).join("")}</div>
        <button class="btn sm gold" data-saverate="${u.id}">حفظ التقييم</button></div>` : ""}
      ${kpiBlock(k)}</div>`).join("")}
    ${custom.length || !isAdmin() ? "" : `<p class="muted small no-print">عايز تضيف بند تقيّمه بنفسك (زي التعامل مع العملاء أو الالتزام بالزي)؟ ضيفه من <a href="#settings">الإعدادات</a>.</p>`}`;
  $("#kMonth").onchange = (e) => { F.month = e.target.value; render(); };
  v.querySelectorAll("[data-saverate]").forEach((b) => b.onclick = async () => {
    const uid = b.dataset.saverate; const values = {};
    v.querySelectorAll(`[data-rate^="${uid}|"]`).forEach((i) => { const key = i.dataset.rate.split("|")[1]; if (i.value !== "") values[key] = Math.max(0, Math.min(100, +i.value)); });
    try { await setDoc(doc(db, "kpiRatings", `${uid}_${F.month}`), { salesId: uid, leaderId: S.users.find((x) => x.id === uid)?.leaderId || "", month: F.month, values, updatedAt: serverTimestamp() }); toast("اتحفظ التقييم ✓"); render(); }
    catch (e) { toast(errMsg(e), true); }
  });
}

// ============================ التقرير اليومي ============================
// كله يدوي: الصبح (متابعات النهارده، المتأخر، الزيارات) وآخر اليوم (خلّص كام من كل واحد + النشاط)
const registeredVisits = (uid, date) => S.visits.filter((v) => (v.originalSalesId || v.salesId) === uid && v.date === date).length;
const pctTxt = (a, b) => (b ? `${pct(a, b)}%` : "—");
function pageDaily(v) {
  if (seesTeam() && can("daily")) return pageDailyAdmin(v);
  return pageMyDaily(v);
}
function pageMyDaily(v) {
  const d = today();
  const r = dailyOf(S.user.uid, d) || {};
  const mor = r.morning, eve = r.evening;
  const reg = registeredVisits(S.user.uid, d);
  const monthNew = S.daily.filter((x) => x.salesId === S.user.uid && x.date.startsWith(thisMonth()) && x.date !== d).reduce((a, x) => a + (+x.evening?.newNumbers || 0), 0) + (+eve?.newNumbers || 0);
  const numF = (id, label, val, hint = "") => `<div class="field"><label>${label}</label><input class="input ltr big-num" id="${id}" type="number" min="0" inputmode="numeric" value="${esc(val ?? "")}" placeholder="0">${hint}</div>`;
  v.innerHTML = `
    <div class="page-title"><h2>تقريري اليومي</h2>${isLeader() && can("daily") ? `<button class="btn sm ghost" onclick="location.hash='#daily'">تقارير الفريق</button>` : `<span class="muted">${fmtDate(d)}</span>`}</div>
    <div class="card ${mor ? "done-card" : ""}"><h3>☀️ تقرير الصبح ${mor ? `<span class="badge green">🔒 اتبعت ${fmtTime(tsDate(mor.at))}</span>` : ""}</h3>
      ${mor ? `<div class="auto-grid">
          <div><b>${mor.followups}</b><span>متابعات النهارده</span></div>
          <div><b class="${mor.overdue ? "red-t" : ""}">${mor.overdue}</b><span>متأخر</span></div>
          <div><b>${mor.visits}</b><span>زيارات جايالي</span></div></div>
        <p class="muted small" style="margin:0">تقرير الصبح اتقفل ومينفعش يتعدل.</p>`
      : `<p class="muted small" style="margin-top:0">اكتب الأرقام اللي عندك أول ما توصل. ⚠️ بعد ما تبعته مش هتقدر تعدّله.</p>
      <div class="grid3">
        ${numF("mFol", "عندك كام متابعة النهارده؟", "")}
        ${numF("mOver", "عندك كام متأخر؟", "")}
        ${numF("mVis", "كام زيارة جايالك؟", "")}
      </div>
      <button class="btn gold block" id="mSave">ابعت تقرير الصبح</button>`}
    </div>
    <div class="card ${eve ? "done-card" : ""}"><h3>🌙 تقرير آخر اليوم ${eve ? `<span class="badge green">اتبعت ${fmtTime(tsDate(eve.at))}</span>` : ""}</h3>
      ${!mor ? '<p class="badge red" style="display:block;margin-bottom:12px">ابعت تقرير الصبح الأول</p>' : ""}
      <p class="sub-title">عملت كام من الصبح؟</p>
      <div class="grid2">
        ${numF("eFol", `متابعات اتعملت${mor ? ` <span class="muted small">من ${mor.followups}</span>` : ""}`, eve?.followupsDone)}
        ${numF("eOver", `متأخرين اتعملوا${mor ? ` <span class="muted small">من ${mor.overdue}</span>` : ""}`, eve?.overdueDone)}
        ${numF("eOverNow", "المتأخر عندك كام دلوقتي؟", eve?.overdueNow)}
        ${numF("eVis", `زيارات تمت${mor ? ` <span class="muted small">من ${mor.visits}</span>` : ""}`, eve?.visitsDone, `<div class="muted small" style="margin-top:4px">متسجل في الزيارات النهارده: <b>${reg}</b></div>`)}
      </div>
      <p class="sub-title">الأرقام الجديدة والنشاط</p>
      <div class="grid2">
        ${numF("eNew", "كام رقم جديد نزلك النهارده وكلمته؟", eve?.newNumbers, `<div class="muted small" style="margin-top:4px">الشهر ده لحد دلوقتي: <b>${monthNew}</b> رقم</div>`)}
        ${numF("eCalls", "كام رقم كلمته (كله)؟", eve?.calls)}
        ${numF("eSched", "كام رقم حددت معاه زيارة؟", eve?.scheduled)}
        ${numF("eAds", "كام إعلان نزلته؟", eve?.ads)}
      </div>
      <div class="field"><label>ملاحظات (ليه في حاجة ماخلصتش؟)</label><textarea class="input" id="eNotes" rows="3">${esc(eve?.notes || "")}</textarea></div>
      <button class="btn gold block" id="eSave" ${mor ? "" : "disabled"}>${eve ? "تعديل تقرير آخر اليوم" : "ابعت تقرير آخر اليوم"}</button>
    </div>
    <div class="card"><h3>تقاريري اللي فاتت</h3>${dailyHistory(S.user.uid)}</div>`;
  const id = `${S.user.uid}_${d}`;
  const nv = (s) => Math.max(0, +$(s).value || 0);
  if ($("#mSave")) $("#mSave").onclick = async () => {
    if ($("#mFol").value === "" || $("#mOver").value === "" || $("#mVis").value === "") { toast("املى الـ 3 خانات (اكتب 0 لو مفيش)", true); return; }
    if (!confirm(`هتبعت: ${nv("#mFol")} متابعة، ${nv("#mOver")} متأخر، ${nv("#mVis")} زيارة.\nبعد ما تبعته مش هتقدر تعدّله. متأكد؟`)) return;
    const morning = { at: serverTimestamp(), followups: nv("#mFol"), overdue: nv("#mOver"), visits: nv("#mVis") };
    try { await setDoc(doc(db, "daily", id), { salesId: S.user.uid, salesName: S.me.name, leaderId: myLeaderId(), date: d, morning }, { merge: true }); toast("اتبعت تقرير الصبح ✓"); setTimeout(render, 600); }
    catch (e) { console.error(e); toast(errMsg(e), true); }
  };
  $("#eSave").onclick = async () => {
    const evening = { at: serverTimestamp(), followupsDone: nv("#eFol"), overdueDone: nv("#eOver"), overdueNow: nv("#eOverNow"), visitsDone: nv("#eVis"), visitsRegistered: registeredVisits(S.user.uid, d),
      newNumbers: nv("#eNew"), calls: nv("#eCalls"), scheduled: nv("#eSched"), ads: nv("#eAds"), notes: $("#eNotes").value.trim() };
    try { await setDoc(doc(db, "daily", id), { salesId: S.user.uid, salesName: S.me.name, leaderId: myLeaderId(), date: d, evening }, { merge: true }); toast("اتبعت تقرير آخر اليوم ✓"); setTimeout(render, 600); }
    catch (e) { console.error(e); toast(errMsg(e), true); }
  };
}
function dailyHistory(uid) {
  const list = S.daily.filter((r) => r.salesId === uid && r.date !== today()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  if (!list.length) return '<p class="muted" style="margin:0">لسه مفيش تقارير.</p>';
  const cell = (done, of) => (of === undefined ? "—" : `${done ?? "—"} / ${of}`);
  return `<div class="table-wrap"><table class="t"><thead><tr><th>اليوم</th><th>الصبح</th><th>المتابعات</th><th>المتأخر</th><th>متأخر باقي</th><th>الزيارات</th><th>مكالمات</th><th>أرقام جديدة</th><th>زيارات اتحددت</th><th>إعلانات</th></tr></thead>
    <tbody>${list.map((r) => { const m = r.morning, e = r.evening; return `<tr><td>${fmtDate(r.date)}</td><td>${m ? fmtTime(tsDate(m.at)) : '<span class="badge red">مابعتش</span>'}</td>
      <td>${cell(e?.followupsDone, m?.followups)}</td><td>${cell(e?.overdueDone, m?.overdue)}</td><td>${e?.overdueNow ?? "—"}</td><td>${cell(e?.visitsDone, m?.visits)}</td>
      <td>${e?.calls ?? "—"}</td><td>${e?.newNumbers ?? "—"}</td><td>${e?.scheduled ?? "—"}</td><td>${e?.ads ?? "—"}</td></tr>`; }).join("")}</tbody></table></div>`;
}

// ملخص الشهر من التقارير اليومية لكل سيلز
function monthDailySummary(people, month) {
  const days = workingDays(month).length;
  const rows = people.map((u) => {
    const reps = S.daily.filter((r) => r.salesId === u.id && r.date.startsWith(month));
    const s = (part, f) => reps.reduce((a, r) => a + (+r[part]?.[f] || 0), 0);
    return { u, sent: reps.filter((r) => r.morning && r.evening).length, fol: s("morning", "followups"), folD: s("evening", "followupsDone"),
      ov: s("morning", "overdue"), ovD: s("evening", "overdueDone"), vis: s("morning", "visits"), visD: s("evening", "visitsDone"),
      nw: s("evening", "newNumbers"), calls: s("evening", "calls"), sch: s("evening", "scheduled"), ads: s("evening", "ads") };
  });
  return `<div class="card"><h3>📅 ملخص ${monthLabel(month)} من التقارير اليومية</h3><div class="table-wrap"><table class="t">
    <thead><tr><th>السيلز</th><th>أيام بعت فيها</th><th>المتابعات</th><th>المتأخر</th><th>الزيارات</th><th>أرقام جديدة</th><th>مكالمات</th><th>زيارات اتحددت</th><th>إعلانات</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${esc(r.u.name)}</td><td>${r.sent} / ${days}</td><td>${r.folD} / ${r.fol} <span class="muted small">${pctTxt(r.folD, r.fol)}</span></td>
      <td>${r.ovD} / ${r.ov} <span class="muted small">${pctTxt(r.ovD, r.ov)}</span></td><td>${r.visD} / ${r.vis}</td><td><b>${r.nw}</b></td><td>${r.calls}</td><td>${r.sch}</td><td>${r.ads}</td></tr>`).join("")}</tbody>
  </table></div></div>`;
}

function dailyFlags(r) {
  const st = settings(); const f = [];
  const m = r?.morning, e = r?.evening;
  if (!m) f.push("مابعتش تقرير الصبح");
  else { const t = tsDate(m.at); if (t && (localDay(t) !== r.date || hhmm(t) > st.workStart)) f.push(`الصبح متأخر (${fmtTime(t)})`); }
  if (!e) f.push("مابعتش تقرير آخر اليوم");
  if (m && e) {
    if ((+e.followupsDone || 0) < (+m.followups || 0)) f.push(`متابعات ${e.followupsDone || 0} من ${m.followups}`);
    if ((+e.overdueDone || 0) < (+m.overdue || 0)) f.push(`متأخر ${e.overdueDone || 0} من ${m.overdue}`);
    if ((+e.visitsDone || 0) < (+m.visits || 0)) f.push(`زيارات ${e.visitsDone || 0} من ${m.visits}`);
    if (e.overdueNow !== undefined && (+e.overdueNow || 0) > 0 && (+e.overdueNow || 0) >= (+m.overdue || 0)) f.push(`المتأخر ماقلش (${m.overdue} ← ${e.overdueNow})`);
    if ((+e.visitsDone || 0) > (+e.visitsRegistered || 0)) f.push(`قال ${e.visitsDone} زيارة والمتسجل ${e.visitsRegistered || 0}`);
  }
  return f;
}

function pageDailyAdmin(v) {
  const F = S.filters; if (!F.day) F.day = today();
  const people = S.users.filter((u) => u.role !== "admin" && u.active && u.id !== S.user.uid);
  const rows = people.map((u) => ({ u, r: dailyOf(u.id, F.day), reg: registeredVisits(u.id, F.day) }));
  const tot = rows.reduce((a, { r }) => { const m = r?.morning || {}, e = r?.evening || {};
    a.fol += +m.followups || 0; a.folD += +e.followupsDone || 0; a.ov += +m.overdue || 0; a.ovD += +e.overdueDone || 0; a.vis += +m.visits || 0; a.visD += +e.visitsDone || 0;
    a.calls += +e.calls || 0; a.ovNow += +e.overdueNow || 0; a.nw += +e.newNumbers || 0; a.sch += +e.scheduled || 0; a.ads += +e.ads || 0; return a; },
    { fol: 0, folD: 0, ov: 0, ovD: 0, ovNow: 0, vis: 0, visD: 0, calls: 0, nw: 0, sch: 0, ads: 0 });
  const prog = (done, of) => `<div class="mini"><b>${done ?? "—"}</b> / ${of ?? "—"}${of ? ` <span class="${(done || 0) >= of ? "ok-t" : "red-t"}">${pct(done || 0, of)}%</span>` : ""}</div>`;
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">التقارير اليومية — ${fmtDate(F.day)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>التقارير اليومية</h2><div class="row">${isLeader() ? `<button class="btn sm gold" onclick="location.hash='#mydaily'">تقريري أنا</button>` : ""}${canPrint() ? `<button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div></div>
    <div class="toolbar no-print"><input type="date" class="input" id="dDay" value="${F.day}" max="${today()}" style="flex:0 1 200px"></div>
    <div class="card"><h3>إجمالي الفريق — ${fmtDate(F.day)}</h3><div class="table-wrap"><table class="t">
      <thead><tr><th>السيلز</th><th>الصبح</th><th>المتابعات</th><th>المتأخر</th><th>متأخر باقي</th><th>الزيارات</th><th>متسجل فعلاً</th><th>مكالمات</th><th>أرقام جديدة</th><th>زيارات اتحددت</th><th>إعلانات</th><th>آخر اليوم</th></tr></thead>
      <tbody>${rows.map(({ u, r, reg }) => { const m = r?.morning, e = r?.evening; return `<tr>
        <td>${esc(u.name)}</td><td>${m ? fmtTime(tsDate(m.at)) : '<span class="badge red">مابعتش</span>'}</td>
        <td>${prog(e?.followupsDone, m?.followups)}</td><td>${prog(e?.overdueDone, m?.overdue)}</td><td>${e?.overdueNow ?? "—"}</td><td>${prog(e?.visitsDone, m?.visits)}</td>
        <td>${reg}</td><td>${e?.calls ?? "—"}</td><td>${e?.newNumbers ?? "—"}</td><td>${e?.scheduled ?? "—"}</td><td>${e?.ads ?? "—"}</td>
        <td>${e ? fmtTime(tsDate(e.at)) : '<span class="badge red">مابعتش</span>'}</td></tr>`; }).join("") || `<tr><td colspan="12" class="muted">مفيش سيلز شغالين</td></tr>`}
        <tr class="total"><td>الإجمالي</td><td></td><td>${tot.folD} / ${tot.fol}</td><td>${tot.ovD} / ${tot.ov}</td><td>${tot.ovNow}</td><td>${tot.visD} / ${tot.vis}</td><td>${rows.reduce((a, x) => a + x.reg, 0)}</td><td>${tot.calls}</td><td>${tot.nw}</td><td>${tot.sch}</td><td>${tot.ads}</td><td></td></tr>
      </tbody></table></div><p class="muted small" style="margin:8px 2px 0">الرقم الأول اللي اتعمل، والتاني اللي كان مكتوب في تقرير الصبح.</p></div>
    <div class="list">${rows.map(({ u, r }) => { const f = dailyFlags(r); return `<div class="card daily-card ${f.length ? "warn" : "ok"}">
      <h3>${esc(u.name)} ${f.length ? "" : '<span class="badge green">خلّص كل حاجة ✓</span>'}${can("fixReports") ? `<button class="btn sm ghost no-print" style="margin-inline-start:auto" data-fixd="${u.id}">✏️ تصحيح التقرير</button>` : ""}</h3>
      ${f.length ? `<div class="badges">${f.map((x) => `<span class="badge red">${x}</span>`).join("")}</div>` : ""}
      ${r?.evening?.notes ? `<p class="small note">📝 ${esc(r.evening.notes)}</p>` : ""}</div>`; }).join("")}</div>
    ${monthDailySummary(people, F.day.slice(0, 7))}`;
  $("#dDay").onchange = (e) => { F.day = e.target.value || today(); render(); };
  v.querySelectorAll("[data-fixd]").forEach((b) => b.onclick = () => fixDailyModal(people.find((u) => u.id === b.dataset.fixd), F.day));
}

// المدير يصحّح تقرير سيلز (حتى تقرير الصبح المقفول)
function fixDailyModal(u, day) {
  const r = dailyOf(u.id, day) || {}; const m = r.morning || {}, e = r.evening || {};
  const f = (id, label, val) => `<label>${label}<input class="input ltr num-in" id="${id}" type="number" min="0" value="${esc(val ?? "")}" placeholder="—"></label>`;
  openModal(`<h3>✏️ تصحيح تقرير ${esc(u.name)} — ${fmtDate(day)}</h3>
    <p class="muted small" style="margin-top:0">التعديل هيتسجل باسمك. سيب الخانة فاضية لو مفيش رقم.</p>
    <p class="sub-title">☀️ الصبح ${m.at ? `<span class="muted small">(اتبعت ${fmtTime(tsDate(m.at))})</span>` : ""}</p>
    <div class="rate-grid">${f("xF", "متابعات", m.followups)}${f("xO", "متأخر", m.overdue)}${f("xV", "زيارات", m.visits)}</div>
    <p class="sub-title">🌙 آخر اليوم ${e.at ? `<span class="muted small">(اتبعت ${fmtTime(tsDate(e.at))})</span>` : ""}</p>
    <div class="rate-grid">${f("yF", "متابعات اتعملت", e.followupsDone)}${f("yO", "متأخرين اتعملوا", e.overdueDone)}${f("yN", "متأخر باقي", e.overdueNow)}${f("yV", "زيارات تمت", e.visitsDone)}
      ${f("yW", "أرقام جديدة", e.newNumbers)}${f("yC", "مكالمات", e.calls)}${f("yS", "زيارات اتحددت", e.scheduled)}${f("yA", "إعلانات", e.ads)}</div>
    <label class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0 12px"><input type="checkbox" id="xReopen"> امسح تقرير الصبح خالص عشان السيلز يبعته من الأول</label>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="xOk">حفظ</button></div>`);
  $("#xOk").onclick = async () => {
    const nv = (id) => ($(id).value === "" ? null : Math.max(0, +$(id).value));
    const data = { salesId: u.id, salesName: u.name, leaderId: u.leaderId || "", date: day, fixedBy: S.me.name, fixedAt: serverTimestamp() };
    const anyM = ["#xF", "#xO", "#xV"].some((i) => $(i).value !== "");
    if ($("#xReopen").checked) data.morning = deleteField();
    else if (anyM) data.morning = { at: m.at || serverTimestamp(), followups: nv("#xF") ?? 0, overdue: nv("#xO") ?? 0, visits: nv("#xV") ?? 0 };
    const anyE = ["#yF", "#yO", "#yN", "#yV", "#yW", "#yC", "#yS", "#yA"].some((i) => $(i).value !== "");
    if (anyE) data.evening = { ...e, at: e.at || serverTimestamp(), followupsDone: nv("#yF") ?? 0, overdueDone: nv("#yO") ?? 0, overdueNow: nv("#yN") ?? 0, visitsDone: nv("#yV") ?? 0,
      newNumbers: nv("#yW") ?? 0, calls: nv("#yC") ?? 0, scheduled: nv("#yS") ?? 0, ads: nv("#yA") ?? 0, visitsRegistered: registeredVisits(u.id, day) };
    try { await setDoc(doc(db, "daily", `${u.id}_${day}`), data, { merge: true }); closeModal(); toast("اتصحح التقرير ✓"); render(); }
    catch (err) { console.error(err); toast(errMsg(err), true); }
  };
}

// ============================ كشف الحساب ============================
function pageStatement(v, uidArg) {
  const admin = isAdmin();
  const other = !!uidArg && seesTeam() && can("money");
  const uid = other ? uidArg : S.user.uid;
  const u = other ? S.users.find((x) => x.id === uid) : S.me;
  if (!u) { v.innerHTML = emptyBox("السيلز ده مش موجود"); return; }
  const F = S.filters; if (!F.month || F.month === "all") F.month = thisMonth();
  const lines = commissionLines(uid, F.month);
  const comm = lines.reduce((a, l) => a + l.amount, 0);
  const adj = adjFor(uid, F.month);
  const bonus = adj.filter((a) => a.type === "bonus").reduce((s, a) => s + (+a.amount || 0), 0);
  const ded = adj.filter((a) => a.type === "deduction").reduce((s, a) => s + (+a.amount || 0), 0);
  const k = kpiFor({ ...u, id: uid }, F.month);
  const kb = k.kpiBonus;

  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">كشف حساب ${esc(u.name)} — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>${other ? "كشف حساب " + esc(u.name) : "حسابي"}</h2>
      <div class="row">${other ? `<button class="btn sm ghost" onclick="history.back()">رجوع</button>` : ""}<button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button></div></div>
    <div class="toolbar no-print">${monthSelect("stMonth", F.month)}</div>
    <div class="money-row">
      <div class="kpi money"><div class="l">العمولة</div><div class="n">${money(comm)}</div></div>
      <div class="kpi money" style="border-top-color:var(--green)"><div class="l">بونص (KPI + إضافي)</div><div class="n" style="color:var(--green)">+ ${money(bonus + kb)}</div></div>
      <div class="kpi money" style="border-top-color:var(--red)"><div class="l">خصومات</div><div class="n" style="color:var(--red)">− ${money(ded)}</div></div>
      <div class="kpi money net"><div class="l">الصافي المستحق</div><div class="n">${money(comm + bonus + kb - ded)}</div></div>
    </div>
    <div class="card"><h3>💰 العمولة على التعاقدات (${lines.length})</h3>
      ${lines.length ? `<div class="table-wrap"><table class="t">
        <thead><tr><th>العميل</th><th>تاريخ التعاقد</th><th>المشروع / الوحدة</th><th>النوع</th><th>العميل من</th><th>القيمة</th><th>النسبة</th><th>العمولة</th>${admin ? '<th class="no-print"></th>' : ""}</tr></thead>
        <tbody>${lines.map((l) => `<tr><td>${esc(l.v.clientName)}</td><td>${fmtDate(l.v.contractDate || l.v.date)}</td><td>${esc([l.v.project, l.v.unit].filter(Boolean).join(" • "))}</td>
          <td>${l.type}</td><td>${l.lead === "شخصي" ? '<span class="badge wine">شخصي</span>' : "الشركة"}</td><td>${money(l.v.price)}</td>
          <td><b>${l.rate}‰</b><div class="muted small">${l.how}</div></td><td><b>${money(l.amount)}</b></td>
          ${admin ? `<td class="no-print"><button class="btn sm ghost" data-ovr="${l.v.id}">تعديل النسبة</button></td>` : ""}</tr>`).join("")}
          <tr class="total"><td colspan="5">الإجمالي</td><td>${money(lines.reduce((a, l) => a + (+l.v.price || 0), 0))}</td><td></td><td>${money(comm)}</td>${admin ? '<td class="no-print"></td>' : ""}</tr></tbody></table></div>
        ${lines.some((l) => !+l.v.price) ? '<p class="badge red" style="display:block;margin-top:8px">فيه تعاقدات من غير قيمة الوحدة، فعمولتها هتطلع صفر. عدّل الزيارة واكتب القيمة.</p>' : ""}` : '<p class="muted" style="margin:0">مفيش تعاقدات في الشهر ده.</p>'}
    </div>
    <div class="card"><h3>➕➖ البونص والخصومات ${admin ? `<button class="btn sm gold no-print" id="addAdj" style="margin-inline-start:auto">${ICON.plus}إضافة</button>` : ""}</h3>
      ${k.bonusLines.length ? `<div class="list" style="margin-bottom:8px">${k.bonusLines.map((b) => `<div class="adj bonus"><div><b>${esc(b.label)}</b><div class="muted small">بيتحسب لوحده من الـ KPI</div></div><div class="adj-amt">+ ${money(b.amount)}</div></div>`).join("")}</div>` : ""}
      ${adj.length ? `<div class="list">${adj.sort((a, b) => (a.date || "").localeCompare(b.date || "")).map((a) => `<div class="adj ${a.type}"><div><b>${a.type === "bonus" ? "بونص" : "خصم"}: ${esc(a.reason || "")}</b><div class="muted small">${fmtDate(a.date)}</div></div>
        <div class="adj-amt">${a.type === "bonus" ? "+" : "−"} ${money(a.amount)}</div>${admin ? `<button class="icon-x no-print" data-deladj="${a.id}" title="مسح">✕</button>` : ""}</div>`).join("")}</div>` : (k.bonusLines.length ? "" : '<p class="muted" style="margin:0">مفيش بونص ولا خصومات في الشهر ده.</p>')}
    </div>
    <div class="card"><h3>📊 تقييم الـ KPI</h3>${kpiBlock(k, true)}</div>`;
  $("#stMonth").onchange = (e) => { F.month = e.target.value; render(); };
  if (!admin) return;
  $("#addAdj").onclick = () => {
    openModal(`<h3>إضافة بونص أو خصم لـ ${esc(u.name)}</h3>
      <div class="field"><label>النوع</label><div class="seg" id="adjT"><button type="button" class="yes on" data-t="bonus">بونص</button><button type="button" class="no" data-t="deduction">خصم</button></div></div>
      <div class="field"><label>المبلغ (ج.م)</label><input class="input ltr" id="adjA" type="number" min="0" inputmode="numeric"></div>
      <div class="field"><label>السبب</label><input class="input" id="adjR" placeholder="مثلاً: بونص تارجت / خصم تأخير"></div>
      <div class="field"><label>التاريخ</label><input class="input" id="adjD" type="date" value="${F.month === thisMonth() ? today() : F.month + "-01"}"></div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="adjOk">حفظ</button></div>`);
    let t = "bonus";
    $("#adjT").querySelectorAll("button").forEach((b) => b.onclick = () => { t = b.dataset.t; $("#adjT").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); });
    $("#adjOk").onclick = async () => {
      const amount = +$("#adjA").value || 0; if (!amount) { toast("اكتب المبلغ", true); return; }
      const date = $("#adjD").value || today();
      try {
        await addDoc(collection(db, "adjustments"), { salesId: uid, salesName: u.name, leaderId: u.leaderId || "", type: t, amount, reason: $("#adjR").value.trim(), date, month: date.slice(0, 7), createdBy: S.user.uid, createdAt: serverTimestamp() });
        closeModal(); toast("اتضاف ✓"); render();
      } catch (e) { toast(errMsg(e), true); }
    };
  };
  v.querySelectorAll("[data-deladj]").forEach((b) => b.onclick = async () => {
    if (!confirm("تمسح البند ده؟")) return;
    try { await deleteDoc(doc(db, "adjustments", b.dataset.deladj)); toast("اتمسح"); render(); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-ovr]").forEach((b) => b.onclick = () => {
    const x = S.visits.find((y) => y.id === b.dataset.ovr);
    openModal(`<h3>نسبة عمولة بيعة ${esc(x.clientName)}</h3>
      <p class="muted small" style="margin-top:0">اكتب النسبة في الألف (‰) زي 5 أو 6. سيبها فاضية عشان ترجع للحساب الأوتوماتيك.</p>
      <div class="field"><label>النسبة ‰</label><input class="input ltr" id="ovr" type="number" min="0" step="0.5" value="${esc(x.commissionOverride ?? "")}"></div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="ovrOk">حفظ</button></div>`);
    $("#ovrOk").onclick = async () => {
      const val = $("#ovr").value.trim();
      try { await updateDoc(doc(db, "visits", x.id), { commissionOverride: val === "" ? null : +val }); closeModal(); toast("اتحفظت النسبة ✓"); render(); } catch (e) { toast(errMsg(e), true); }
    };
  });
}

// ============================ النسخة الاحتياطية ============================
function backupDue() {
  const last = settings().lastBackupAt;
  return !last || daysBetween(last, today()) >= 30;
}
function loadXLSX() {
  return new Promise((ok, no) => {
    if (window.XLSX) return ok(window.XLSX);
    const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload = () => ok(window.XLSX); s.onerror = no; document.head.appendChild(s);
  });
}
async function doBackup() {
  try {
    toast("بجهّز النسخة...");
    const X = await loadXLSX();
    const yn = (b) => (b ? "نعم" : "لا");
    const visits = S.visits.map((v) => ({ "تاريخ الزيارة": v.date, "العميل": v.clientName, "التليفون": v.phone, "المشروع": v.project, "المنطقة": v.area, "المصدر": v.source, "نزل الموقع": yn(v.siteVisit), "حجز": yn(v.booked), "تعاقد": yn(v.contracted), "تاريخ التعاقد": v.contractDate || "", "الوحدة": v.unit || "", "النوع": v.propertyType || "", "العميل من": v.leadType || "", "القيمة": +v.price || 0, "نسبة يدوي ‰": v.commissionOverride ?? "", "سبب عدم الحجز": v.lostReason || "", "المتابعة": v.followUp || "", "ملاحظات": v.notes || "", "السيلز الحالي": v.salesName, "السيلز اللي جابه": v.originalSalesName }));
    const daily = S.daily.map((r) => ({ "اليوم": r.date, "السيلز": r.salesName, "وقت الصبح": r.morning ? fmtTime(tsDate(r.morning.at)) : "", "متابعات النهارده": r.morning?.followups ?? "", "متابعات اتعملت": r.evening?.followupsDone ?? "", "متأخر": r.morning?.overdue ?? "", "متأخر اتعمل": r.evening?.overdueDone ?? "", "متأخر باقي": r.evening?.overdueNow ?? "", "زيارات متوقعة": r.morning?.visits ?? "", "زيارات تمت": r.evening?.visitsDone ?? "", "زيارات متسجلة": r.evening?.visitsRegistered ?? "", "مكالمات": r.evening?.calls ?? "", "أرقام جديدة": r.evening?.newNumbers ?? "", "زيارات اتحددت": r.evening?.scheduled ?? "", "إعلانات": r.evening?.ads ?? "", "وقت آخر اليوم": r.evening ? fmtTime(tsDate(r.evening.at)) : "", "ملاحظات": r.evening?.notes || "" }));
    const adj = S.adjustments.map((a) => ({ "التاريخ": a.date, "السيلز": a.salesName, "النوع": a.type === "bonus" ? "بونص" : "خصم", "المبلغ": a.amount, "السبب": a.reason || "" }));
    const team = S.users.map((u) => ({ "الاسم": u.name, "الإيميل": u.email, "الموبايل": u.phone || "", "الدور": u.role === "admin" ? "مدير" : "سيلز", "الحالة": u.active ? "شغال" : "متوقف" }));
    const wb = X.utils.book_new();
    [["الزيارات", visits], ["التقارير اليومية", daily], ["البونص والخصومات", adj], ["الفريق", team]].forEach(([n, rows]) => {
      const ws = X.utils.json_to_sheet(rows.length ? rows : [{ "-": "مفيش بيانات" }]); ws["!views"] = [{ RTL: true }]; X.utils.book_append_sheet(wb, ws, n);
    });
    X.writeFile(wb, `نسخة احتياطية - خطوة جروب سيلز - ${today()}.xlsx`);
    await setDoc(doc(db, "settings", "main"), { lastBackupAt: today() }, { merge: true });
    toast("اتحملت النسخة الاحتياطية ✓");
  } catch (e) { console.error(e); toast("ماقدرتش أعمل النسخة، جرب تاني", true); }
}

// ============================ مودال ============================
function openModal(html) {
  $("#modalCard").innerHTML = html; $("#modal").classList.remove("hidden");
  $("#modalCard").querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeModal));
}
function closeModal() { $("#modal").classList.add("hidden"); $("#modalCard").innerHTML = ""; }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

// ============================ PWA ============================
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
