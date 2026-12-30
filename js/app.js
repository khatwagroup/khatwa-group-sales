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
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, serverTimestamp, writeBatch, deleteField,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig, OWNER_EMAILS, COMPANY, VAPID_KEY } from "./config.js";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);



// ----------------------------- الحالة ---------------------------------
const S = {
  user: null, me: null,
  visits: [], daily: [], adjustments: [], ratings: [], users: [], tasks: [],
  settings: null, unsub: [],
  filters: { month: null, q: "", status: "all", sales: "all", msgTab: "due", day: null, taskTab: "open" },
};
const isAdmin = () => S.me?.role === "admin";
// ---------- الصلاحيات ----------
// كل حساب ليه نوع (سيلز / تيم ليدر / سوبرفايزر / مدير مبيعات / مدير تنفيذي / رئيس مجلس إدارة / مدير النظام)
// والمدير يقدر يشغّل أو يقفل أي صلاحية لأي حد
const PERMS = [
  { key: "daily", label: "يشوف التقارير اليومية", help: "تقارير الصبح وآخر اليوم بتاعة اللي يشوفهم" },
  { key: "kpi", label: "يشوف التارجت والتقييم", help: "التارجت والدرجة الشهرية للي يشوفهم" },
  { key: "tasks", label: "يبعت تاسكات", help: "يكتب تاسك لأي حد من اللي يشوفهم" },
  { key: "money", label: "يشوف الفلوس", help: "قيمة الوحدات وقيمة المبيعات والبونص" },
  { key: "editVisits", label: "يعدّل زيارات غيره", help: "يصلّح بيانات زيارات اللي يشوفهم" },
  { key: "deleteVisits", label: "يمسح زيارات", help: "يمسح زيارات اللي يشوفهم" },
  { key: "fixReports", label: "يصحح التقارير اليومية", help: "حتى تقرير الصبح المقفول" },
  { key: "rateKpi", label: "يقيّم البنود الإضافية", help: "يدي درجة من 100 في البنود اللي المدير ضافها" },
  { key: "export", label: "يطبع ويحمّل Excel", help: "طباعة التقارير وتحميلها" },
];
const SCOPES = { own: "شغله هو بس", team: "فريقه (اللي تبعه)", all: "كل الشركة" };
const PRESETS = {
  sales: { label: "سيلز", perms: { scope: "own" } },
  leader: { label: "تيم ليدر", perms: { scope: "team", daily: true, kpi: true, tasks: true, export: true } },
  supervisor: { label: "سوبرفايزر", perms: { scope: "team", daily: true, kpi: true, tasks: true, export: true, editVisits: true, fixReports: true } },
  manager: { label: "مدير مبيعات", perms: { scope: "all", daily: true, kpi: true, tasks: true, export: true, editVisits: true, fixReports: true, rateKpi: true } },
  ceo: { label: "مدير تنفيذي", perms: { scope: "all", daily: true, kpi: true, tasks: true, money: true, export: true, rateKpi: true } },
  chairman: { label: "رئيس مجلس الإدارة", perms: { scope: "all", daily: true, kpi: true, tasks: true, money: true, export: true } },
  admin: { label: "مدير النظام (كل الصلاحيات)", perms: {} },
};
const ROLE_LABEL = { admin: "مدير النظام", chairman: "رئيس مجلس الإدارة", ceo: "مدير تنفيذي", manager: "مدير مبيعات", supervisor: "سوبرفايزر", leader: "تيم ليدر", sales: "سيلز" };
const ROLE_ORDER = { admin: 0, chairman: 1, ceo: 2, manager: 3, supervisor: 4, leader: 5, sales: 6 };
function permsOf(u) {
  if (!u) return { scope: "own" };
  if (u.role === "admin") return Object.fromEntries([["scope", "all"], ...PERMS.map((p) => [p.key, true])]);
  const base = { scope: "own", ...(PRESETS[u.role]?.perms || {}) };
  PERMS.forEach((p) => (base[p.key] = !!base[p.key]));
  return { ...base, ...(u.perms || {}) };
}
const can = (k) => isAdmin() || !!permsOf(S.me)[k];
const scopeOf = () => (isAdmin() ? "all" : permsOf(S.me).scope || "own");
const seesTeam = () => scopeOf() !== "own";
const seesMoney = () => can("money");
const isLeader = () => !isAdmin() && seesTeam();
const myLeaderId = () => S.me?.leaderId || "";
const canPrint = () => !seesTeam() || can("export");
// اللي بيتحسب عليهم شغل (أي حد مش مدير نظام، أو مدير ليه زيارات)
// السيلز والتيم ليدر دايماً، وأي حد تاني لو ليه زيارات أو تقارير
const workers = () => S.users.filter((u) => u.id !== S.user.uid && (["sales", "leader"].includes(u.role) || !ROLE_LABEL[u.role] || S.visits.some((x) => x.originalSalesId === u.id) || S.daily.some((r) => r.salesId === u.id)));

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
  return { visits: vis.length, office: vis.filter((v) => v.officeMeeting).length, site: vis.filter((v) => v.siteVisit).length, booked: vis.filter((v) => v.booked).length, contracted: con.length, sales };
}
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
  dash: '<svg viewBox="0 0 24 24"><path d="M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z"/></svg>',
  team: '<svg viewBox="0 0 24 24"><path d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.7a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 16.5 12 3.5 3.5 0 0 1 13 15.5z"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.2 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .6 3.6 1 1 0 0 1-.3 1z"/></svg>',
  wa: '<svg viewBox="0 0 24 24"><path d="M17.5 14.4c-.3-.1-1.8-.9-2-1s-.5-.1-.7.1-.8 1-1 1.2-.4.2-.7.1a8.1 8.1 0 0 1-4-3.5c-.3-.5.3-.5.9-1.6a.6.6 0 0 0 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6a1.1 1.1 0 0 0-.8.4 3.4 3.4 0 0 0-1 2.5 5.9 5.9 0 0 0 1.2 3.1 13.5 13.5 0 0 0 5.2 4.6c1.9.8 2.7.9 3.6.8a3.1 3.1 0 0 0 2-1.4 2.5 2.5 0 0 0 .2-1.4c-.1-.1-.3-.2-.6-.3zM12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M19 8H5a3 3 0 0 0-3 3v6h4v4h12v-4h4v-6a3 3 0 0 0-3-3zm-3 11H8v-5h8zm3-7a1 1 0 1 1 1-1 1 1 0 0 1-1 1zM18 3H6v4h12z"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7zM5 18v2h14v-2z"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6v-5a6 6 0 0 0-5-5.9V4a1 1 0 0 0-2 0v1.1A6 6 0 0 0 6 11v5l-2 2v1h16v-1z"/></svg>',
  report: '<svg viewBox="0 0 24 24"><path d="M19 3h-4.2a3 3 0 0 0-5.6 0H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-7 0a1 1 0 1 1-1 1 1 1 0 0 1 1-1zm2 14H7v-2h7zm3-4H7v-2h10zm0-4H7V7h10z"/></svg>',
  task: '<svg viewBox="0 0 24 24"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-9 14-5-5 1.4-1.4 3.6 3.6 7.6-7.6L19 8z"/></svg>',
  target: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm0-14a6 6 0 1 0 6 6 6 6 0 0 0-6-6zm0 10a4 4 0 1 1 4-4 4 4 0 0 1-4 4zm0-6a2 2 0 1 0 2 2 2 2 0 0 0-2-2z"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm4.2 14.2L11 13V7h1.5v5.2l4.5 2.7z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 12h-4a3 3 0 0 1-6 0H5V5h14z"/></svg>',
  help: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 17h-2v-2h2zm2.1-7.8-.9.9A3.4 3.4 0 0 0 13 15h-2v-.5a4 4 0 0 1 1.2-2.8l1.2-1.3A2 2 0 1 0 10 9H8a4 4 0 1 1 7.1 2.2z"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M10 17l1.4-1.4L8.8 13H20v-2H8.8l2.6-2.6L10 7l-5 5 5 5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4V5z"/></svg>',
};

// القيم الافتراضية للإعدادات
const DEFAULT_SETTINGS = {
  projects: ["مشروع 1", "مشروع 2"],
  areas: ["التجمع الخامس", "الشيخ زايد", "6 أكتوبر", "العاصمة الإدارية", "المستقبل سيتي"],
  sources: ["فيسبوك", "إنستجرام", "تيك توك", "ترشيح من عميل", "إعلان طرق", "زيارة مباشرة", "أخرى"],
  lossReasons: ["الميزانية مش مناسبة", "السعر عالي", "المكان مش مناسب", "نظام السداد", "بيقارن بمشروع تاني", "مستني يستشير العيلة", "المساحات مش مناسبة", "بيتفرج بس / مش جاد", "أخرى"],
  // التارجت الشهري: المطلوب، ولو وصل لرقم معين ياخد بونص
  kpiTargets: {
    visits: { target: 10, bonusAt: 0, bonus: 0 },
    contracts: { target: 2, bonusAt: 0, bonus: 0 },
    calls: { target: 2000, bonusAt: 0, bonus: 0 },
    newNumbers: { target: 150, bonusAt: 0, bonus: 0 },
    bookings: { target: 0, bonusAt: 0, bonus: 0 },
    scheduled: { target: 30, bonusAt: 40, bonus: 0 },
    ads: { target: 200, bonusAt: 400, bonus: 0 },
  },
  // بنود إضافية بيقيّم فيها المدير كل سيلز من 100
  kpiCustom: [],
  workStart: "10:00",
  morningDeadline: "11:00", // تقرير الصبح بعد الساعة دي بيتحسب متأخر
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
  kpiTargets: Object.fromEntries(Object.entries(DEFAULT_SETTINGS.kpiTargets).map(([k, v]) => [k, { ...v, ...(S.settings?.kpiTargets?.[k] || {}) }])),
  kpiCustom: S.settings?.kpiCustom || [],
});


// ============================ المراحل («سلّم المراحل») ============================
// العميل بيظهر بآخر مرحلة وصلها: زيارة ← مقابلة في الشركة ← نزل الموقع ← حجز ← تعاقد
const STAGES = ["visit", "office", "site", "booked", "contracted"];
const stageOf = (v) => (v.contracted ? "contracted" : v.booked ? "booked" : v.siteVisit ? "site" : v.officeMeeting ? "office" : "visit");
const STAGE_LABEL = { contracted: "تعاقد", booked: "حجز", site: "نزل الموقع", office: "مقابلة في الشركة", visit: "زيارة" };
const STAGE_SHORT = { contracted: "تعاقد", booked: "حجز", site: "نزل الموقع", office: "مقابلة", visit: "زيارة" };
const STAGE_CLASS = { contracted: "s4", booked: "s3", site: "s2", office: "s1", visit: "s0" };
const stageBadge = (st, extra = "") => `<span class="stage ${STAGE_CLASS[st]}">${STAGE_LABEL[st]}${extra}</span>`;
const userName = (id) => S.users.find((u) => u.id === id)?.name || (id === S.user?.uid ? S.me?.name : "") || "";
const initials = (n) => ((n || "").trim().split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => w[0]).join(" ") || "؟");
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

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
const doLogout = () => { if (confirm("عايز تخرج من الأبلكيشن؟")) signOut(auth); };
$("#logoutBtn").addEventListener("click", doLogout);
$("#logoutBtnM").addEventListener("click", doLogout);
// زرار التحديث: البيانات أصلاً بتتحدث لوحدها أول بأول، والزرار ده بيعيد تحميل كل حاجة من الأول
const doRefresh = () => { if ($("#view").dataset.dirty === "1" && !confirm("فيه حاجة بتكتبها لسه ماتحفظتش. تحدّث برضه؟")) return; sessionStorage.setItem("refreshed", "1"); location.reload(); };
$("#refreshBtn").addEventListener("click", doRefresh);
$("#refreshBtnM").addEventListener("click", doRefresh);

function showOnly(id) { ["splash", "login", "app"].forEach((x) => $("#" + x).classList.toggle("hidden", x !== id)); }

onAuthStateChanged(auth, async (user) => {
  S.unsub.forEach((u) => u()); S.unsub = [];
  S.user = user; S.me = null; S.visits = []; S.users = []; S.daily = []; S.adjustments = []; S.ratings = []; S.tasks = []; S.leads = [];
  if (!user) { showOnly("login"); return; }
  showOnly("splash");
  try {
    const ref = doc(db, "users", user.uid);
    let snap = await getDoc(ref);
    if (!snap.exists() && OWNER_EMAILS.map((x) => x.toLowerCase()).includes((user.email || "").toLowerCase())) {
      await setDoc(ref, { name: "المدير", email: user.email, phone: "", role: "admin", active: true, createdAt: serverTimestamp() });
      snap = await getDoc(ref);
    }
    if (!snap.exists()) return blocked("حسابك مش موجود في النظام. كلّم المدير.");
    S.me = { id: user.uid, ...snap.data() };
    if (!S.me.active) return blocked("حسابك متوقف. كلّم المدير.");
    startListeners();
    showOnly("app");
    paintMe();
    if (!location.hash) location.hash = seesTeam() ? "#admin" : "#home";
    const g = "guide.html#" + (isAdmin() ? "manager" : seesTeam() ? "leader" : "sales");
    $("#helpBtn").href = g; $("#helpBtnM").href = g;
    render();
    if (sessionStorage.getItem("refreshed")) { sessionStorage.removeItem("refreshed"); setTimeout(() => toast("اتحدثت البيانات"), 900); }
    setTimeout(pushAutoRefresh, 2500);
    setTimeout(askPushOnOpen, 1800);
  } catch (err) {
    console.error(err);
    blocked("مش قادر أتصل بالسيستم دلوقتي. اتأكد من الإنترنت وجرب تاني.");
  }
});
function paintMe() {
  $("#meName").textContent = S.me.name; $("#meRole").textContent = ROLE_LABEL[S.me.role] || "سيلز"; $("#meAvatar").textContent = initials(S.me.name);
}
function blocked(text) { showOnly("login"); $("#loginMsg").textContent = text; signOut(auth); }

function startListeners() {
  const uid = S.user.uid;
  const sortV = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAtMs || 0) - (a.createdAtMs || 0);
  const byMs = (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0);
  const err = (e) => console.error(e);
  S.unsub.push(onSnapshot(doc(db, "settings", "main"), (s) => { S.settings = s.exists() ? s.data() : null; softRender(); }, err));
  const listen = (key, queries, sorter) => {
    const parts = queries.map(() => []);
    queries.forEach((q, i) => S.unsub.push(onSnapshot(q, (snap) => {
      parts[i] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const map = new Map(); parts.flat().forEach((x) => map.set(x.id, x));
      S[key] = [...map.values()]; if (sorter) S[key].sort(sorter);
      softRender();
    }, (e) => { console.error(key, e); if (key === "visits") toast("مش قادر أجيب الزيارات", true); })));
  };
  const own = (c) => query(collection(db, c), where("salesId", "==", uid));
  const team = (c) => query(collection(db, c), where("leaderId", "==", uid));
  const sc = scopeOf();
  const scoped = (c) => (sc === "all" ? [collection(db, c)] : sc === "team" ? [own(c), team(c)] : [own(c)]);
  listen("visits", scoped("visits"), sortV);
  listen("leads", scoped("leads"), byMs);
  listen("daily", can("daily") ? scoped("daily") : [own("daily")]);
  listen("ratings", can("kpi") ? scoped("kpiRatings") : [own("kpiRatings")]);
  // التاسكات: اللي اتبعتتلي + اللي أنا بعتها (+ الكل للمدير)
  listen("tasks", isAdmin() ? [collection(db, "tasks")] : [own("tasks"), query(collection(db, "tasks"), where("createdBy", "==", uid))], byMs);
  const byRole = (a, b) => (ROLE_ORDER[a.role] ?? 6) - (ROLE_ORDER[b.role] ?? 6) || (a.name || "").localeCompare(b.name || "", "ar");
  if (sc === "all") listen("users", [collection(db, "users")], byRole);
  else if (sc === "team") listen("users", [query(collection(db, "users"), where("leaderId", "==", uid))], byRole);
  if (isAdmin()) setTimeout(function migrate() {
    if (!S.users.length) return setTimeout(migrate, 1500);
    S.users.filter((u) => u.role !== "admin" && !u.perms).forEach((u) => updateDoc(doc(db, "users", u.id), { perms: permsOf(u) }).catch(() => {}));
  }, 1500);
  S.unsub.push(onSnapshot(doc(db, "users", uid), (s) => {
    if (!s.exists()) { blocked("الحساب ده اتمسح من النظام."); return; }
    const before = JSON.stringify([S.me?.role, S.me?.leaderId, S.me?.perms || null]);
    S.me = { id: s.id, ...s.data() };
    if (!S.me.active) blocked("حسابك اتوقف. كلّم المدير.");
    else if (JSON.stringify([S.me.role, S.me.leaderId, S.me.perms || null]) !== before) location.reload();
  }, err));
}

// ============================ التنقل ===============================
const openTasksCount = () => S.tasks.filter((t) => t.salesId === S.user?.uid && t.status !== "done").length;
function navItems() {
  const team = seesTeam();
  const items = [];
  if (team) items.push({ h: "#admin", t: "لوحة المتابعة", i: ICON.dash });
  items.push({ h: "#home", t: team ? "شغلي أنا" : "الرئيسية", i: ICON.home, hideFor: team && isAdmin() });
  items.push({ h: team && can("daily") ? "#daily" : "#mydaily", t: team && can("daily") ? "التقارير اليومية" : "تقريري اليومي", i: ICON.report });
  if (team && can("daily") && !isAdmin()) items.push({ h: "#mydaily", t: "تقريري أنا", i: ICON.report });
  items.push({ h: team ? "#all" : "#visits", t: team ? "الزيارات" : "زياراتي", i: ICON.list });
  items.push({ h: "#followups", t: "المتابعات", i: ICON.clock });
  items.push({ h: "#tasks", t: "التاسكات", i: ICON.task, badge: openTasksCount() });
  items.push({ h: "#leads", t: "مستنيين عرض", i: ICON.inbox });
  items.push({ h: "#account", t: "أدائي الشهري", i: ICON.target, hideFor: isAdmin() });
  if (team && can("kpi")) items.push({ h: "#kpi", t: "التارجت والتقييم", i: ICON.chart });
  items.push({ h: "#messages", t: "رسايل العملاء", i: ICON.msg });
  if (isAdmin()) { items.push({ h: "#team", t: "الحسابات", i: ICON.team }); items.push({ h: "#settings", t: "الإعدادات", i: ICON.gear }); }
  return items.filter((x) => !x.hideFor);
}
function renderNav(route) {
  const items = navItems();
  const badge = (n) => (n ? `<em class="nbadge">${n}</em>` : "");
  $("#sideNav").innerHTML = items.map((n) => `<button class="${route === n.h ? "active" : ""}" data-h="${n.h}">${n.i}<span>${n.t}</span>${badge(n.badge)}</button>`).join("")
    + `<button class="new-visit" data-h="#new">${ICON.plus}<span>سجّل زيارة</span></button>`;
  // الموبايل: 4 أزرار + زرار الزيارة + «المزيد»
  const main = seesTeam()
    ? ["#admin", can("daily") ? "#daily" : "#mydaily", "#all"]
    : ["#home", "#mydaily", "#visits"];
  const mob = main.map((h) => items.find((x) => x.h === h)).filter(Boolean);
  const moreBadge = items.filter((x) => !main.includes(x.h)).reduce((a, x) => a + (x.badge || 0), 0);
  const short = { "#admin": "اللوحة", "#daily": "اليومي", "#mydaily": "تقريري", "#all": "الزيارات", "#visits": "زياراتي", "#home": "الرئيسية" };
  const btn = (n) => `<button class="nav-btn ${route === n.h ? "active" : ""}" data-h="${n.h}">${n.i}<span>${short[n.h] || n.t}</span></button>`;
  $("#nav").innerHTML = btn(mob[0]) + btn(mob[1]) + `<button class="nav-fab" data-h="#new" aria-label="سجّل زيارة">${ICON.plus}</button>` + btn(mob[2])
    + `<button class="nav-btn ${main.includes(route) || route === "#new" ? "" : "active"}" id="moreBtn">${ICON.more}<span>المزيد</span>${badge(moreBadge)}</button>`;
  document.querySelectorAll("#sideNav [data-h], #nav [data-h]").forEach((b) => b.onclick = () => { location.hash = b.dataset.h; });
  $("#moreBtn").onclick = () => openModal(`<h3>كل الصفحات</h3><div class="more-list">${items.filter((x) => !main.includes(x.h)).map((n) => `<button data-mh="${n.h}">${n.i}<span>${n.t}</span>${badge(n.badge)}</button>`).join("")}
      <a href="${$("#helpBtn").href}" target="_blank" rel="noopener">${ICON.help}<span>شرح الأبلكيشن</span></a>
      <button id="mOut">${ICON.out}<span>خروج</span></button></div>`, () => {
    document.querySelectorAll("[data-mh]").forEach((b) => b.onclick = () => { closeModal(); location.hash = b.dataset.mh; });
    $("#mOut").onclick = () => { closeModal(); doLogout(); };
  });
}
window.addEventListener("hashchange", () => { closeModal(); render(); });
$("#view").addEventListener("input", () => { $("#view").dataset.dirty = "1"; });
$("#view").addEventListener("click", (e) => {
  const el = e.target.closest("[data-go]"); if (!el) return;
  const F = S.filters;
  F.status = el.dataset.go; F.q = ""; F.vday = "";
  if (el.dataset.month) F.month = el.dataset.month;
  F.sales = seesTeam() ? el.dataset.sales || "all" : "all";
  const target = seesTeam() ? "#all" : "#visits";
  if (location.hash === target) render(); else location.hash = target;
});
$("#view").addEventListener("click", (e) => { if (e.target.closest("form .chip, form .ladder button, form .seg button, #srcChips, #wkChips, .next-btns button")) $("#view").dataset.dirty = "1"; });

function softRender() {
  if (!S.me) return;
  if ($("#view").dataset.dirty === "1" || !$("#modal").classList.contains("hidden")) { renderNav(location.hash.split("/")[0]); return; }
  render();
}
const TITLES = { "#home": "الرئيسية", "#visits": "زياراتي", "#all": "الزيارات", "#new": "زيارة جديدة", "#edit": "بيانات العميل", "#followups": "المتابعات", "#messages": "رسايل العملاء",
  "#admin": "لوحة المتابعة", "#team": "الحسابات والصلاحيات", "#settings": "الإعدادات", "#daily": "التقارير اليومية", "#mydaily": "تقريري اليومي", "#account": "أدائي الشهري",
  "#statement": "الأداء الشهري", "#kpi": "التارجت والتقييم", "#tasks": "التاسكات", "#leads": "عملاء مستنيين عرض" };
function render() {
  if (!S.me) return;
  // كل شهر بيبدأ من الأول: لو الشهر اتغير والأبلكيشن مفتوح، نرجع للشهر الجديد (والقديم محفوظ ويتفتح من خانة الشهر)
  if (S.filters._cur !== thisMonth()) { if (S.filters._cur) { S.filters.month = null; S.filters.vday = ""; S.filters.day = null; } S.filters._cur = thisMonth(); }
  const [route, arg] = location.hash.split("/");
  renderNav(route);
  const v = $("#view");
  if (v.dataset.route !== location.hash) window.scrollTo(0, 0);
  v.dataset.route = location.hash; v.dataset.dirty = "";
  const pages = {
    "#home": pageHome, "#visits": pageVisits, "#new": () => pageForm(), "#edit": () => pageForm(arg),
    "#followups": pageFollowups, "#messages": pageMessages, "#tasks": pageTasks, "#leads": pageLeads,
    "#admin": pageAdmin, "#all": pageVisits, "#team": pageTeam, "#settings": pageSettings,
    "#daily": pageDaily, "#mydaily": pageMyDaily, "#account": (x) => pageStatement(x), "#statement": (x) => pageStatement(x, arg), "#kpi": pageKpi,
  };
  const fn = pages[route] || (seesTeam() ? pageAdmin : pageHome);
  const adminOnly = ["#team", "#settings"], teamOnly = ["#admin", "#all"];
  const no = (!isAdmin() && adminOnly.includes(route)) || (!seesTeam() && teamOnly.includes(route))
    || (route === "#kpi" && !(seesTeam() && can("kpi"))) || (route === "#statement" && !(seesTeam() && can("kpi")));
  if (no) { location.hash = seesTeam() ? "#admin" : "#home"; return; }
  $("#pageTitle").textContent = route === "#statement" ? "أداء " + (userName(arg) || "") : TITLES[route] || "";
  document.title = `${$("#pageTitle").textContent} | خطوة جروب`;
  fn(v);
}

// ======================= مكونات مشتركة =======================
// شريط الأرقام: كل رقم بيتداس عليه ويفتح العملاء بتوعه
function metricsStrip(s, ctx = {}) {
  const go = (st) => `data-go="${st}" data-month="${esc(ctx.month || "")}" data-sales="${esc(ctx.sales || "")}"`;
  const cells = [
    ["all", s.visits, "زيارة"], ["office", s.office || 0, "مقابلة في الشركة"], ["site", s.site, "نزلوا الموقع"], ["booked", s.booked, "حجز"], ["contracted", s.contracted, "تعاقد"],
  ];
  return `<div class="metrics">${cells.map(([k, n, l]) => `<div class="metric go-m" ${go(k)}><div class="n">${n}</div><div class="l">${l}</div></div>`).join("")}
    ${s.sales !== undefined && (s.own || seesMoney()) ? `<div class="metric money"><div class="n">${money(s.sales)}</div><div class="l">قيمة المبيعات</div></div>` : ""}
    ${s.bonus ? `<div class="metric gold"><div class="n">${money(s.bonus)}</div><div class="l">البونص المستحق</div></div>` : ""}</div>`;
}
// المسار من الزيارة للتعاقد بالنسب
function funnel(s, ctx = {}) {
  const go = (st) => `data-go="${st}" data-month="${esc(ctx.month || "")}" data-sales="${esc(ctx.sales || "")}"`;
  const steps = [["all", "visit", s.visits], ["office", "office", s.office || 0], ["site", "site", s.site], ["booked", "booked", s.booked], ["contracted", "contracted", s.contracted]];
  const max = Math.max(1, s.visits);
  return `<div class="funnel">${steps.map(([g, st, n], i) => `<div class="step" ${go(g)} style="--c:var(--s${i})">
    <div class="bar" style="width:${Math.max(8, Math.round((n / max) * 100))}%"></div>
    <div class="n">${n}</div><div class="l">${STAGE_SHORT[st]}</div><div class="conv">${i ? pct(n, s.visits) + "%" : "&nbsp;"}</div></div>`).join("")}</div>`;
}
function targetBars(k) {
  const items = k.items.filter((i) => i.active && !i.custom);
  if (!items.length) return '<p class="muted" style="margin:0">المدير لسه ماحددش تارجت.</p>';
  return items.map((i) => `<div class="tbar"><div class="tbar-top"><b>${i.label}${i.hit ? " ✓" : ""}</b><span>${i.got} من ${i.tgt} <b class="${i.hit ? "ok" : ""}">${i.p}%</b></span></div>
      <div class="tbar-track"><div class="tbar-fill ${i.hit ? "done" : i.p >= 60 ? "mid" : ""}" style="width:${Math.min(100, i.p)}%"></div></div></div>`).join("");
}
// حجز لسه ماتعاقدش وميعاد التعاقد المتوقع قرّب (خلال 3 أيام) أو عدّى
const bookingDue = (v) => v.booked && !v.contracted && v.expectedContract && v.expectedContract <= addDays(3);
const bookingLate = (v) => bookingDue(v) && v.expectedContract < today();
function bookingCard(v) {
  const late = bookingLate(v), tod = v.expectedContract === today();
  return `<div class="client book ${late ? "late" : ""}" data-edit="${v.id}">
    <div><div class="nm">${esc(v.clientName)}</div><div class="meta">${esc(v.project || "—")}${v.unit ? " • " + esc(v.unit) : ""}${seesTeam() ? " • " + esc(v.salesName || "") : ""}</div></div>
    <div class="side-col"><span class="badge ${late ? "red" : tod ? "amber" : "blue"}">${late ? "التعاقد اتأخر من " + fmtDate(v.expectedContract) : tod ? "التعاقد النهارده" : "التعاقد " + fmtDate(v.expectedContract)}</span>${+v.deposit && (seesMoney() || v.salesId === S.user.uid) ? `<span class="muted small">حجز ${money(v.deposit)}</span>` : ""}</div>
    <div class="acts"><a class="btn sm ghost" href="tel:${esc(digits(v.phone))}" data-stop>${ICON.phone}<span dir="ltr">${esc(v.phone)}</span></a><button class="btn sm green" data-wa="${v.id}" data-stop>${ICON.wa}واتساب</button></div></div>`;
}
const isDue = (v) => v.followUp && v.followUp <= today() && !v.contracted && !v.followDone && !v.noFollow;
function visitCard(v, opts = {}) {
  const st = stageOf(v);
  const b = [];
  if ((v.booked || v.contracted) && +v.price && seesMoney()) b.push(`<span class="badge green">${money(v.price)}${v.unit ? " • " + esc(v.unit) : ""}</span>`);
  if (!v.booked && v.lostReason) b.push(`<span class="badge">${v.noFollow ? "اتقفل" : "ماحجزش"}: ${esc(v.lostReason)}</span>`);
  if (v.noFollow && !v.contracted) b.push(`<span class="badge closed">مش هيتابع</span>`);
  else if (isDue(v)) b.push(`<span class="badge red">متابعة ${v.followUp < today() ? "متأخرة من " + fmtDate(v.followUp) : "النهارده"}</span>`);
  else if (v.followUp && !v.contracted && !v.followDone) b.push(`<span class="badge">متابعة ${fmtDate(v.followUp)}</span>`);
  if (seesTeam() || opts.showSales) b.push(`<span class="badge wine">${esc(v.salesName || userName(v.salesId))}</span>`);
  if (v.originalSalesId && v.originalSalesId !== v.salesId) b.push(`<span class="badge">جابه: ${esc(v.originalSalesName || userName(v.originalSalesId))}</span>`);
  if (opts.dup) b.push('<span class="badge red">مكرر عند سيلز تاني</span>');
  return `<div class="client" data-edit="${v.id}">
    <div><div class="nm">${esc(v.clientName)}</div><div class="meta">${esc(v.project || "—")}${v.area ? " • " + esc(v.area) : ""}${v.source ? " • " + esc(v.source) : ""}</div></div>
    <div class="side-col">${stageBadge(st, st === "contracted" && v.contractDate ? " " + fmtDate(v.contractDate) : "")}<span class="muted small">${fmtDate(v.date)}</span></div>
    ${b.length ? `<div class="badges note-row">${b.join("")}</div>` : ""}
    ${v.notes ? `<div class="note">${esc(v.notes)}</div>` : ""}
    <div class="acts">
      <a class="btn sm ghost" href="tel:${esc(digits(v.phone))}" data-stop>${ICON.phone}<span dir="ltr">${esc(v.phone)}</span></a>
      <button class="btn sm green" data-wa="${v.id}" data-stop>${ICON.wa}واتساب</button>
      ${opts.followBtn && isDue(v) ? `<button class="btn sm wine" data-done="${v.id}" data-stop>تمت المتابعة</button>` : ""}
    </div>
  </div>`;
}
function bindCards(root) {
  root.querySelectorAll("[data-stop]").forEach((el) => el.addEventListener("click", (e) => e.stopPropagation()));
  root.querySelectorAll("[data-edit]").forEach((el) => el.addEventListener("click", () => (location.hash = "#edit/" + el.dataset.edit)));
  root.querySelectorAll("[data-done]").forEach((el) => el.addEventListener("click", () => followDone(el.dataset.done)));
  root.querySelectorAll("[data-wa]").forEach((el) => el.addEventListener("click", () => sendWa(el.dataset.wa)));
}
// واتساب بالرسالة الجاهزة حسب مرحلة العميل
async function sendWa(id) {
  const v = S.visits.find((x) => x.id === id); if (!v) return;
  const st = settings();
  const text = fillTpl(st.templates[tplKey(stageOf(v))], { name: v.clientName, project: v.project, area: v.area, salesId: v.salesId, salesName: v.salesName });
  window.open(`https://wa.me/${waNumber(v.phone)}?text=${encodeURIComponent(text)}`, "_blank");
  if (isAdmin() || v.salesId === S.user.uid) updateDoc(doc(db, "visits", id), { lastMsgAt: today() }).catch(() => {});
}
const emptyBox = (t) => `<div class="empty">${ICON.inbox}${t}</div>`;

// ============================ الرئيسية (سيلز) ============================
function pageHome(v) {
  const m = thisMonth();
  const uid = S.user.uid;
  const s = periodStats(S.visits, m, (x) => (x.originalSalesId || x.salesId) === uid);
  const myK = kpiFor(S.me, m);
  const md = monthDaily(uid, m);
  const score = overallScore(myK, md);
  const books = S.visits.filter((x) => x.salesId === uid && bookingDue(x)).sort((a, b) => a.expectedContract.localeCompare(b.expectedContract));
  const due = S.visits.filter((x) => isDue(x) && x.salesId === uid).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const tasks = S.tasks.filter((t) => t.salesId === uid && t.status !== "done");
  const r = dailyOf(uid, today()) || {};
  const off = settings().weekend.includes(new Date().getDay());
  const h = new Date().getHours();
  v.innerHTML = `
    <div class="hello-row"><div><h2 class="hello">أهلاً ${esc(S.me.name.split(" ")[0])}</h2><p class="muted">${dayName(today())} ${fmtDate(today())}</p></div></div>
    <div class="today-card">
      <button class="${r.morning ? "done" : !off ? "due" : ""}" onclick="location.hash='#mydaily'"><b>${r.morning ? "✓ " : ""}تقرير الصبح</b><span>${r.morning ? "اتبعت " + fmtTime(tsDate(r.morning.at)) : off ? "النهارده إجازة" : "لسه مابعتهوش"}</span></button>
      <button class="${r.evening ? "done" : r.morning && h >= 15 ? "due" : ""}" onclick="location.hash='#mydaily'"><b>${r.evening ? "✓ " : ""}تقرير آخر اليوم</b><span>${r.evening ? "اتبعت " + fmtTime(tsDate(r.evening.at)) : "بيتبعت الساعة 6"}</span></button>
    </div>
    ${tasks.length ? `<div class="panel task-alert" onclick="location.hash='#tasks'"><b>${ICON.task} عندك ${tasks.length} تاسك مفتوح</b><span class="muted small">${esc(tasks[0].title)}${tasks.length > 1 ? " وغيره" : ""}</span></div>` : ""}
    ${pushCard()}
    <div class="grid-2">
      <div class="panel"><div class="panel-head"><h3>أدائي في ${monthLabel(m)}</h3><button class="btn sm ghost" onclick="location.hash='#account'">التفاصيل</button></div>
        <div class="score-wrap">${ring(score)}<div>${gradeBadge(score)}<p class="muted small" style="margin:6px 0 0">التارجت ${myK.total ? Math.min(100, myK.score) + "%" : "—"} • المتابعات والمتأخر ${md.avg}%</p></div></div>
        <div style="margin-top:14px">${targetBars(myK)}</div></div>
      <div class="panel"><h3>شغلي الشهر ده</h3>${funnel(s, { month: m })}
        ${seesMoney() || true ? `<p class="muted small" style="margin:10px 0 0">قيمة المبيعات: <b>${money(s.sales)}</b>${myK.kpiBonus ? ` • البونص: <b class="ok-t">${money(myK.kpiBonus)}</b>` : ""}</p>` : ""}</div>
    </div>
    ${books.length ? `<div class="panel book-panel"><h3>حجوزات لازم تتقفل تعاقد (${books.length})</h3><div class="list">${books.map(bookingCard).join("")}</div></div>` : ""}
    <div class="panel"><div class="panel-head"><h3>متابعات مستنياك (${due.length})</h3>${due.length > 4 ? `<button class="btn sm ghost" onclick="location.hash='#followups'">الكل</button>` : ""}</div>
      <div class="list">${due.slice(0, 4).map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات النهارده")}</div></div>
    <div class="panel"><div class="panel-head"><h3>آخر زياراتي</h3><button class="btn sm ghost" onclick="location.hash='#visits'">الكل</button></div>
      <div class="list">${S.visits.filter((x) => x.salesId === uid).slice(0, 4).map((x) => visitCard(x)).join("") || emptyBox("لسه مفيش زيارات. دوس + عشان تسجّل أول زيارة")}</div></div>`;
  bindCards(v); bindPush(v);
}
// الساعة دلوقتي بالعربي (مثلاً 3:41 م) — بتتحدث لوحدها كل نص دقيقة في لوحة المتابعة
const clockNow = () => { const d = new Date(); const h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`; };
setInterval(() => { const c = document.getElementById("liveClock"); if (c) { c.textContent = clockNow(); const dd = document.getElementById("liveDay"); if (dd) dd.textContent = `${dayName(today())} ${fmtDate(today())}`; } }, 20000);
const DAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const dayName = (ds) => DAYS[new Date(ds + "T12:00:00").getDay()];

// ============================ المتابعات ============================
function pageFollowups(v) {
  const pool = seesTeam() && !isAdmin() ? S.visits.filter((x) => x.salesId === S.user.uid) : seesTeam() ? S.visits : S.visits;
  const due = pool.filter(isDue).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const upcoming = pool.filter((x) => x.followUp && x.followUp > today() && !x.contracted && !x.followDone && !x.noFollow).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const books = (seesTeam() ? S.visits : S.visits.filter((x) => x.salesId === S.user.uid)).filter(bookingDue).sort((a, b) => a.expectedContract.localeCompare(b.expectedContract));
  v.innerHTML = `
    ${books.length ? `<div class="panel book-panel"><h3>حجوزات ميعاد تعاقدها قرّب أو عدّى (${books.length})</h3><div class="list">${books.map(bookingCard).join("")}</div></div>` : ""}
    <div class="panel"><h3>النهارده والمتأخر (${due.length})</h3><div class="list">${due.map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات متأخرة")}</div></div>
    <div class="panel"><h3>الجاية (${upcoming.length})</h3><div class="list">${upcoming.map((x) => visitCard(x)).join("") || emptyBox("مفيش متابعات جاية")}</div></div>`;
  bindCards(v);
}

// ============================ قائمة الزيارات ============================
const wide = () => window.innerWidth >= 1000;
function pageVisits(v) {
  const F = S.filters; if (!F.month) F.month = thisMonth();
  const admin = seesTeam();
  const sales = S.users.filter((u) => u.role !== "admin" || S.visits.some((x) => x.salesId === u.id));
  const dupPhones = admin ? duplicatePhones() : new Set();
  if (F.vday && !F.vday.startsWith(F.month)) F.vday = "";
  let list = S.visits.filter((x) => (F.vday ? (F.status === "contracted" ? (x.contractDate || x.date) : x.date) === F.vday : inMonth(F.status === "contracted" ? x.contractDate || x.date : x.date, F.month)));
  if (!admin) list = list.filter((x) => x.salesId === S.user.uid || x.originalSalesId === S.user.uid);
  if (admin && F.sales !== "all") list = list.filter((x) => x.salesId === F.sales || x.originalSalesId === F.sales);
  const base = list;
  if (F.status !== "all") list = list.filter((x) => (F.status === "office" ? x.officeMeeting : F.status === "site" ? x.siteVisit : F.status === "booked" ? x.booked : F.status === "contracted" ? x.contracted : F.status === "due" ? isDue(x) : F.status === "closed" ? x.noFollow && !x.contracted : true));
  const q = F.q.trim().toLowerCase();
  if (q) list = list.filter((x) => [x.clientName, x.phone, x.project, x.area, x.notes].join(" ").toLowerCase().includes(q));
  const chips = [["all", "الكل"], ["office", "مقابلة"], ["site", "نزل الموقع"], ["booked", "حجز"], ["contracted", "تعاقد"], ["due", "متابعة متأخرة"], ["closed", "مقفولين"]];
  const salesLabel = admin && F.sales !== "all" ? (S.users.find((u) => u.id === F.sales)?.name || "") : (admin ? "كل السيلز" : S.me.name);
  const statusLabel = chips.find((c) => c[0] === F.status)?.[1];
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">شيت الزيارات — ${F.vday ? fmtDate(F.vday) : monthLabel(F.month)}</div>
      <div>${esc(salesLabel)}${F.status !== "all" ? " • " + statusLabel : ""} • عدد الزيارات: ${list.length} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="print-only print-table">${printTable(list, admin)}</div>
    <div class="no-print">
    <div class="toolbar">
      ${monthSelect("fMonth", F.month, true)}
      <input type="date" class="input day-in" id="fDay" value="${esc(F.vday || "")}" max="${today()}" title="يوم معين" aria-label="يوم معين">${F.vday ? `<button class="btn sm ghost" id="fDayX">كل الشهر</button>` : ""}
      ${admin ? `<select class="input" id="fSales"><option value="all">كل السيلز</option>${sales.map((u) => `<option value="${u.id}" ${F.sales === u.id ? "selected" : ""}>${esc(u.name)}${u.active ? "" : " (متوقف)"}</option>`).join("")}</select>` : ""}
      <input class="input" id="fQ" type="search" placeholder="دوّر بالاسم أو التليفون أو المشروع" value="${esc(F.q)}">
      ${admin && can("export") ? `<button class="btn sm ghost" id="csv">${ICON.dl}Excel</button>` : ""}${canPrint() ? `<button class="btn sm ghost" onclick="window.print()">${ICON.print}طباعة</button>` : ""}
    </div>
    ${F.vday ? `<p class="muted" style="margin:0 2px 10px">زيارات يوم ${dayName(F.vday)} ${fmtDate(F.vday)}</p>` : ""}${metricsStrip(stats(base), { month: F.month, sales: admin ? F.sales : "" })}
    <div class="chips" style="margin-bottom:12px">${chips.map(([k, t]) => `<button class="chip ${F.status === k ? "on" : ""}" data-st="${k}">${t}</button>`).join("")}</div>
    ${!list.length ? emptyBox("مفيش زيارات بالاختيارات دي") : wide() ? visitsTable(list, admin, dupPhones) : `<div class="list">${list.map((x) => visitCard(x, { dup: dupPhones.has(digits(x.phone)) })).join("")}</div>`}
    </div>`;
  $("#fMonth").onchange = (e) => { F.month = e.target.value; F.vday = ""; render(); };
  $("#fDay").onchange = (e) => { F.vday = e.target.value; if (F.vday) F.month = F.vday.slice(0, 7); render(); };
  if ($("#fDayX")) $("#fDayX").onclick = () => { F.vday = ""; render(); };
  if (admin) $("#fSales").onchange = (e) => { F.sales = e.target.value; render(); };
  let t; $("#fQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; render(); const i = $("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); };
  v.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { F.status = b.dataset.st; render(); });
  if ($("#csv")) $("#csv").onclick = () => exportCSV(list, `زيارات-${F.month}`);
  bindCards(v);
}
function visitsTable(list, admin, dup) {
  return `<div class="table-wrap"><table class="t vt"><thead><tr><th>العميل</th><th>التاريخ</th><th>المشروع</th><th>وصل لحد</th><th>الخطوة الجاية</th>${admin ? "<th>السيلز</th>" : ""}${seesMoney() ? "<th>القيمة</th>" : ""}<th></th></tr></thead>
    <tbody>${list.map((x) => { const st = stageOf(x); return `<tr data-edit="${x.id}">
      <td><b>${esc(x.clientName)}</b>${dup.has(digits(x.phone)) ? ' <span class="badge red">مكرر</span>' : ""}<div class="muted small" dir="ltr" style="text-align:right">${esc(x.phone)}</div></td>
      <td>${fmtDate(x.date)}</td><td>${esc(x.project || "—")}</td><td>${stageBadge(st)}</td>
      <td>${x.contracted ? `<span class="muted">${fmtDate(x.contractDate)}</span>` : x.noFollow ? '<span class="badge closed">مقفول</span>' : isDue(x) ? `<span class="badge red">${fmtDate(x.followUp)}</span>` : x.followUp && !x.followDone ? fmtDate(x.followUp) : "—"}</td>
      ${admin ? `<td>${esc(x.salesName || "")}</td>` : ""}${seesMoney() ? `<td>${+x.price ? money(x.price) : "—"}</td>` : ""}
      <td class="row-acts"><a class="btn sm ghost" href="tel:${esc(digits(x.phone))}" data-stop aria-label="اتصال">${ICON.phone}</a><button class="btn sm green" data-wa="${x.id}" data-stop aria-label="واتساب">${ICON.wa}</button></td></tr>`; }).join("")}</tbody></table></div>`;
}

// ============================ فورم الزيارة ============================
function pageForm(id) {
  const v = $("#view");
  const ex = id ? S.visits.find((x) => x.id === id) : null;
  if (id && !ex) { v.innerHTML = emptyBox("الزيارة دي مش موجودة"); return; }
  const readOnly = ex && !isAdmin() && ex.salesId !== S.user.uid && !can("editVisits");
  const st = settings();
  const d = ex || { date: today(), source: "" };
  const admin = isAdmin();
  const salesOpts = S.users.filter((u) => u.active);
  const curIdx = STAGES.indexOf(stageOf(d));
  v.innerHTML = `
    <form class="form-wrap" id="vf" autocomplete="off">
      <div class="panel">
        <h3>العميل</h3>
        ${admin ? `<div class="field"><label>السيلز المسؤول</label><select class="input" id="salesId">${salesOpts.map((u) => `<option value="${u.id}" ${(ex ? ex.salesId : S.user.uid) === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></div>` : ""}
        <div class="grid2">
          <div class="field"><label>اسم العميل <span class="req">*</span></label><input class="input" id="clientName" value="${esc(d.clientName || "")}" required></div>
          <div class="field"><label>رقم التليفون <span class="req">*</span></label><input class="input ltr" id="phone" inputmode="tel" value="${esc(d.phone || "")}" required placeholder="01xxxxxxxxx"></div>
          <div class="field"><label>المشروع</label><input class="input" id="project" list="dlP" value="${esc(d.project || "")}"><datalist id="dlP">${st.projects.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
          <div class="field"><label>تاريخ الزيارة <span class="req">*</span></label><input type="date" class="input" id="date" value="${esc(d.date)}" required></div>
          <div class="field"><label>المنطقة</label><input class="input" id="area" list="dlA" value="${esc(d.area || "")}"><datalist id="dlA">${st.areas.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div>
        </div>
        <div class="field" style="margin:0"><label>جه منين؟</label><div class="chips" id="srcChips">${st.sources.map((s) => `<button type="button" class="chip ${d.source === s ? "on" : ""}" data-src="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>
        <p id="dupWarn" class="badge red hidden" style="display:block;margin-top:12px;padding:8px 12px"></p>
      </div>
      <div class="panel">
        <h3>العميل وصل لحد فين؟</h3>
        <div class="ladder" id="ladder">${STAGES.map((s, i) => `<button type="button" data-stage="${i}" style="--c:var(--s${i})" class="${i === curIdx ? "on" : i < curIdx ? "past" : ""}"><i></i>${STAGE_SHORT[s]}</button>`).join("")}</div>
        <div id="boxDeal" class="sub-box" style="margin:14px 0 0">
          <div class="grid2">
            <div class="field"><label>الوحدة</label><input class="input" id="unit" value="${esc(d.unit || "")}" placeholder="مثلاً: شقة 3 غرف - B12"></div>
            <div class="field"><label>قيمة الوحدة (ج.م)</label><input class="input ltr" id="price" type="number" min="0" inputmode="numeric" value="${esc(d.price || "")}" placeholder="0"></div>
            <div class="field" id="boxDep"><label>مبلغ الحجز (ج.م)</label><input class="input ltr" id="deposit" type="number" min="0" inputmode="numeric" value="${esc(d.deposit || "")}" placeholder="0"></div>
            <div class="field" id="boxExp"><label>ميعاد التعاقد المتوقع</label><input type="date" class="input" id="expectedContract" value="${esc(d.expectedContract || "")}"></div>
            <div class="field" id="boxCDate"><label>تاريخ التعاقد</label><input type="date" class="input" id="contractDate" value="${esc(d.contractDate || "")}"></div>
          </div>
        </div>
      </div>
      <div class="panel" id="boxNext">
        <h3>الخطوة الجاية</h3>
        <div class="next-btns" id="nextBtns">
          <button type="button" data-nx="1">بكرة</button><button type="button" data-nx="3">بعد 3 أيام</button><button type="button" data-nx="7">الأسبوع الجاي</button>
          <button type="button" data-nx="pick">تاريخ تاني</button><button type="button" data-nx="no" class="nx-no">مش هتابعه</button>
        </div>
        <div id="boxDate" style="margin-top:10px"><label class="muted small">ميعاد المتابعة</label><input type="date" class="input" id="followUp" value="${esc(d.followUp || "")}"></div>
        <p id="boxNoFollow" class="muted small" style="margin:10px 0 0">العميل هيتقفل: زيارته محسوبة، بس مش هيظهر في المتابعات. اختار السبب تحت.</p>
        <div id="boxLost" style="margin-top:14px"><label class="fl" id="lostLbl">ليه ماحجزش؟</label>
          <div class="chips" id="lostChips">${st.lossReasons.map((s) => `<button type="button" class="chip ${d.lostReason === s ? "on" : ""}" data-lost="${esc(s)}">${esc(s)}</button>`).join("")}</div>
          <p class="muted small" id="leadHint" style="margin:10px 0 0">الميزانية مش مناسبة؟ ضيفه لـ <a href="#leads">«عملاء مستنيين عرض»</a> عشان ترجعله لما ينزل مشروع يناسبه.</p></div>
      </div>
      <div class="panel"><div class="field" style="margin:0"><label>ملاحظات</label><textarea class="input" id="notes" placeholder="العميل عايز إيه؟ اتفقتوا على إيه؟">${esc(d.notes || "")}</textarea></div></div>
      ${readOnly ? '<p class="badge" style="display:block;text-align:center;padding:10px">عرض بس — مش مسموح لك تعدّل زيارات غيرك</p>' : `<div class="form-actions"><button class="btn ghost" type="button" onclick="history.back()">رجوع</button><button class="btn primary lg" type="submit" id="saveBtn">${ex ? "حفظ التعديل" : "حفظ الزيارة"}</button></div>`}
      ${ex && (admin || can("deleteVisits")) ? `<button class="btn red block" type="button" id="delBtn" style="margin-top:10px">مسح الزيارة</button>` : ""}
    </form>`;
  const vals = { stage: curIdx, follow: !d.noFollow, source: d.source || "", lostReason: d.lostReason || "", office: !!d.officeMeeting };
  const syncBoxes = () => {
    const contracted = vals.stage === 4, booked = vals.stage >= 3;
    v.querySelectorAll("#ladder button").forEach((b) => { const i = +b.dataset.stage; b.className = i === vals.stage ? "on" : i < vals.stage ? "past" : ""; });
    $("#boxNext").classList.toggle("hidden", contracted);
    $("#boxDate").classList.toggle("hidden", !vals.follow);
    $("#boxNoFollow").classList.toggle("hidden", vals.follow);
    $("#nextBtns").querySelector(".nx-no").classList.toggle("on", !vals.follow);
    $("#lostLbl").textContent = vals.follow ? "ليه ماحجزش؟" : "ليه مش هتتابعه؟";
    $("#boxLost").classList.toggle("hidden", booked && vals.follow);
    $("#boxDeal").classList.toggle("hidden", !booked);
    $("#boxCDate").classList.toggle("hidden", !contracted);
    $("#boxExp").classList.toggle("hidden", contracted);
    if (booked && !contracted && !$("#expectedContract").value) $("#expectedContract").value = addDays(14);
    if (contracted && !$("#contractDate").value) $("#contractDate").value = today();
  };
  v.querySelectorAll("#ladder button").forEach((b) => b.onclick = () => { vals.stage = +b.dataset.stage; if (vals.stage === 1) vals.office = true; syncBoxes(); });
  v.querySelectorAll("[data-nx]").forEach((b) => b.onclick = () => {
    const n = b.dataset.nx;
    if (n === "no") vals.follow = false;
    else { vals.follow = true; if (n === "pick") setTimeout(() => $("#followUp").showPicker?.(), 50); else $("#followUp").value = addDays(+n); }
    v.querySelectorAll("[data-nx]").forEach((x) => x.classList.toggle("on", x === b));
    syncBoxes();
  });
  syncBoxes();
  v.querySelectorAll("[data-lost]").forEach((b) => b.onclick = () => { vals.lostReason = vals.lostReason === b.dataset.lost ? "" : b.dataset.lost; v.querySelectorAll("[data-lost]").forEach((x) => x.classList.toggle("on", x.dataset.lost === vals.lostReason)); });
  v.querySelectorAll("[data-src]").forEach((b) => b.onclick = () => { vals.source = vals.source === b.dataset.src ? "" : b.dataset.src; v.querySelectorAll("[data-src]").forEach((x) => x.classList.toggle("on", x.dataset.src === vals.source)); });
  $("#phone").addEventListener("blur", () => {
    const p = digits($("#phone").value); const w = $("#dupWarn");
    const other = p && S.visits.find((x) => digits(x.phone) === p && x.id !== id);
    if (other) { w.textContent = `الرقم ده متسجل قبل كده: ${other.clientName} (${fmtDate(other.date)}${other.salesName ? " • " + other.salesName : ""})`; w.classList.remove("hidden"); } else w.classList.add("hidden");
  });
  if (readOnly) v.querySelectorAll("#vf input, #vf textarea, #vf select, #vf button:not([onclick])").forEach((el) => (el.disabled = true));
  $("#vf").onsubmit = async (e) => {
    e.preventDefault();
    if (readOnly) return;
    const phone = $("#phone").value.trim();
    if (digits(phone).length < 8) { toast("رقم التليفون ناقص", true); return; }
    const salesId = admin ? $("#salesId").value : (ex ? ex.salesId : S.user.uid);
    const salesUser = admin ? S.users.find((u) => u.id === salesId) : (ex && ex.salesId !== S.user.uid ? S.users.find((u) => u.id === ex.salesId) : S.me);
    const salesName = salesUser?.name || ex?.salesName || "";
    const leaderId = admin ? (salesUser?.leaderId || "") : (ex ? ex.leaderId || "" : myLeaderId());
    const i = vals.stage;
    const booked = i >= 3, contracted = i === 4;
    const data = {
      date: $("#date").value, clientName: $("#clientName").value.trim(), phone,
      project: $("#project").value.trim(), area: $("#area").value.trim(), source: vals.source,
      officeMeeting: i === 1 || (i > 1 && vals.office), siteVisit: i >= 2, booked, contracted,
      followUp: vals.follow && !contracted ? $("#followUp").value : "", notes: $("#notes").value.trim(), updatedAt: serverTimestamp(),
      lostReason: booked && vals.follow ? "" : vals.lostReason,
      noFollow: !vals.follow && !contracted,
      unit: booked ? $("#unit").value.trim() : "",
      price: booked ? Math.max(0, +$("#price").value || 0) : 0,
      contractDate: contracted ? ($("#contractDate").value || today()) : "",
      deposit: booked ? Math.max(0, +$("#deposit").value || 0) : 0,
      expectedContract: booked && !contracted ? $("#expectedContract").value : "",
    };
    if (ex && ex.followUp !== data.followUp) data.followDone = false;
    const btn = $("#saveBtn"); btn.disabled = true;
    try {
      if (ex) {
        if (admin) { data.salesId = salesId; data.salesName = salesName; data.leaderId = leaderId; }
        await updateDoc(doc(db, "visits", ex.id), data);
        toast("اتحفظ التعديل");
      } else {
        await addDoc(collection(db, "visits"), {
          ...data, salesId, salesName, originalSalesId: salesId, originalSalesName: salesName, leaderId,
          followDone: false, lastMsgAt: "", createdBy: S.user.uid, createdAt: serverTimestamp(), createdAtMs: Date.now(),
        });
        toast("اتسجلت الزيارة");
      }
      $("#view").dataset.dirty = "";
      location.hash = seesTeam() ? "#all" : "#visits";
    } catch (err) { console.error(err); toast(errMsg(err), true); btn.disabled = false; }
  };
  if ($("#delBtn")) $("#delBtn").onclick = async () => {
    if (!confirm(`متأكد إنك عايز تمسح زيارة ${ex.clientName}؟ مش هينفع ترجعها.`)) return;
    try { await deleteDoc(doc(db, "visits", ex.id)); toast("اتمسحت"); $("#view").dataset.dirty = ""; location.hash = seesTeam() ? "#all" : "#visits"; } catch (err) { toast(errMsg(err), true); }
  };
}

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
    office: list.filter((v) => v.officeMeeting).length,
    site: list.filter((v) => v.siteVisit).length,
    booked: list.filter((v) => v.booked).length,
    contracted: list.filter((v) => v.contracted).length,
  };
}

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

function printTable(list, admin) {
  const yn = (b) => (b ? "✓" : "—");
  const tot = stats(list);
  return `<table class="t pt">
    <thead><tr><th>#</th><th>التاريخ</th><th>العميل</th><th>التليفون</th><th>المشروع</th><th>المنطقة</th><th>المصدر</th>
      <th>مقابلة شركة</th><th>نزل الموقع</th><th>حجز</th><th>تعاقد</th><th>القيمة</th><th>المتابعة</th>${admin ? "<th>السيلز</th>" : ""}<th>ملاحظات / سبب عدم الحجز</th></tr></thead>
    <tbody>${list.map((v, i) => `<tr><td>${i + 1}</td><td>${fmtDate(v.date)}</td><td>${esc(v.clientName)}</td><td dir="ltr">${esc(v.phone)}</td>
      <td>${esc(v.project)}</td><td>${esc(v.area)}</td><td>${esc(v.source)}</td><td>${yn(v.officeMeeting)}</td><td>${yn(v.siteVisit)}</td><td>${yn(v.booked)}</td><td>${yn(v.contracted)}</td>
      <td>${+v.price && seesMoney() ? money(v.price) : ""}</td><td>${fmtDate(v.followUp)}</td>${admin ? `<td>${esc(v.salesName)}</td>` : ""}
      <td class="wrap">${esc([!v.booked && v.lostReason ? "ماحجزش: " + v.lostReason : "", v.notes].filter(Boolean).join(" • "))}</td></tr>`).join("")}
      <tr class="total"><td colspan="7">الإجمالي: ${tot.visits} زيارة</td><td>${tot.office}</td><td>${tot.site}</td><td>${tot.booked}</td><td>${tot.contracted}</td><td colspan="${admin ? 4 : 3}"></td></tr>
    </tbody></table>`;
}

function duplicatePhones() {
  const by = {};
  S.visits.forEach((x) => { const p = digits(x.phone); if (!p) return; (by[p] ||= new Set()).add(x.originalSalesId || x.salesId); });
  return new Set(Object.keys(by).filter((p) => by[p].size > 1));
}

// ============================ الرسايل ============================
function clientsForMessages() {
  // عميل واحد لكل رقم (آخر حالة ليه)
  const by = {};
  S.visits.forEach((v) => {
    const p = digits(v.phone); if (!p) return;
    const c = by[p] ||= { phone: v.phone, p, name: v.clientName, project: v.project, area: v.area, salesId: v.salesId, salesName: v.salesName, stage: "visit", lastMsgAt: "", ids: [], date: v.date };
    c.ids.push(v.id);
    const rank = { visit: 0, office: 1, site: 2, booked: 3, contracted: 4 };
    const st = stageOf(v);
    if (rank[st] >= rank[c.stage]) { c.stage = st; c.project = v.project || c.project; }
    if ((v.date || "") >= (c.date || "")) { c.date = v.date; c.name = v.clientName; c.salesId = v.salesId; c.salesName = v.salesName; c.noFollow = !!v.noFollow && !v.contracted; }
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
  const needs = (c) => !c.noFollow && (!c.lastMsgAt || daysBetween(c.lastMsgAt, today()) >= (+st.remindDays || 30));
  const tabs = [
    ["due", "محتاجين تواصل", all.filter(needs)],
    ["visited", "زيارة / مقابلة / نزلوا الموقع", all.filter((c) => ["visit", "office", "site"].includes(c.stage))],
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
        <div class="top-line"><div class="name">${esc(c.name)}</div><span class="badge ${STAGE_CLASS[c.stage] || ""}">${STAGE_LABEL[c.stage]}</span></div>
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


// ============================ لوحة المتابعة (المدير والتيم ليدر) ============================
function pageAdmin(v) {
  const F = S.filters; if (!F.month || F.month === "all") F.month = thisMonth();
  const m = F.month;
  const monthList = S.visits.filter((x) => inMonth(x.date, m));
  const people = workers().filter((u) => u.active || S.visits.some((x) => x.originalSalesId === u.id && inMonth(x.date, m)));
  const rows = people.map((u) => {
    const k = kpiFor(u, m); const md = monthDaily(u.id, m);
    return { u, ...periodStats(S.visits, m, (x) => (x.originalSalesId || x.salesId) === u.id), due: S.visits.filter((x) => x.salesId === u.id && isDue(x)).length, k, md, score: overallScore(k, md) };
  }).sort((a, b) => b.score - a.score || b.contracted - a.contracted);
  const tot = periodStats(S.visits, m);
  const dueAll = S.visits.filter(isDue).length;
  const active = people.filter((u) => u.active);
  const todayRows = active.map((u) => ({ u, r: dailyOf(u.id, today()) }));
  const sentM = todayRows.filter((x) => x.r?.morning).length, sentE = todayRows.filter((x) => x.r?.evening).length;
  const off = settings().weekend.includes(new Date().getDay());
  const openTasks = S.tasks.filter((t) => t.status !== "done" && t.createdBy === S.user.uid);
  const lateTasks = openTasks.filter((t) => t.due && t.due < today());
  const lost = {}; monthList.filter((x) => !x.booked && !x.contracted && (x.lostReason || x.noFollow)).forEach((x) => { const k = x.lostReason || "مش متحدد"; lost[k] = (lost[k] || 0) + 1; });
  const lostArr = Object.entries(lost).sort((a, b) => b[1] - a[1]);
  const lostTotal = lostArr.reduce((s, x) => s + x[1], 0);
  const dups = [...duplicatePhones()].map((p) => S.visits.filter((x) => digits(x.phone) === p));
  // اتجاه آخر 6 شهور
  const months = []; { const d = new Date(m + "-15"); for (let i = 5; i >= 0; i--) { const x = new Date(d); x.setMonth(d.getMonth() - i); months.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`); } }
  const trend = months.map((mm) => ({ mm, ...periodStats(S.visits, mm) }));
  const tmax = Math.max(1, ...trend.map((t) => t.visits));
  const comm = seesMoney();
  const alerts = [];
  if (!off) { const missM = todayRows.filter((x) => !x.r?.morning); if (missM.length) alerts.push(["red", missM.length, `مابعتوش تقرير الصبح: ${missM.map((x) => esc(x.u.name)).join("، ")}`, "#daily"]); }
  if (dueAll) alerts.push(["amber", dueAll, "متابعات متأخرة عند الفريق", "#all", "due"]);
  if (lateTasks.length) alerts.push(["red", lateTasks.length, "تاسكات عدّى ميعادها ولسه ماخلصتش", "#tasks"]);
  const lateBooks = S.visits.filter(bookingLate).length;
  if (lateBooks) alerts.push(["red", lateBooks, "حجوزات عدّى ميعاد تعاقدها", "#followups"]);
  if (dups.length) alerts.push(["amber", dups.length, "عملاء متسجلين عند أكتر من سيلز", "#dups"]);
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">تقرير السيلز — ${monthLabel(m)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="now-line"><b id="liveDay">${dayName(today())} ${fmtDate(today())}</b><span id="liveClock">${clockNow()}</span></div>
    <div class="toolbar no-print">${monthSelect("aMonth", m)}<span style="flex:1"></span>
      ${canPrint() ? `<button class="btn sm ghost" id="csv">${ICON.dl}Excel</button><button class="btn sm ghost" onclick="window.print()">${ICON.print}طباعة</button>` : ""}
      ${can("tasks") ? `<button class="btn sm primary" id="newTask">${ICON.task}تاسك جديد</button>` : ""}</div>
    ${isAdmin() && backupDue() ? `<div class="panel backup-card no-print"><div><b>وقت النسخة الاحتياطية</b><div class="small muted">${settings().lastBackupAt ? `آخر نسخة كانت ${fmtDate(settings().lastBackupAt)}` : "لسه ماخدتش أي نسخة"}. خد نسخة Excel واحتفظ بيها عندك.</div></div><button class="btn primary sm" id="bkBtn">${ICON.dl}خد نسخة</button></div>` : ""}
    <div class="metrics">
      <div class="metric go-m" data-go="all" data-month="${m}"><div class="n">${tot.visits}</div><div class="l">زيارة الشهر ده</div></div>
      <div class="metric go-m" data-go="contracted" data-month="${m}"><div class="n">${tot.contracted}</div><div class="l">تعاقد</div></div>
      ${comm ? `<div class="metric money"><div class="n">${money(tot.sales)}</div><div class="l">قيمة المبيعات</div></div>` : ""}
      <div class="metric go-m" data-go="due" data-month="all"><div class="n ${dueAll ? "red-t" : ""}">${dueAll}</div><div class="l">متابعة متأخرة</div></div>
      <div class="metric" onclick="location.hash='#daily'" style="cursor:pointer"><div class="n">${off ? "—" : `${sentM}/${active.length}`}</div><div class="l">تقرير الصبح النهارده</div></div>
      <div class="metric" onclick="location.hash='#tasks'" style="cursor:pointer"><div class="n">${openTasks.length}</div><div class="l">تاسك مفتوح</div></div>
    </div>
    <div class="panel"><div class="panel-head"><h3>من الزيارة للتعاقد — ${monthLabel(m)}</h3><span class="muted small">دوس على أي رقم يفتحلك العملاء</span></div>${funnel(tot, { month: m })}</div>
    <div class="grid-2">
      <div class="panel"><div class="panel-head"><h3>ترتيب الفريق</h3><span class="muted small">الدرجة = الزيارات والحجوزات والتعاقدات والإعلانات + تخليص المتابعات والمتأخر</span></div>
        <div class="table-wrap flat"><table class="t lb">
          <thead><tr><th>السيلز</th><th>زيارات</th><th>حجز</th><th>تعاقد</th><th>التارجت</th><th>المتابعات</th><th>الدرجة</th></tr></thead>
          <tbody>${rows.map((r, i) => `<tr>
            <td><span class="rank ${i === 0 && r.score ? "r1" : ""}">${i + 1}</span>${can("kpi") ? `<a href="#statement/${r.u.id}" class="plain">${esc(r.u.name)}</a>` : esc(r.u.name)}${r.u.active ? "" : ' <span class="badge red">متوقف</span>'}</td>
            <td class="go" data-go="all" data-month="${m}" data-sales="${r.u.id}">${r.visits}</td>
            <td class="go" data-go="booked" data-month="${m}" data-sales="${r.u.id}">${r.booked}</td>
            <td class="go" data-go="contracted" data-month="${m}" data-sales="${r.u.id}">${r.contracted}</td>
            <td>${r.k.total ? `${r.k.hits}/${r.k.total}` : "—"}</td><td>${r.md.avg}%</td>
            <td>${gradeBadge(r.score, true)}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">لسه مفيش حسابات. ضيفهم من «الحسابات»</td></tr>`}
          </tbody></table></div></div>
      <div>
        <div class="panel"><div class="panel-head"><h3>النهارده</h3><button class="btn sm ghost" onclick="location.hash='#daily'">التفاصيل</button></div>
          ${off ? '<p class="muted" style="margin:0">النهارده إجازة.</p>' : `<div class="status-list">${todayRows.map(({ u, r }) => { const sc = dayScore(r, today()); return `<div class="it"><span class="dot ${r?.evening ? "ok" : r?.morning ? "half" : "no"}"></span><b>${esc(u.name)}</b>
            <span class="muted small">${r?.evening ? "خلّص اليوم • " + sc.s + "%" : r?.morning ? `الصبح ${fmtTime(tsDate(r.morning.at))} • ${r.morning.visits || 0} زيارة` : "مابعتش"}</span></div>`; }).join("") || '<p class="muted">مفيش حد</p>'}</div>
          <p class="muted small" style="margin:8px 0 0">الصبح: ${sentM} من ${active.length} • آخر اليوم: ${sentE} من ${active.length}</p>`}</div>
        <div class="panel alerts"><h3>محتاج انتباهك</h3>${alerts.length ? alerts.map(([c, n, t, h, st]) => `<div class="al ${c}" data-ah="${h}" ${st ? `data-ast="${st}"` : ""}><b>${n}</b><span>${t}</span></div>`).join("") : '<p class="muted" style="margin:0">كله تمام.</p>'}</div>
      </div>
    </div>
    <div class="grid-2">
      <div class="panel"><div class="panel-head"><h3>آخر 6 شهور</h3><div class="legend" style="margin:0"><span><i style="background:var(--s1)"></i>زيارات</span><span><i style="background:var(--brand)"></i>تعاقدات</span></div></div>
        <div class="chart">${trend.map((t) => `<div class="col"><div class="bars"><i style="height:${Math.round((t.visits / tmax) * 100)}%"><span>${t.visits}</span></i><i class="c" style="height:${Math.round((t.contracted / tmax) * 100)}%"><span>${t.contracted || ""}</span></i></div><div class="lbl">${AR_MONTHS[+t.mm.slice(5) - 1]}</div></div>`).join("")}</div></div>
      <div class="panel"><h3>ليه العملاء ماحجزوش؟</h3>
        ${lostArr.length ? lostArr.slice(0, 7).map(([k, n]) => `<div class="tbar"><div class="tbar-top"><b>${esc(k)}</b><span>${n} <b>${pct(n, lostTotal)}%</b></span></div>
          <div class="tbar-track"><div class="tbar-fill lost" style="width:${pct(n, lostTotal)}%"></div></div></div>`).join("") : '<p class="muted" style="margin:0">مفيش أسباب متسجلة في الشهر ده.</p>'}</div>
    </div>
    ${dups.length ? `<div class="panel no-print" id="dups"><h3>عملاء متسجلين عند أكتر من سيلز (${dups.length})</h3><div class="status-list">${dups.map((g) => `<div class="it"><b>${esc(g[0].clientName)} <span class="muted small" dir="ltr">${esc(g[0].phone)}</span></b><span class="muted small">${g.map((x) => `${esc(x.originalSalesName || x.salesName)} (${fmtDate(x.date)})`).join(" ، ")}</span></div>`).join("")}</div></div>` : ""}
    ${isAdmin() ? `<div class="row no-print"><button class="btn ghost" id="bk2">${ICON.dl}نسخة احتياطية كاملة (Excel)</button></div>` : ""}`;
  $("#aMonth").onchange = (e) => { F.month = e.target.value; render(); };
  if ($("#bkBtn")) $("#bkBtn").onclick = doBackup;
  if ($("#bk2")) $("#bk2").onclick = doBackup;
  if ($("#newTask")) $("#newTask").onclick = () => taskModal();
  if ($("#csv")) $("#csv").onclick = () => exportCSV(monthList, `تقرير-${m}`);
  v.querySelectorAll("[data-ah]").forEach((a) => a.onclick = () => {
    const h = a.dataset.ah;
    if (h === "#dups") return $("#dups").scrollIntoView({ behavior: "smooth" });
    if (a.dataset.ast) { S.filters.status = a.dataset.ast; S.filters.month = "all"; S.filters.sales = "all"; }
    location.hash = h;
  });
}

function exportCSV(list, name) {
  const H = ["تاريخ الزيارة", "اسم العميل", "رقم التليفون", "المشروع", "المنطقة", "مصدر العميل", "مقابلة في الشركة", "نزل الموقع", "حجز", "تعاقد", "تاريخ التعاقد", "الوحدة", "القيمة", "سبب عدم الحجز", "ميعاد المتابعة", "ملاحظات", "السيلز الحالي", "السيلز اللي جابه"];
  const yn = (b) => (b ? "نعم" : "لا");
  const rows = list.map((v) => [fmtDate(v.date), v.clientName, "\u200E" + (v.phone || ""), v.project, v.area, v.source, yn(v.officeMeeting), yn(v.siteVisit), yn(v.booked), yn(v.contracted), fmtDate(v.contractDate), v.unit, seesMoney() ? +v.price || "" : "", v.booked ? "" : v.lostReason, fmtDate(v.followUp), v.notes, v.salesName, v.originalSalesName]);
  const csv = [H, ...rows].map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `${name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}


// ============================ الحسابات ============================
function pageTeam(v) {
  const count = (id) => S.visits.filter((x) => x.salesId === id).length;
  const made = (id) => S.visits.filter((x) => x.originalSalesId === id).length;
  const F = S.filters; F.teamQ = F.teamQ || "";
  const groups = Object.keys(ROLE_LABEL).map((r) => [r, S.users.filter((u) => u.role === r)]).filter((g) => g[1].length);
  const unknown = S.users.filter((u) => !ROLE_LABEL[u.role]);
  if (unknown.length) groups.push(["sales", unknown]);
  const card = (u) => `
      <div class="ucard ${u.active ? "" : "off"}">
        <div class="uhead"><div class="avatar">${esc(initials(u.name))}</div>
          <div class="uinfo"><b>${esc(u.name)}</b><span dir="ltr">${esc(u.email)}</span></div>
          <span class="badge ${u.active ? "green" : "red"}">${u.active ? "شغال" : "متوقف"}</span></div>
        <div class="umeta">
          ${u.role !== "admin" ? `<span>يشوف: <b>${SCOPES[permsOf(u).scope]}</b></span>` : "<span>كل الصلاحيات</span>"}
          ${u.leaderId ? `<span>تبع: <b>${esc(userName(u.leaderId))}</b></span>` : ""}
          ${u.role !== "admin" && permsOf(u).scope === "team" ? `<span>فريقه: <b>${S.users.filter((x) => x.leaderId === u.id).length}</b></span>` : ""}
          <span>عملاء معاه: <b>${count(u.id)}</b></span><span>زيارات جابها: <b>${made(u.id)}</b></span>
        </div>
        ${u.id !== S.user.uid ? `<div class="acts">
          <button class="btn sm ghost" data-role="${u.id}">الصلاحيات</button>
          <button class="btn sm ghost" data-tgt="${u.id}">التارجت</button>
          <button class="btn sm ghost" data-ren="${u.id}">البيانات</button>
          ${u.role !== "admin" ? `<button class="btn sm ghost" onclick="location.hash='#statement/${u.id}'">الأداء</button>` : ""}
          ${count(u.id) ? `<button class="btn sm ghost" data-move="${u.id}">نقل عملاؤه</button>` : ""}
          <button class="btn sm ghost" data-reset="${esc(u.email)}">رابط الباسورد</button>
          <button class="btn sm ${u.active ? "red" : "wine"}" data-act="${u.id}">${u.active ? "إيقاف" : "تشغيل"}</button>
          <button class="btn sm red" data-del="${u.id}">حذف</button>
        </div>` : `<div class="acts"><button class="btn sm ghost" data-ren="${u.id}">تعديل بياناتي</button></div>`}
      </div>`;
  v.innerHTML = `
    <div class="toolbar"><span class="muted">${S.users.length} حساب • ${S.users.filter((u) => u.active).length} شغال</span><span style="flex:1"></span><button class="btn primary" id="addU">${ICON.plus}إضافة حساب</button></div>
    ${groups.map(([r, list]) => `<h3 class="group-h">${ROLE_LABEL[r]} <span class="muted">(${list.length})</span></h3><div class="ugrid">${list.map(card).join("")}</div>`).join("")}
    <div class="panel" style="margin-top:14px"><h3>لما حد يمشي</h3>
      <p class="muted" style="margin:0">١) دوس <b>«نقل عملاؤه»</b> واختار السيلز الجديد، فكل العملاء والمتابعات تروح له.<br>٢) دوس <b>«إيقاف»</b> فمايقدرش يدخل تاني، وشغله القديم يفضل محسوب باسمه.<br>«حذف» بيشيل الحساب من النظام خالص، بس زياراته وتقاريره بتفضل محفوظة.</p></div>`;
  $("#addU").onclick = addUserModal;
  v.querySelectorAll("[data-role]").forEach((b) => b.onclick = () => roleModal(S.users.find((x) => x.id === b.dataset.role)));
  v.querySelectorAll("[data-act]").forEach((b) => b.onclick = async () => {
    const u = S.users.find((x) => x.id === b.dataset.act);
    if (!confirm(u.active ? `إيقاف حساب ${u.name}؟ مش هيقدر يدخل، وشغله هيفضل محفوظ.` : `تشغيل حساب ${u.name} تاني؟`)) return;
    try { await updateDoc(doc(db, "users", u.id), { active: !u.active }); toast(u.active ? "اتوقف الحساب" : "الحساب اشتغل"); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => deleteUserModal(S.users.find((x) => x.id === b.dataset.del)));
  v.querySelectorAll("[data-move]").forEach((b) => b.onclick = () => moveModal(b.dataset.move));
  v.querySelectorAll("[data-tgt]").forEach((b) => b.onclick = () => {
    const u = S.users.find((x) => x.id === b.dataset.tgt);
    openModal(`<h3>تارجت ${esc(u.name)} الشهري</h3>
      <p class="muted small" style="margin-top:0">سيب الخانة فاضية عشان ياخد <b>التارجت العام</b> اللي في الإعدادات (مكتوب جوه الخانة). اكتب رقم لو عايزه يبقى ليه تارجت مختلف.</p>
      <div class="grid2">${activeKpis().map((k) => `<div class="field"><label>${k.label}</label><input class="input ltr" id="tg_${k.key}" type="number" min="0" inputmode="numeric" value="${esc(+u[k.target] || "")}" placeholder="${+settings().kpiTargets[k.key]?.target || 0}"></div>`).join("")}</div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="tgOk">حفظ</button></div>`);
    $("#tgOk").onclick = async () => {
      try { await updateDoc(doc(db, "users", u.id), Object.fromEntries(activeKpis().map((k) => [k.target, +$("#tg_" + k.key).value || 0]))); closeModal(); toast("اتحفظ التارجت"); }
      catch (e) { toast(errMsg(e), true); }
    };
  });
  v.querySelectorAll("[data-reset]").forEach((b) => b.onclick = async () => {
    try { await sendPasswordResetEmail(auth, b.dataset.reset); toast("اتبعت إيميل تغيير الباسورد"); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-ren]").forEach((b) => b.onclick = () => {
    const u = S.users.find((x) => x.id === b.dataset.ren);
    openModal(`<h3>تعديل البيانات</h3>
      <div class="field"><label>الاسم</label><input class="input" id="rn" value="${esc(u.name)}"></div>
      <div class="field"><label>الموبايل</label><input class="input ltr" id="rp" value="${esc(u.phone || "")}"></div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="rok">حفظ</button></div>`);
    $("#rok").onclick = async () => {
      const name = $("#rn").value.trim(); if (!name) return;
      try {
        await updateDoc(doc(db, "users", u.id), { name, phone: $("#rp").value.trim() });
        const mine = S.visits.filter((x) => x.salesId === u.id || x.originalSalesId === u.id);
        for (let i = 0; i < mine.length; i += 400) {
          const batch = writeBatch(db);
          mine.slice(i, i + 400).forEach((x) => { const up = {}; if (x.salesId === u.id) up.salesName = name; if (x.originalSalesId === u.id) up.originalSalesName = name; batch.update(doc(db, "visits", x.id), up); });
          await batch.commit();
        }
        if (u.id === S.user.uid) { S.me.name = name; paintMe(); }
        closeModal(); toast("اتحفظ"); render();
      } catch (e) { toast(errMsg(e), true); }
    };
  });
}
function deleteUserModal(u) {
  const n = S.visits.filter((x) => x.salesId === u.id).length;
  const team = S.users.filter((x) => x.leaderId === u.id);
  openModal(`<h3>حذف حساب ${esc(u.name)}</h3>
    ${n ? `<p class="badge red" style="display:block;padding:10px">معاه ${n} عميل لسه. انقلهم لسيلز تاني الأول من «نقل عملاؤه».</p>` : ""}
    ${team.length ? `<p class="badge amber" style="display:block;padding:10px">فيه ${team.length} حساب تبعه. هيتحولوا يبقوا تبع المدير على طول.</p>` : ""}
    <p class="muted">الحساب هيتشال ومش هيقدر يدخل تاني. <b>زياراته وتقاريره القديمة هتفضل محفوظة ومحسوبة باسمه.</b> لو ممكن يرجع تاني، الأحسن تعمله «إيقاف» بدل الحذف.</p>
    <div class="field"><label>اكتب كلمة <b>حذف</b> عشان تأكد</label><input class="input" id="delConf"></div>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn red" id="delOk" ${n ? "disabled" : ""}>حذف الحساب</button></div>`);
  $("#delOk").onclick = async () => {
    if ($("#delConf").value.trim() !== "حذف") { toast("اكتب كلمة «حذف» الأول", true); return; }
    const btn = $("#delOk"); btn.disabled = true;
    try {
      const batch = writeBatch(db);
      team.forEach((x) => batch.update(doc(db, "users", x.id), { leaderId: "" }));
      batch.delete(doc(db, "users", u.id));
      await batch.commit();
      closeModal(); toast(`اتحذف حساب ${u.name}`);
    } catch (e) { console.error(e); toast(errMsg(e), true); btn.disabled = false; }
  };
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
  setTimeout(loadPushStatus, 0);
  const st = settings();
  const lines = (a) => esc((a || []).join("\n"));
  v.innerHTML = `
    <div class="page-title"><h2>الإعدادات</h2><button class="btn sm ghost" onclick="history.back()">رجوع</button></div>
    <div class="card" id="pushStatus"><h3>${ICON.bell} حالة التنبيهات</h3><p class="muted" style="margin:0">بيحمّل...</p></div>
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
    <div class="card"><h3>🎯 التارجت الشهري والبونص</h3>
      <p class="muted small" style="margin-top:0"><b>المطلوب:</b> أقل رقم لازم كل سيلز يعمله في الشهر (اكتب 0 لو البند مش مطلوب). <b>لو وصل لـ</b> الرقم ده أو أكتر <b>ياخد بونص</b> بالمبلغ اللي جنبه (سيبه 0 لو مفيش بونص).<br>لو عايز سيلز معين يبقى ليه مطلوب مختلف، غيّره من «الفريق» ثم «التارجت».</p>
      <div class="table-wrap"><table class="t settings-t kpi-t">
        <thead><tr><th>البند</th><th>المطلوب في الشهر</th><th>لو وصل لـ</th><th>البونص (ج.م)</th><th></th></tr></thead>
        <tbody id="baseRows"></tbody>
        <tbody id="custRows"></tbody>
      </table></div>
      <div id="offBox" style="margin-top:10px"></div>
      <button type="button" class="btn sm ghost" id="addCust" style="margin-top:10px">${ICON.plus}إضافة بند تقيّمه بنفسك</button>
      <p class="muted small" style="margin:8px 0 0">البنود اللي بتضيفها (زي «التعامل مع العملاء») بتقيّم فيها كل سيلز من 100 من صفحة التارجت. و«لو وصل لـ» فيها معناها الدرجة اللي ياخد عندها البونص.</p>
    </div>
    <div class="card"><h3>📋 التقرير اليومي</h3>
      <div class="grid2">
        <div class="field"><label>آخر ميعاد لتقرير الصبح (لو اتبعت بعده يتحسب متأخر)</label><input class="input ltr" id="wStart" type="time" value="${esc(st.morningDeadline)}"></div>
        <div class="field"><label>أيام الإجازة الأسبوعية</label><div class="chips" id="wkChips">${["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"].map((d, i) => `<button type="button" class="chip ${st.weekend.includes(i) ? "on" : ""}" data-wd="${i}">${d}</button>`).join("")}</div></div>
      </div>
    </div>
    <button class="btn gold block" id="sSave" style="padding:15px">حفظ الإعدادات</button>`;
  const arr = (id) => $(id).value.split("\n").map((x) => x.trim()).filter(Boolean);
  const n = (id) => Math.max(0, +$(id).value || 0);
  const wk = new Set(st.weekend);
  v.querySelectorAll("[data-wd]").forEach((b) => b.onclick = () => { const d = +b.dataset.wd; wk.has(d) ? wk.delete(d) : wk.add(d); b.classList.toggle("on", wk.has(d)); });
  // البنود الأساسية: تقدر تشيل أي بند من التارجت والبونص وترجّعه بعدين
  const base = Object.fromEntries(KPI_DEFS.map((k) => [k.key, { target: +st.kpiTargets[k.key]?.target || 0, bonusAt: +st.kpiTargets[k.key]?.bonusAt || 0, bonus: +st.kpiTargets[k.key]?.bonus || 0, off: !!st.kpiTargets[k.key]?.off }]));
  const readBase = () => KPI_DEFS.forEach((k) => { if (!base[k.key].off && $("#kt_" + k.key)) base[k.key] = { target: n("#kt_" + k.key), bonusAt: n("#ka_" + k.key), bonus: n("#kb_" + k.key), off: false }; });
  const drawBase = () => {
    $("#baseRows").innerHTML = KPI_DEFS.filter((k) => !base[k.key].off).map((k) => `<tr><td>${k.label}${k.inScore ? ' <span class="badge wine" title="بيدخل في الدرجة من 100">في التقييم</span>' : ""}</td><td>${numIn("kt_" + k.key, base[k.key].target, "1")}</td><td>${numIn("ka_" + k.key, base[k.key].bonusAt, "1")}</td><td>${numIn("kb_" + k.key, base[k.key].bonus, "50")}</td><td><button type="button" class="icon-x" data-offk="${k.key}" title="شيل البند" aria-label="شيل ${k.label}">✕</button></td></tr>`).join("");
    const off = KPI_DEFS.filter((k) => base[k.key].off);
    $("#offBox").innerHTML = off.length ? `<p class="muted small" style="margin:0 0 6px">بنود متشالة من التارجت والبونص (مش هتتحسب على حد):</p><div class="chips">${off.map((k) => `<button type="button" class="chip" data-onk="${k.key}">${ICON.plus} رجّع «${k.label}»</button>`).join("")}</div>` : "";
    $("#baseRows").querySelectorAll("[data-offk]").forEach((b) => b.onclick = () => { const k = KPI_DEFS.find((x) => x.key === b.dataset.offk); if (!confirm(`تشيل «${k.label}» من التارجت والبونص؟\nمش هيتحسب في درجة حد لحد ما ترجّعه. (اضغط «حفظ الإعدادات» بعدها)`)) return; readBase(); base[k.key].off = true; drawBase(); });
    $("#offBox").querySelectorAll("[data-onk]").forEach((b) => b.onclick = () => { readBase(); base[b.dataset.onk].off = false; drawBase(); });
  };
  drawBase();
  let cust = st.kpiCustom.map((c) => ({ ...c }));
  const readCust = () => { cust = cust.map((c) => ({ id: c.id, label: $(`#cl_${c.id}`)?.value.trim() ?? c.label, bonusAt: n(`#ca_${c.id}`), bonus: n(`#cb_${c.id}`) })); };
  const drawCust = () => {
    $("#custRows").innerHTML = cust.map((c) => `<tr class="cust"><td><input class="input" id="cl_${c.id}" value="${esc(c.label)}" placeholder="اسم البند"></td><td class="muted small">تقييم من 100</td><td>${numIn("ca_" + c.id, c.bonusAt || 0, "5")}</td><td>${numIn("cb_" + c.id, c.bonus || 0, "50")}</td><td><button type="button" class="icon-x" data-delc="${c.id}">✕</button></td></tr>`).join("");
    $("#custRows").querySelectorAll("[data-delc]").forEach((b) => b.onclick = () => { if (!confirm("تمسح البند ده من التارجت والبونص؟ (اضغط «حفظ الإعدادات» بعدها)")) return; readCust(); cust = cust.filter((c) => c.id !== b.dataset.delc); drawCust(); });
  };
  $("#addCust").onclick = () => { readCust(); cust.push({ id: "c" + Date.now().toString(36), label: "", bonusAt: 90, bonus: 0 }); drawCust(); $("#custRows tr:last-child input").focus(); };
  drawCust();
  $("#sSave").onclick = async () => {
    try {
      await setDoc(doc(db, "settings", "main"), {
        templates: { visited: $("#tV").value, booked: $("#tB").value, contracted: $("#tC").value },
        remindDays: Math.max(1, +$("#rD").value || 30),
        projects: arr("#lP"), areas: arr("#lA"), sources: arr("#lS"), lossReasons: arr("#lL"),
        kpiTargets: (readBase(), Object.fromEntries(KPI_DEFS.map((k) => [k.key, { ...base[k.key] }]))),
        kpiCustom: (readCust(), cust.filter((c) => c.label)),
        morningDeadline: $("#wStart").value || "11:00", weekend: [...wk],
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


// ============================ التارجت ============================
// كل بند ليه: المطلوب في الشهر، ولو وصل لرقم معين ياخد بونص
const KPI_DEFS = [
  // inScore: البنود اللي بتدخل في الدرجة من 100. الباقي تارجت وبونص بس
  { key: "visits", label: "الزيارات", target: "targetVisits", inScore: true },
  { key: "bookings", label: "الحجوزات", target: "targetBookings", inScore: true },
  { key: "contracts", label: "التعاقدات", target: "targetContracts", inScore: true },
  { key: "ads", label: "الإعلانات", target: "targetAds", inScore: true },
  { key: "calls", label: "المكالمات", target: "targetCalls" },
  { key: "newNumbers", label: "أرقام جديدة", target: "targetNewNumbers" },
  { key: "scheduled", label: "زيارات اتحددت", target: "targetScheduled" },
];

// البنود اللي المدير ماشالهاش من التارجت
const activeKpis = () => KPI_DEFS.filter((k) => !settings().kpiTargets[k.key]?.off);
// المطلوب للسيلز ده: لو المدير حط له رقم خاص بيه، وإلا المطلوب العام من الإعدادات
const targetOf = (u, k) => { const own = +u?.[k.target] || 0; return own || +settings().kpiTargets[k.key]?.target || 0; };
function kpiFor(u, month) {
  const st = settings();
  const ps = periodStats(S.visits, month, (x) => (x.originalSalesId || x.salesId) === u.id);
  const reps = S.daily.filter((r) => r.salesId === u.id && r.date.startsWith(month));
  const sum = (f) => reps.reduce((a, r) => a + (+r.evening?.[f] || 0), 0);
  const got = { visits: ps.visits, bookings: ps.booked, contracts: ps.contracted, calls: sum("calls"), newNumbers: sum("newNumbers"), scheduled: sum("scheduled"), ads: sum("ads") };
  const items = activeKpis().map((k) => {
    const cfg = st.kpiTargets[k.key] || {};
    const tgt = targetOf(u, k), at = +cfg.bonusAt || 0, bonus = +cfg.bonus || 0;
    const active = tgt > 0;
    const p = active ? Math.round((got[k.key] / tgt) * 100) : 0;
    return { ...k, tgt, got: got[k.key], p, active, hit: active && got[k.key] >= tgt, bonusAt: at, bonus, earned: bonus > 0 && at > 0 && got[k.key] >= at ? bonus : 0 };
  });
  // بنود إضافية بيقيّمها المدير من 100
  const rt = S.ratings.find((r) => r.id === `${u.id}_${month}`)?.values || {};
  st.kpiCustom.forEach((c) => {
    const val = rt[c.id]; const rated = val !== undefined && val !== null && val !== "";
    const at = +c.bonusAt || 0, bonus = +c.bonus || 0;
    items.push({ key: c.id, label: c.label, custom: true, tgt: 100, got: rated ? +val : 0, p: rated ? +val : 0, active: rated, rated, hit: rated && +val >= (at || 100),
      bonusAt: at, bonus, earned: rated && bonus > 0 && at > 0 && +val >= at ? bonus : 0 });
  });
  const act = items.filter((i) => i.active);
  // الدرجة من البنود اللي في التقييم بس (الزيارات والحجوزات والتعاقدات والإعلانات)
  const sc = act.filter((i) => i.inScore);
  const score = sc.length ? Math.round(sc.reduce((a, i) => a + Math.min(100, i.p), 0) / sc.length) : 0;
  const bonusLines = items.filter((i) => i.earned).map((i) => ({ label: `${i.label}: وصل ${i.got}${i.custom ? "/100" : ""} (البونص عند ${i.bonusAt})`, amount: i.earned }));
  return { items, score, scoreItems: sc.length, hits: act.filter((i) => i.hit).length, total: act.length, ps, bonusLines, kpiBonus: bonusLines.reduce((a, b) => a + b.amount, 0),
    reportDays: reps.filter((r) => r.morning && r.evening).length, days: workingDays(month).length };
}
const scoreClass = (s) => (s >= 100 ? "green" : s >= 70 ? "amber" : "red");
function kpiBlock(k, own = false) {
  const showMoney = own || seesMoney();
  return `<div class="score-head"><div class="score ${scoreClass(k.score)}">${k.hits}<small>/${k.total}</small></div>
      <div><b>حقق ${k.hits} من ${k.total} تارجت</b><div class="muted small">متوسط الإنجاز ${k.score}% • بعت التقرير اليومي ${k.reportDays} من ${k.days} يوم شغل${showMoney ? ` • قيمة المبيعات ${money(k.ps.sales)}` : ""}</div></div></div>
    ${k.items.map((i) => `<div class="tbar ${i.active ? "" : "off"}"><div class="tbar-top"><b>${esc(i.label)}${i.hit ? " ✅" : ""}${i.bonus && showMoney ? ` <span class="badge ${i.earned ? "green" : ""}">${i.earned ? "🎁 " : ""}بونص ${money(i.bonus)} لو وصل ${i.bonusAt}</span>` : ""}</b>
      <span>${i.custom ? (i.rated ? `تقييم المدير <b class="${i.hit ? "ok" : ""}">${i.got} / 100</b>` : "لسه ماتقيّمش") : i.active ? `${i.got} من ${i.tgt} المطلوب <b class="${i.hit ? "ok" : ""}">${i.p}%</b>` : "مفيش تارجت"}</span></div>
      <div class="tbar-track"><div class="tbar-fill ${i.hit ? "done" : i.p >= 60 ? "mid" : ""}" style="width:${Math.min(100, i.p)}%"></div></div></div>`).join("")}
    ${k.kpiBonus && showMoney ? `<div class="kpi-bonus">🎁 البونص المستحق الشهر ده: <b>${money(k.kpiBonus)}</b></div>` : ""}`;
}

function pageKpi(v) {
  const F = S.filters; if (!F.month || F.month === "all") F.month = thisMonth();
  const list = S.users.filter((u) => u.role !== "admin" && u.id !== S.user.uid).map((u) => ({ u, k: kpiFor(u, F.month) })).sort((a, b) => b.k.score - a.k.score);
  const custom = settings().kpiCustom;
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">التارجت والـ KPI — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>التارجت والـ KPI</h2>${canPrint() ? `<button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div>
    <div class="toolbar no-print">${monthSelect("kMonth", F.month)}</div>
    <div class="card"><h3>الترتيب</h3><div class="table-wrap"><table class="t">
      <thead><tr><th>السيلز</th><th>حقق</th>${seesMoney() ? "<th>قيمة المبيعات</th><th>البونص</th>" : ""}${(list[0]?.k.items || KPI_DEFS).map((k) => `<th>${esc(k.label)}</th>`).join("")}</tr></thead>
      <tbody>${list.map(({ u, k }, i) => `<tr><td>${i === 0 && k.score ? "🥇 " : ""}${esc(u.name)}${u.active ? "" : ' <span class="badge red">متوقف</span>'}</td>
        <td><span class="badge ${scoreClass(k.score)}">${k.hits} / ${k.total}</span></td>${seesMoney() ? `<td>${money(k.ps.sales)}</td><td>${k.kpiBonus ? money(k.kpiBonus) : "—"}</td>` : ""}${k.items.map((x) => `<td class="${x.hit ? "ok-t" : ""}">${x.custom ? (x.rated ? x.got : "—") : x.active ? `${x.got} / ${x.tgt}` : '<span class="muted">—</span>'}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="12" class="muted">لسه مفيش سيلز</td></tr>`}</tbody>
    </table></div><p class="muted small" style="margin:8px 2px 0">دوس على اسم أي سيلز تحت عشان تشوف تفاصيله.</p></div>
    ${list.map(({ u, k }) => `<div class="card"><h3>${esc(u.name)} <button class="btn sm ghost no-print" style="margin-inline-start:auto" onclick="location.hash='#statement/${u.id}'">تفاصيل شهره</button></h3>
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


// ============================ الدرجات ============================
// درجة اليوم: نسبة اللي اتعمل من اللي اتكتب الصبح (متابعات + متأخر + زيارات)
function dayScore(r, date) {
  const m = r?.morning, e = r?.evening;
  if (!m && !e) return { s: 0, st: "miss" };
  if (!e) return { s: 0, st: "half" };
  // درجة اليوم = تخليص المتابعات والمتأخر بس
  const parts = [[e.followupsDone, m?.followups], [e.overdueDone, m?.overdue]].filter(([, of]) => +of > 0);
  let s = parts.length ? Math.round((parts.reduce((a, [d, of]) => a + Math.min(1, (+d || 0) / +of), 0) / parts.length) * 100) : 100;
  if (!m) s = Math.min(s, 60);
  return { s, st: s >= 80 ? "ok" : s >= 50 ? "half" : "miss" };
}
// أول يوم بيتحسب: أول تقرير بعته (عشان الأيام قبل ما يبدأ يستخدم النظام ماتتحسبش عليه)
const startDay = (uid) => S.daily.filter((r) => r.salesId === uid).reduce((a, r) => (!a || r.date < a ? r.date : a), "") || today();
function monthDaily(uid, month) {
  const st0 = startDay(uid);
  const days = workingDays(month).filter((d) => d >= st0);
  const list = days.map((d) => { const r = dailyOf(uid, d); return { d, r, ...dayScore(r, d) }; });
  // النهارده مايتحسبش عليه لو لسه اليوم ماخلصش
  const counted = list.filter((x) => x.d !== today() || x.r?.evening);
  const avg = counted.length ? Math.round(counted.reduce((a, x) => a + x.s, 0) / counted.length) : 0;
  return { list, avg, sent: list.filter((x) => x.r?.morning && x.r?.evening).length, days: days.length };
}
const overallScore = (k, md) => (k.total ? Math.round((Math.min(100, k.score) + md.avg) / 2) : md.avg);
const GRADES = [[85, "g1", "ممتاز"], [70, "g2", "كويس"], [50, "g3", "محتاج يتحسن"], [0, "g5", "ضعيف"]];
const gradeOf = (s) => GRADES.find((g) => s >= g[0]);
const gradeBadge = (s, withNum = false) => { const g = gradeOf(s); return `<span class="grade ${g[1]}">${withNum ? s + " • " : ""}${g[2]}</span>`; };
const ring = (s) => `<div class="ring" style="--p:${Math.min(100, s)}"><div><b>${s}</b><span>من 100</span></div></div>`;
function calendar(md, month) {
  const [y, mm] = month.split("-").map(Number);
  const last = new Date(y, mm, 0).getDate();
  const first = (new Date(y, mm - 1, 1).getDay() + 1) % 7; // السبت أول الأسبوع
  const by = Object.fromEntries(md.list.map((x) => [x.d, x]));
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<div class="d off"></div>');
  for (let d = 1; d <= last; d++) {
    const ds = `${month}-${String(d).padStart(2, "0")}`; const x = by[ds];
    const cls = ds > today() ? "" : !x ? "off" : x.d === today() && !x.r?.evening ? (x.r?.morning ? "half" : "") : x.st;
    cells.push(`<div class="d ${cls}" title="${fmtDate(ds)}${x && ds <= today() ? " • " + x.s + "%" : ""}">${d}</div>`);
  }
  return `<div class="cal">${["سبت", "أحد", "اتنين", "تلات", "أربع", "خميس", "جمعة"].map((h) => `<div class="h">${h}</div>`).join("")}${cells.join("")}</div>
    <div class="legend"><span><i style="background:var(--green)"></i>يوم كامل</span><span><i style="background:var(--gold)"></i>ناقص</span><span><i style="background:var(--red-bg);border:1px solid var(--red)"></i>مابعتش / ضعيف</span><span><i style="background:var(--line-2)"></i>إجازة أو لسه</span></div>`;
}

// ============================ التقرير اليومي ============================
// الصبح: متابعات النهارده، المتأخر، والزيارات (بالأسماء والتليفونات) — بيتقفل بعد ما يتبعت
// آخر اليوم: المتابعات والمتأخر اللي اتعملوا، رد/مردش، الإعلانات، الزيارات اللي تمت، زيارات بكرة
const registeredVisits = (uid, date) => S.visits.filter((v) => (v.originalSalesId || v.salesId) === uid && v.date === date).length;
function pageDaily(v) {
  if (seesTeam() && can("daily")) return pageDailyAdmin(v);
  return pageMyDaily(v);
}
function pageMyDaily(v) {
  const d = today();
  const r = dailyOf(S.user.uid, d) || {};
  const mor = r.morning, eve = r.evening;
  const reg = registeredVisits(S.user.uid, d);
  const off = settings().weekend.includes(new Date().getDay());
  const numF = (id, label, val, hint = "") => `<div class="field"><label>${label}</label><input class="input ltr big-num" id="${id}" type="number" min="0" inputmode="numeric" value="${esc(val ?? "")}" placeholder="0">${hint}</div>`;
  const sc = dayScore(r, d);
  v.innerHTML = `
    <div class="day-head"><div><b>${dayName(d)} ${fmtDate(d)}</b>${off ? ' <span class="badge">إجازة</span>' : ""}</div>${eve ? `<div class="day-score">درجة النهارده ${gradeBadge(sc.s, true)}</div>` : ""}</div>
    <div class="grid-2">
    <div class="panel ${mor ? "done-card" : ""}"><h3>تقرير الصبح <span class="muted small">(قبل الساعة ${esc(settings().morningDeadline)})</span> ${mor ? `<span class="badge green">اتبعت ${fmtTime(tsDate(mor.at))} • مقفول</span>` : ""}</h3>
      ${mor ? `<div class="auto-grid">
          <div><b>${mor.followups}</b><span>متابعات النهارده</span></div>
          <div><b class="${mor.overdue ? "red-t" : ""}">${mor.overdue}</b><span>متأخر</span></div>
          <div><b>${mor.visits}</b><span>زيارات جاية</span></div></div>
          ${(mor.visitList || []).length ? `<div class="vis-list">${mor.visitList.map((c) => `<div><b>${esc(c.name)}</b><a href="tel:${esc(digits(c.phone))}" dir="ltr">${esc(c.phone)}</a></div>`).join("")}</div>` : ""}`
      : `<p class="muted small" style="margin-top:0">اكتب الأرقام أول ما توصل. بعد ما تبعته مش هتقدر تعدّله.</p>
      <div class="grid2">${numF("mFol", "عندك كام متابعة النهارده؟", "")}${numF("mOver", "عندك كام رقم متأخر؟", "")}</div>
      <div class="field"><label>الزيارات اللي جايالك النهارده</label>
        <div id="visRows"></div>
        <button type="button" class="btn sm ghost" id="addVis">${ICON.plus}ضيف عميل جاي النهارده</button>
        <p class="muted small" style="margin:6px 0 0">لو مفيش زيارات النهارده سيبها فاضية.</p></div>
      <button class="btn primary block lg" id="mSave" ${off ? "" : ""}>ابعت تقرير الصبح</button>`}
    </div>
    <div class="panel ${eve ? "done-card" : ""}"><h3>تقرير آخر اليوم <span class="muted small">(الساعة 6)</span> ${eve ? `<span class="badge green">اتبعت ${fmtTime(tsDate(eve.at))}</span>` : ""}</h3>
      ${!mor ? '<p class="badge red" style="display:block;margin-bottom:12px;padding:8px">ابعت تقرير الصبح الأول</p>' : ""}
      <p class="sub-title">اللي اتعمل من تقرير الصبح</p>
      <div class="grid3">
        ${numF("eFol", `متابعات اتعملت${mor ? ` <span class="muted small">من ${mor.followups}</span>` : ""}`, eve?.followupsDone)}
        ${numF("eOver", `متأخر اتعمل${mor ? ` <span class="muted small">من ${mor.overdue}</span>` : ""}`, eve?.overdueDone)}
        ${numF("eVis", `زيارات تمت${mor ? ` <span class="muted small">من ${mor.visits}</span>` : ""}`, eve?.visitsDone)}
      </div>
      <p class="muted small" style="margin:-6px 0 12px">زيارات متسجلة في السيستم النهارده: <b>${reg}</b></p>
      <p class="sub-title">المكالمات والنشاط</p>
      <div class="grid2">
        ${numF("eAns", "كام تليفون رد؟", eve?.answered)}
        ${numF("eNo", "كام تليفون مردش؟", eve?.noAnswer)}
        <div class="field new-nums"><label>الأرقام الجديدة اللي كلمتها <span class="muted small" id="eNewTot">${eve?.newNumbers ? "(الإجمالي " + eve.newNumbers + ")" : ""}</span></label>
          <div class="two"><label class="mini-f">رد<input class="input ltr big-num" id="eNewA" type="number" min="0" inputmode="numeric" value="${esc(eve?.newAnswered ?? "")}" placeholder="0"></label>
          <label class="mini-f">مردش<input class="input ltr big-num" id="eNewN" type="number" min="0" inputmode="numeric" value="${esc(eve?.newNoAnswer ?? "")}" placeholder="0"></label></div></div>
        ${numF("eAds", "عملت كام إعلان؟", eve?.ads)}
        ${numF("eSched", "حددت كام زيارة لبكرة؟", eve?.scheduled)}
      </div>
      <div class="field"><label>ملاحظات (لو في حاجة ماخلصتش قول ليه)</label><textarea class="input" id="eNotes" rows="3">${esc(eve?.notes || "")}</textarea></div>
      <button class="btn primary block lg" id="eSave" ${mor ? "" : "disabled"}>${eve ? "تعديل تقرير آخر اليوم" : "ابعت تقرير آخر اليوم"}</button>
    </div>
    </div>
    ${pushCard()}
    <div class="panel"><div class="panel-head"><h3>شهري يوم بيوم</h3><button class="btn sm ghost" onclick="location.hash='#account'">أدائي الشهري</button></div>${dailyHistory(S.user.uid, thisMonth())}</div>`;
  bindPush(v);
  const id = `${S.user.uid}_${d}`;
  const nv = (s) => Math.max(0, +$(s).value || 0);
  if ($("#addVis")) {
    const rows = [];
    const draw = () => {
      $("#visRows").innerHTML = rows.map((c, i) => `<div class="vis-row"><input class="input" data-vn="${i}" placeholder="اسم العميل" value="${esc(c.name)}"><input class="input ltr" data-vp="${i}" inputmode="tel" placeholder="01xxxxxxxxx" value="${esc(c.phone)}"><button type="button" class="icon-x" data-vx="${i}" aria-label="شيل">✕</button></div>`).join("");
      $("#visRows").querySelectorAll("[data-vn]").forEach((x) => x.oninput = () => (rows[+x.dataset.vn].name = x.value));
      $("#visRows").querySelectorAll("[data-vp]").forEach((x) => x.oninput = () => (rows[+x.dataset.vp].phone = x.value));
      $("#visRows").querySelectorAll("[data-vx]").forEach((x) => x.onclick = () => { rows.splice(+x.dataset.vx, 1); draw(); });
    };
    $("#addVis").onclick = () => { rows.push({ name: "", phone: "" }); draw(); $("#visRows .vis-row:last-child input").focus(); $("#view").dataset.dirty = "1"; };
    $("#mSave").onclick = async () => {
      if ($("#mFol").value === "" || $("#mOver").value === "") { toast("اكتب عدد المتابعات والمتأخر (اكتب 0 لو مفيش)", true); return; }
      const list = rows.map((c) => ({ name: c.name.trim(), phone: c.phone.trim() })).filter((c) => c.name || c.phone);
      if (list.some((c) => !c.name || digits(c.phone).length < 8)) { toast("اكتب اسم ورقم كل عميل جاي (أو شيله)", true); return; }
      if (!confirm(`هتبعت: ${nv("#mFol")} متابعة، ${nv("#mOver")} متأخر، ${list.length} زيارة.\nبعد ما تبعته مش هتقدر تعدّله. متأكد؟`)) return;
      const morning = { at: serverTimestamp(), followups: nv("#mFol"), overdue: nv("#mOver"), visits: list.length, visitList: list };
      try { await setDoc(doc(db, "daily", id), { salesId: S.user.uid, salesName: S.me.name, leaderId: myLeaderId(), date: d, morning }, { merge: true }); $("#view").dataset.dirty = ""; toast("اتبعت تقرير الصبح"); setTimeout(render, 600); }
      catch (e) { console.error(e); toast(errMsg(e), true); }
    };
  }
  const newTot = () => { const t = (+$("#eNewA").value || 0) + (+$("#eNewN").value || 0); $("#eNewTot").textContent = t ? `(الإجمالي ${t})` : ""; };
  $("#eNewA").oninput = newTot; $("#eNewN").oninput = newTot;
  $("#eSave").onclick = async () => {
    const answered = nv("#eAns"), noAnswer = nv("#eNo");
    const evening = { at: serverTimestamp(), followupsDone: nv("#eFol"), overdueDone: nv("#eOver"), visitsDone: nv("#eVis"), visitsRegistered: registeredVisits(S.user.uid, d),
      answered, noAnswer, calls: answered + noAnswer, newAnswered: nv("#eNewA"), newNoAnswer: nv("#eNewN"), newNumbers: nv("#eNewA") + nv("#eNewN"), ads: nv("#eAds"), scheduled: nv("#eSched"), notes: $("#eNotes").value.trim() };
    try { await setDoc(doc(db, "daily", id), { salesId: S.user.uid, salesName: S.me.name, leaderId: myLeaderId(), date: d, evening }, { merge: true }); $("#view").dataset.dirty = ""; toast("اتبعت تقرير آخر اليوم"); setTimeout(render, 600); }
    catch (e) { console.error(e); toast(errMsg(e), true); }
  };
}
// جدول الشهر يوم بيوم
// الأرقام الجديدة: الإجمالي ومعاه رد/مردش (التقارير القديمة فيها الإجمالي بس)
const newNums = (e) => (e?.newNumbers === undefined ? "—" : e.newAnswered !== undefined || e.newNoAnswer !== undefined ? `${e.newNumbers} <span class="muted small">(${e.newAnswered ?? 0}/${e.newNoAnswer ?? 0})</span>` : `${e.newNumbers}`);
function dailyHistory(uid, month) {
  const md = monthDaily(uid, month);
  const list = md.list.slice().reverse();
  if (!list.length) return '<p class="muted" style="margin:0">لسه مفيش أيام شغل في الشهر ده.</p>';
  const cell = (done, of) => (of === undefined ? "—" : `${done ?? "—"}/${of}`);
  return `<div class="table-wrap flat"><table class="t"><thead><tr><th>اليوم</th><th>الدرجة</th><th>الصبح</th><th>متابعات</th><th>متأخر</th><th>زيارات</th><th>رد</th><th>مردش</th><th>أرقام جديدة (رد/مردش)</th><th>إعلانات</th><th>زيارات بكرة</th></tr></thead>
    <tbody>${list.map(({ d, r, s }) => { const m = r?.morning, e = r?.evening; const pending = d === today() && !e; return `<tr><td>${dayName(d)} ${fmtDate(d).slice(0, 5)}</td>
      <td>${pending ? '<span class="muted">النهارده</span>' : gradeBadge(s, true)}</td><td>${m ? fmtTime(tsDate(m.at)) : '<span class="badge red">مابعتش</span>'}</td>
      <td>${cell(e?.followupsDone, m?.followups)}</td><td>${cell(e?.overdueDone, m?.overdue)}</td><td>${cell(e?.visitsDone, m?.visits)}</td>
      <td>${e?.answered ?? (e?.calls ?? "—")}</td><td>${e?.noAnswer ?? "—"}</td><td>${newNums(e)}</td><td>${e?.ads ?? "—"}</td><td>${e?.scheduled ?? "—"}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function dailyFlags(r, date) {
  const st = settings(); const f = [];
  const m = r?.morning, e = r?.evening;
  if (!m) f.push("مابعتش تقرير الصبح");
  else { const t = tsDate(m.at); if (t && (localDay(t) !== r.date || hhmm(t) > st.morningDeadline)) f.push(`الصبح متأخر (${fmtTime(t)})`); }
  if (!e) { if (date !== today() || new Date().getHours() >= 18) f.push("مابعتش تقرير آخر اليوم"); }
  if (m && e) {
    if ((+e.followupsDone || 0) < (+m.followups || 0)) f.push(`متابعات ${e.followupsDone || 0} من ${m.followups}`);
    if ((+e.overdueDone || 0) < (+m.overdue || 0)) f.push(`متأخر ${e.overdueDone || 0} من ${m.overdue}`);
    if ((+e.visitsDone || 0) < (+m.visits || 0)) f.push(`زيارات ${e.visitsDone || 0} من ${m.visits}`);
  }
  return f;
}
function pageDailyAdmin(v) {
  const F = S.filters; if (!F.day) F.day = today();
  const people = workers().filter((u) => u.active);
  const rows = people.map((u) => ({ u, r: dailyOf(u.id, F.day), reg: registeredVisits(u.id, F.day) }));
  const sum = (part, f) => rows.reduce((a, { r }) => a + (+r?.[part]?.[f] || 0), 0);
  const prog = (done, of) => (of === undefined ? "—" : done === undefined ? `<span class="muted">من ${of}</span>` : `<b>${done}</b>/${of}${of ? ` <span class="${(done || 0) >= of ? "ok-t" : "red-t"} small">${pct(done || 0, of)}%</span>` : ""}`);
  const waitEve = F.day === today() && new Date().getHours() < 18;
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">التقارير اليومية — ${fmtDate(F.day)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="toolbar no-print"><input type="date" class="input" id="dDay" value="${F.day}" max="${today()}" style="flex:0 1 200px"><span class="muted">${dayName(F.day)}</span><span style="flex:1"></span>
      <button class="btn sm ghost" onclick="location.hash='#mydaily'">تقريري أنا</button>${canPrint() ? `<button class="btn sm ghost" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div>
    <div class="metrics">
      <div class="metric"><div class="n">${rows.filter((x) => x.r?.morning).length}/${rows.length}</div><div class="l">بعتوا الصبح</div></div>
      <div class="metric"><div class="n">${rows.filter((x) => x.r?.evening).length}/${rows.length}</div><div class="l">بعتوا آخر اليوم</div></div>
      <div class="metric"><div class="n">${sum("evening", "followupsDone")}/${sum("morning", "followups")}</div><div class="l">متابعات</div></div>
      <div class="metric"><div class="n">${sum("evening", "visitsDone")}/${sum("morning", "visits")}</div><div class="l">زيارات</div></div>
      <div class="metric"><div class="n">${sum("evening", "answered")}</div><div class="l">ردوا</div></div>
      <div class="metric"><div class="n">${sum("evening", "newNumbers")}</div><div class="l">أرقام جديدة (رد ${sum("evening", "newAnswered")} • مردش ${sum("evening", "newNoAnswer")})</div></div>
      <div class="metric"><div class="n">${sum("evening", "ads")}</div><div class="l">إعلانات</div></div>
      <div class="metric"><div class="n">${sum("evening", "scheduled")}</div><div class="l">زيارات لبكرة</div></div>
    </div>
    <div class="panel"><h3>الفريق — ${fmtDate(F.day)}</h3><div class="table-wrap flat"><table class="t">
      <thead><tr><th>السيلز</th><th>الدرجة</th><th>الصبح</th><th>متابعات</th><th>متأخر</th><th>زيارات</th><th title="الزيارات اللي اتسجلت في السيستم بتاريخ اليوم ده">زيارات تمت</th><th>رد</th><th>مردش</th><th>أرقام جديدة (رد/مردش)</th><th>إعلانات</th><th>لبكرة</th><th>آخر اليوم</th></tr></thead>
      <tbody>${rows.map(({ u, r, reg }) => { const m = r?.morning, e = r?.evening; const sc = dayScore(r, F.day); return `<tr>
        <td>${esc(u.name)}</td><td>${e ? gradeBadge(sc.s, true) : "—"}</td><td>${m ? fmtTime(tsDate(m.at)) : '<span class="badge red">مابعتش</span>'}</td>
        <td>${prog(e?.followupsDone, m?.followups)}</td><td>${prog(e?.overdueDone, m?.overdue)}</td><td>${prog(e?.visitsDone, m?.visits)}</td><td>${reg}</td>
        <td>${e?.answered ?? e?.calls ?? "—"}</td><td>${e?.noAnswer ?? "—"}</td><td>${newNums(e)}</td><td>${e?.ads ?? "—"}</td><td>${e?.scheduled ?? "—"}</td>
        <td>${e ? fmtTime(tsDate(e.at)) : waitEve ? '<span class="muted">لسه</span>' : '<span class="badge red">مابعتش</span>'}</td></tr>`; }).join("") || `<tr><td colspan="13" class="muted">مفيش حسابات شغالة</td></tr>`}</tbody></table></div>
      <p class="muted small" style="margin:8px 2px 0">الرقم الأول اللي اتعمل، والتاني اللي كان مكتوب الصبح.</p></div>
    <div class="ugrid">${rows.map(({ u, r }) => { const f = dailyFlags(r, F.day); const waitEve = F.day === today() && new Date().getHours() < 18; const vl = r?.morning?.visitList || []; return `<div class="panel daily-card ${f.length ? "warn" : "ok"}">
      <div class="panel-head"><h3>${esc(u.name)}</h3>${can("fixReports") ? `<button class="btn sm ghost no-print" data-fixd="${u.id}">تصحيح</button>` : ""}</div>
      ${f.length ? `<div class="badges">${f.map((x) => `<span class="badge red">${x}</span>`).join("")}</div>` : !r?.evening ? '<span class="badge amber">بعت الصبح • مستني تقرير آخر اليوم</span>' : '<span class="badge green">خلّص كل حاجة</span>'}
      ${vl.length ? `<p class="sub-title" style="margin-top:10px">جايله النهارده</p><div class="vis-list">${vl.map((c) => `<div><b>${esc(c.name)}</b><a href="tel:${esc(digits(c.phone))}" dir="ltr">${esc(c.phone)}</a></div>`).join("")}</div>` : ""}
      ${r?.evening?.notes ? `<p class="small note">${esc(r.evening.notes)}</p>` : ""}</div>`; }).join("")}</div>
    ${monthDailySummary(people, F.day.slice(0, 7))}`;
  $("#dDay").onchange = (e) => { F.day = e.target.value || today(); render(); };
  v.querySelectorAll("[data-fixd]").forEach((b) => b.onclick = () => fixDailyModal(people.find((u) => u.id === b.dataset.fixd), F.day));
}
function monthDailySummary(people, month) {
  const rows = people.map((u) => {
    const reps = S.daily.filter((r) => r.salesId === u.id && r.date.startsWith(month));
    const s = (part, f) => reps.reduce((a, r) => a + (+r[part]?.[f] || 0), 0);
    return { u, md: monthDaily(u.id, month), fol: s("morning", "followups"), folD: s("evening", "followupsDone"), ov: s("morning", "overdue"), ovD: s("evening", "overdueDone"),
      vis: s("morning", "visits"), visD: s("evening", "visitsDone"), ans: s("evening", "answered"), no: s("evening", "noAnswer"), nw: s("evening", "newNumbers"), nwA: s("evening", "newAnswered"), nwN: s("evening", "newNoAnswer"), sch: s("evening", "scheduled"), ads: s("evening", "ads") };
  });
  return `<div class="panel"><h3>ملخص ${monthLabel(month)}</h3><div class="table-wrap flat"><table class="t">
    <thead><tr><th>السيلز</th><th>المتابعات والمتأخر</th><th>أيام بعت فيها التقريرين</th><th>المتابعات</th><th>المتأخر</th><th>الزيارات</th><th>رد</th><th>مردش</th><th>أرقام جديدة (رد/مردش)</th><th>إعلانات</th><th>زيارات اتحددت</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${can("kpi") ? `<a class="plain" href="#statement/${r.u.id}">${esc(r.u.name)}</a>` : esc(r.u.name)}</td><td>${gradeBadge(r.md.avg, true)}</td><td>${r.md.sent}/${r.md.days}</td>
      <td>${r.folD}/${r.fol}</td><td>${r.ovD}/${r.ov}</td><td>${r.visD}/${r.vis}</td><td>${r.ans}</td><td>${r.no}</td><td>${r.nw}${r.nwA || r.nwN ? ` <span class="muted small">(${r.nwA}/${r.nwN})</span>` : ""}</td><td>${r.ads}</td><td>${r.sch}</td></tr>`).join("")}</tbody>
  </table></div></div>`;
}
function fixDailyModal(u, day) {
  const r = dailyOf(u.id, day) || {}; const m = r.morning || {}, e = r.evening || {};
  const f = (id, label, val) => `<label>${label}<input class="input ltr num-in" id="${id}" type="number" min="0" value="${esc(val ?? "")}" placeholder="—"></label>`;
  openModal(`<h3>تصحيح تقرير ${esc(u.name)} — ${fmtDate(day)}</h3>
    <p class="muted small" style="margin-top:0">التعديل هيتسجل باسمك. سيب الخانة فاضية لو مفيش رقم.</p>
    <p class="sub-title">الصبح ${m.at ? `<span class="muted small">(اتبعت ${fmtTime(tsDate(m.at))})</span>` : ""}</p>
    <div class="rate-grid">${f("xF", "متابعات", m.followups)}${f("xO", "متأخر", m.overdue)}${f("xV", "زيارات", m.visits)}</div>
    <p class="sub-title">آخر اليوم ${e.at ? `<span class="muted small">(اتبعت ${fmtTime(tsDate(e.at))})</span>` : ""}</p>
    <div class="rate-grid">${f("yF", "متابعات اتعملت", e.followupsDone)}${f("yO", "متأخر اتعمل", e.overdueDone)}${f("yV", "زيارات تمت", e.visitsDone)}
      ${f("yA1", "رد", e.answered)}${f("yN1", "مردش", e.noAnswer)}${f("yW", "أرقام جديدة رد", e.newAnswered)}${f("yW2", "أرقام جديدة مردش", e.newNoAnswer)}${f("yA", "إعلانات", e.ads)}${f("yS", "زيارات لبكرة", e.scheduled)}</div>
    <label class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0 12px"><input type="checkbox" id="xReopen"> امسح تقرير الصبح خالص عشان السيلز يبعته من الأول</label>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="xOk">حفظ</button></div>`);
  $("#xOk").onclick = async () => {
    const nv = (id) => ($(id).value === "" ? null : Math.max(0, +$(id).value));
    const data = { salesId: u.id, salesName: u.name, leaderId: u.leaderId || "", date: day, fixedBy: S.me.name, fixedAt: serverTimestamp() };
    const anyM = ["#xF", "#xO", "#xV"].some((i) => $(i).value !== "");
    if ($("#xReopen").checked) data.morning = deleteField();
    else if (anyM) data.morning = { ...m, at: m.at || serverTimestamp(), followups: nv("#xF") ?? 0, overdue: nv("#xO") ?? 0, visits: nv("#xV") ?? 0 };
    const anyE = ["#yF", "#yO", "#yV", "#yA1", "#yN1", "#yW", "#yW2", "#yA", "#yS"].some((i) => $(i).value !== "");
    if (anyE) { const ans = nv("#yA1") ?? 0, no = nv("#yN1") ?? 0; data.evening = { ...e, at: e.at || serverTimestamp(), followupsDone: nv("#yF") ?? 0, overdueDone: nv("#yO") ?? 0, visitsDone: nv("#yV") ?? 0,
      answered: ans, noAnswer: no, calls: ans + no, newAnswered: nv("#yW") ?? 0, newNoAnswer: nv("#yW2") ?? 0, newNumbers: (nv("#yW") ?? 0) + (nv("#yW2") ?? 0), ads: nv("#yA") ?? 0, scheduled: nv("#yS") ?? 0, visitsRegistered: registeredVisits(u.id, day) }; }
    try { await setDoc(doc(db, "daily", `${u.id}_${day}`), data, { merge: true }); closeModal(); toast("اتصحح التقرير"); render(); }
    catch (err) { console.error(err); toast(errMsg(err), true); }
  };
}

// ============================ الأداء الشهري ============================
function pageStatement(v, uidArg) {
  const other = !!uidArg && seesTeam() && can("kpi");
  const uid = other ? uidArg : S.user.uid;
  const u = other ? S.users.find((x) => x.id === uid) : S.me;
  if (!u) { v.innerHTML = emptyBox("الحساب ده مش موجود"); return; }
  const F = S.filters; if (!F.month || F.month === "all") F.month = thisMonth();
  const own = !other, showMoney = own || seesMoney();
  const k = kpiFor({ ...u, id: uid }, F.month);
  const md = monthDaily(uid, F.month);
  const score = overallScore(k, md);
  const ps = k.ps;
  const deals = S.visits.filter((x) => (x.originalSalesId || x.salesId) === uid && x.contracted && inMonth(x.contractDate || x.date, F.month)).sort((a, b) => (a.contractDate || a.date).localeCompare(b.contractDate || b.date));
  const tasks = S.tasks.filter((t) => t.salesId === uid && (t.createdAtMs ? new Date(t.createdAtMs).toISOString().startsWith(F.month) : true));
  const g = gradeOf(score);
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">الأداء الشهري — ${esc(u.name)} — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="toolbar no-print">${monthSelect("stMonth", F.month)}<span style="flex:1"></span>${other ? `<button class="btn sm ghost" onclick="history.back()">رجوع</button>` : ""}${canPrint() ? `<button class="btn sm ghost" onclick="window.print()">${ICON.print}طباعة</button>` : ""}</div>
    <div class="panel score-panel"><div class="score-wrap">${ring(score)}
      <div style="flex:1;min-width:200px"><h3 style="margin:0 0 6px">${other ? esc(u.name) : "درجتك"} في ${monthLabel(F.month)} ${gradeBadge(score)}</h3>
        <p class="muted" style="margin:0">${score >= 85 ? "شغل ممتاز، كمّل كده." : score >= 70 ? "كويس، شوية تركيز وتوصل للتارجت." : score >= 50 ? "محتاج تركيز أكتر في المتابعات والتارجت." : "الشهر ده ضعيف، راجع الأيام الحمرا تحت."}</p>
        <div class="split"><div><b>${k.total ? Math.min(100, k.score) + "%" : "—"}</b><span>التارجت: ${k.items.filter((i) => i.inScore && i.active).map((i) => i.label).join(" و") || "مفيش تارجت"}</span></div><div><b>${md.avg}%</b><span>تخليص المتابعات والمتأخر</span></div><div><b>${md.sent}/${md.days}</b><span>أيام بعت فيها التقريرين</span></div></div>
      </div></div></div>
    ${metricsStrip({ ...ps, sales: showMoney ? ps.sales : undefined, bonus: showMoney ? k.kpiBonus : 0, own: showMoney }, { month: F.month, sales: other ? uid : "" })}
    <div class="grid-2">
      <div class="panel"><h3>التارجت</h3>${kpiBlock(k, own)}</div>
      <div class="panel"><h3>تخليص المتابعات والمتأخر يوم بيوم</h3>${calendar(md, F.month)}</div>
    </div>
    <div class="panel"><h3>يوم بيوم</h3>${dailyHistory(uid, F.month)}</div>
    <div class="grid-2">
      <div class="panel"><h3>التعاقدات (${deals.length})</h3>
        ${deals.length ? `<div class="table-wrap flat"><table class="t"><thead><tr><th>العميل</th><th>التاريخ</th><th>المشروع</th>${showMoney ? "<th>القيمة</th>" : ""}</tr></thead>
          <tbody>${deals.map((d) => `<tr><td>${esc(d.clientName)}</td><td>${fmtDate(d.contractDate || d.date)}</td><td>${esc(d.project || "")}</td>${showMoney ? `<td>${+d.price ? money(d.price) : '<span class="badge red">مش مكتوبة</span>'}</td>` : ""}</tr>`).join("")}
          ${showMoney ? `<tr class="total"><td colspan="3">قيمة المبيعات</td><td>${money(ps.sales)}</td></tr>` : ""}</tbody></table></div>` : '<p class="muted" style="margin:0">مفيش تعاقدات في الشهر ده.</p>'}</div>
      <div class="panel"><h3>التاسكات (${tasks.length})</h3>${tasks.length ? `<div class="status-list">${tasks.map((t) => `<div class="it"><span class="dot ${t.status === "done" ? "ok" : t.due && t.due < today() ? "no" : "half"}"></span><b>${esc(t.title)}</b><span class="muted small">${t.status === "done" ? "خلص" : t.due ? "لحد " + fmtDate(t.due) : "مفتوح"}</span></div>`).join("")}</div>` : '<p class="muted" style="margin:0">مفيش تاسكات.</p>'}</div>
    </div>`;
  $("#stMonth").onchange = (e) => { F.month = e.target.value; render(); };
}

// ============================ التاسكات ============================
// المدير أو التيم ليدر يكتب تاسك لحد (أو لكذا حد)، واللي اتبعتله يعلّم عليه «خلصته»
const PRIO = { high: ["red", "مهم جداً"], normal: ["", "عادي"] };
function pageTasks(v) {
  const F = S.filters; const uid = S.user.uid;
  const mine = S.tasks.filter((t) => t.salesId === uid);
  const sent = S.tasks.filter((t) => t.createdBy === uid || (isAdmin() && t.salesId !== uid));
  const tabs = [["open", "مطلوب مني", mine.filter((t) => t.status !== "done")], ["done", "خلصتها", mine.filter((t) => t.status === "done")]];
  if (can("tasks")) tabs.push(["sent", "اللي بعتها", sent]);
  const cur = tabs.find((t) => t[0] === F.taskTab) || tabs[0];
  const list = cur[2].slice().sort((a, b) => (a.status === "done") - (b.status === "done") || (a.due || "9").localeCompare(b.due || "9"));
  const late = (t) => t.status !== "done" && t.due && t.due < today();
  v.innerHTML = `
    <div class="toolbar"><div class="chips">${tabs.map(([k, t, l]) => `<button class="chip ${cur[0] === k ? "on" : ""}" data-tt="${k}">${t} (${l.length})</button>`).join("")}</div><span style="flex:1"></span>
      ${can("tasks") ? `<button class="btn primary" id="newTask">${ICON.plus}تاسك جديد</button>` : ""}</div>
    <div class="list">${list.map((t) => `<div class="task ${t.status === "done" ? "done" : ""} ${late(t) ? "late" : ""}">
      <div class="task-top"><b>${esc(t.title)}</b>${t.priority === "high" ? '<span class="badge red">مهم جداً</span>' : ""}${t.status === "done" ? '<span class="badge green">خلص</span>' : late(t) ? '<span class="badge red">عدّى ميعاده</span>' : ""}</div>
      ${t.details ? `<p class="task-body">${esc(t.details)}</p>` : ""}
      <div class="meta">${cur[0] === "sent" ? `لـ <b>${esc(t.salesName)}</b>` : `من <b>${esc(t.createdByName)}</b>`}${t.due ? ` • الميعاد ${fmtDate(t.due)}` : ""} • اتبعت ${fmtDate(new Date(t.createdAtMs || Date.now()).toISOString().slice(0, 10))}${t.doneAt ? ` • خلص ${fmtDate(t.doneAt)}` : ""}</div>
      ${t.doneNote ? `<p class="note">${esc(t.doneNote)}</p>` : ""}
      <div class="acts">
        ${t.salesId === uid && t.status !== "done" ? `<button class="btn sm green" data-tdone="${t.id}">خلصته</button>` : ""}
        ${t.salesId === uid && t.status === "done" ? `<button class="btn sm ghost" data-treopen="${t.id}">رجّعه مفتوح</button>` : ""}
        ${t.createdBy === uid || isAdmin() ? `<button class="btn sm ghost" data-tdel="${t.id}">مسح</button>` : ""}
      </div></div>`).join("") || emptyBox(cur[0] === "open" ? "مفيش تاسكات مطلوبة منك دلوقتي" : "مفيش حاجة هنا")}</div>`;
  v.querySelectorAll("[data-tt]").forEach((b) => b.onclick = () => { F.taskTab = b.dataset.tt; render(); });
  if ($("#newTask")) $("#newTask").onclick = () => taskModal();
  v.querySelectorAll("[data-tdone]").forEach((b) => b.onclick = () => {
    const t = S.tasks.find((x) => x.id === b.dataset.tdone);
    openModal(`<h3>خلصت «${esc(t.title)}»</h3><div class="field"><label>ملاحظة (اختياري)</label><textarea class="input" id="tdN" placeholder="عملت إيه؟"></textarea></div>
      <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="tdOk">تمام، خلصته</button></div>`);
    $("#tdOk").onclick = async () => { try { await updateDoc(doc(db, "tasks", t.id), { status: "done", doneAt: today(), doneNote: $("#tdN").value.trim() }); closeModal(); toast("برافو، اتعلّم إنه خلص"); } catch (e) { toast(errMsg(e), true); } };
  });
  v.querySelectorAll("[data-treopen]").forEach((b) => b.onclick = async () => { try { await updateDoc(doc(db, "tasks", b.dataset.treopen), { status: "open", doneAt: "", doneNote: "" }); } catch (e) { toast(errMsg(e), true); } });
  v.querySelectorAll("[data-tdel]").forEach((b) => b.onclick = async () => { if (!confirm("تمسح التاسك ده؟")) return; try { await deleteDoc(doc(db, "tasks", b.dataset.tdel)); toast("اتمسح"); } catch (e) { toast(errMsg(e), true); } });
}
function taskModal() {
  const people = S.users.filter((u) => u.active && u.id !== S.user.uid);
  openModal(`<h3>تاسك جديد</h3>
    <div class="field"><label>التاسك <span class="req">*</span></label><input class="input" id="tkT" placeholder="مثلاً: كلّم عملاء معرض الأسبوع اللي فات"></div>
    <div class="field"><label>التفاصيل</label><textarea class="input" id="tkD" rows="3"></textarea></div>
    <div class="grid2"><div class="field"><label>لحد إمتى؟</label><input type="date" class="input" id="tkDue" min="${today()}"></div>
      <div class="field"><label>الأهمية</label><div class="seg" id="tkP"><button type="button" class="on" data-p="normal">عادي</button><button type="button" data-p="high">مهم جداً</button></div></div></div>
    <div class="field"><label>لمين؟ <span class="req">*</span></label>
      <div class="chips" id="tkTo"><button type="button" class="chip" data-all="1">الكل</button>${people.map((u) => `<button type="button" class="chip" data-to="${u.id}">${esc(u.name)}</button>`).join("")}</div></div>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="tkOk">ابعت التاسك</button></div>`);
  const to = new Set(); let prio = "normal";
  const paint = () => document.querySelectorAll("#tkTo [data-to]").forEach((b) => b.classList.toggle("on", to.has(b.dataset.to)));
  document.querySelectorAll("#tkTo [data-to]").forEach((b) => b.onclick = () => { to.has(b.dataset.to) ? to.delete(b.dataset.to) : to.add(b.dataset.to); paint(); });
  $("#tkTo [data-all]").onclick = (e) => { const all = to.size !== people.length; to.clear(); if (all) people.forEach((u) => to.add(u.id)); e.target.classList.toggle("on", all); paint(); };
  document.querySelectorAll("#tkP button").forEach((b) => b.onclick = () => { prio = b.dataset.p; document.querySelectorAll("#tkP button").forEach((x) => x.classList.toggle("on", x === b)); });
  $("#tkOk").onclick = async () => {
    const title = $("#tkT").value.trim();
    if (!title) { toast("اكتب التاسك", true); return; }
    if (!to.size) { toast("اختار هتبعته لمين", true); return; }
    const btn = $("#tkOk"); btn.disabled = true;
    try {
      const batch = writeBatch(db);
      [...to].forEach((id, i) => { const u = S.users.find((x) => x.id === id);
        batch.set(doc(collection(db, "tasks")), { title, details: $("#tkD").value.trim(), due: $("#tkDue").value || "", priority: prio, salesId: id, salesName: u?.name || "", leaderId: u?.leaderId || "",
          createdBy: S.user.uid, createdByName: S.me.name, status: "open", doneAt: "", doneNote: "", notified: false, createdAt: serverTimestamp(), createdAtMs: Date.now() + i }); });
      await batch.commit();
      closeModal(); toast(`اتبعت التاسك لـ ${to.size} ${to.size > 1 ? "أشخاص" : "شخص"}`);
    } catch (e) { console.error(e); toast(errMsg(e), true); btn.disabled = false; }
  };
}

// ============================ عملاء مستنيين عرض ============================
// عملاء ميزانيتهم (المقدم أو القسط) أقل من المشاريع الحالية — نرجعلهم لما ينزل عرض يناسبهم
function pageLeads(v) {
  const F = S.filters; F.leadQ = F.leadQ || ""; F.leadDown = F.leadDown ?? ""; F.leadInst = F.leadInst ?? ""; F.leadSt = F.leadSt || "waiting";
  let list = S.leads.slice();
  if (!seesTeam()) list = list.filter((x) => x.salesId === S.user.uid);
  const counts = { waiting: list.filter((x) => (x.status || "waiting") === "waiting").length, contacted: list.filter((x) => x.status === "contacted").length, all: list.length };
  if (F.leadSt !== "all") list = list.filter((x) => (x.status || "waiting") === F.leadSt);
  const q = F.leadQ.trim().toLowerCase();
  if (q) list = list.filter((x) => [x.name, x.phone, x.area, x.unitType, x.notes].join(" ").toLowerCase().includes(q));
  // «نزل عرض جديد»: اكتب مقدم وقسط العرض، يطلعلك العملاء اللي يقدروا عليه
  const down = +F.leadDown || 0, inst = +F.leadInst || 0;
  if (down) list = list.filter((x) => +x.down >= down);
  if (inst) list = list.filter((x) => +x.installment >= inst || (F.leadYearly && x.yearly));
  if (down || inst) list.sort((a, b) => (+b.down || 0) - (+a.down || 0));
  v.innerHTML = `
    <div class="panel offer-box"><h3>نزل عرض أو مشروع جديد؟</h3><p class="muted small" style="margin-top:0">اكتب أول دفعة مقدم والقسط الشهري في العرض الجديد (بالألف)، ويطلعلك العملاء اللي يقدروا عليه.</p>
      <div class="row"><label class="mini-f">المقدم<input class="input ltr" id="lDown" type="number" min="0" inputmode="numeric" value="${esc(F.leadDown)}" placeholder="مثلاً 500"></label>
        <label class="mini-f">القسط الشهري<input class="input ltr" id="lInst" type="number" min="0" inputmode="numeric" value="${esc(F.leadInst)}" placeholder="مثلاً 10"></label>
        <label class="perm mini-perm"><span>العرض فيه دفعات سنوية</span><input type="checkbox" class="switch" id="lYr" ${F.leadYearly ? "checked" : ""}></label>
        <button class="btn primary" id="lGo">دوّر</button>${down || inst ? `<button class="btn ghost" id="lClr">امسح</button>` : ""}</div></div>
    <div class="toolbar"><div class="chips">${[["waiting", "مستنيين"], ["contacted", "اتكلموا"], ["all", "الكل"]].map(([k, t]) => `<button class="chip ${F.leadSt === k ? "on" : ""}" data-ls="${k}">${t} (${counts[k]})</button>`).join("")}</div>
      <input class="input" id="lQ" type="search" placeholder="دوّر بالاسم أو المنطقة" value="${esc(F.leadQ)}"><button class="btn primary" id="addLead">${ICON.plus}ضيف عميل</button></div>
    ${down || inst ? `<p class="muted" style="margin:0 2px 10px">${list.length} عميل يناسبهم العرض ده</p>` : ""}
    <div class="list">${list.map((x) => `<div class="client lead" data-lead="${x.id}">
      <div><div class="nm">${esc(x.name)}</div><div class="meta">${[x.unitType, x.area].filter(Boolean).map(esc).join(" • ") || "—"}${seesTeam() ? " • " + esc(x.salesName || "") : ""}</div></div>
      <div class="side-col">${x.status === "contacted" ? `<span class="badge green">اتكلم ${fmtDate(x.contactedAt)}</span>` : '<span class="badge amber">مستني عرض</span>'}<span class="muted small">${fmtDate(x.date)}</span></div>
      <div class="budget"><span>مقدم <b>${+x.down || "—"}</b> ألف</span><span>قسط <b>${+x.installment || "—"}</b> ألف/شهر</span>${x.yearly ? "<span>يقدر على دفعات سنوية</span>" : ""}</div>
      ${x.notes ? `<div class="note">${esc(x.notes)}</div>` : ""}
      <div class="acts"><a class="btn sm ghost" href="tel:${esc(digits(x.phone))}" data-stop>${ICON.phone}<span dir="ltr">${esc(x.phone)}</span></a>
        <a class="btn sm green" href="https://wa.me/${waNumber(x.phone)}" target="_blank" rel="noopener" data-stop data-lwa="${x.id}">${ICON.wa}واتساب</a>
        ${x.status !== "contacted" ? `<button class="btn sm wine" data-lc="${x.id}" data-stop>اتكلمت معاه</button>` : ""}</div></div>`).join("") || emptyBox(down || inst ? "مفيش عملاء يناسبهم العرض ده" : "لسه مفيش عملاء هنا. لما تكلم عميل ميزانيته أقل من المشاريع الحالية، ضيفه هنا")}</div>`;
  const go = () => { F.leadDown = $("#lDown").value; F.leadInst = $("#lInst").value; F.leadYearly = $("#lYr").checked; render(); };
  $("#lGo").onclick = go;
  if ($("#lClr")) $("#lClr").onclick = () => { F.leadDown = ""; F.leadInst = ""; F.leadYearly = false; render(); };
  v.querySelectorAll("[data-ls]").forEach((b) => b.onclick = () => { F.leadSt = b.dataset.ls; render(); });
  let t; $("#lQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.leadQ = e.target.value; render(); const i = $("#lQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); };
  $("#addLead").onclick = () => leadModal();
  v.querySelectorAll("[data-stop]").forEach((el) => el.addEventListener("click", (e) => e.stopPropagation()));
  v.querySelectorAll("[data-lead]").forEach((el) => el.onclick = () => leadModal(S.leads.find((x) => x.id === el.dataset.lead)));
  v.querySelectorAll("[data-lc]").forEach((b) => b.onclick = async () => { try { await updateDoc(doc(db, "leads", b.dataset.lc), { status: "contacted", contactedAt: today() }); toast("اتعلّم إنك كلمته"); } catch (e) { toast(errMsg(e), true); } });
}
function leadModal(ex) {
  const d = ex || { date: today(), split: false, yearly: false };
  const canEdit = !ex || ex.salesId === S.user.uid || isAdmin() || can("editVisits");
  openModal(`<h3>${ex ? "بيانات العميل" : "عميل مستني عرض"}</h3>
    <div class="grid2"><div class="field"><label>الاسم <span class="req">*</span></label><input class="input" id="ldN" value="${esc(d.name || "")}"></div>
      <div class="field"><label>التليفون <span class="req">*</span></label><input class="input ltr" id="ldP" inputmode="tel" value="${esc(d.phone || "")}"></div>
      <div class="field"><label>المقدم اللي يقدر عليه (بالألف)</label><input class="input ltr" id="ldD" type="number" min="0" inputmode="numeric" value="${esc(d.down || "")}" placeholder="مثلاً 300"></div>
      <div class="field"><label>القسط الشهري اللي يقدر عليه (بالألف)</label><input class="input ltr" id="ldI" type="number" min="0" inputmode="numeric" value="${esc(d.installment || "")}" placeholder="مثلاً 10"></div>
      <div class="field"><label>نوع الوحدة</label><input class="input" id="ldU" value="${esc(d.unitType || "")}" placeholder="شقة 2 غرف، فيلا..."></div>
      <div class="field"><label>المنطقة</label><input class="input" id="ldA" list="dlA2" value="${esc(d.area || "")}"><datalist id="dlA2">${settings().areas.map((p) => `<option value="${esc(p)}">`).join("")}</datalist></div></div>
    <label class="perm"><span><b>يقبل دفعات سنوية</b><small>لو العرض فيه دفعات سنوية يقدر على قسط شهري أقل</small></span><input type="checkbox" class="switch" id="ldY" ${d.yearly ? "checked" : ""}></label>
    <div class="field" style="margin-top:10px"><label>ملاحظات</label><textarea class="input" id="ldNo" rows="2">${esc(d.notes || "")}</textarea></div>
    ${ex ? `<p class="muted small">ضافه ${esc(ex.salesName || "")} يوم ${fmtDate(ex.date)}${ex.status === "contacted" ? ` • اتكلم معاه ${fmtDate(ex.contactedAt)}` : ""}</p>` : ""}
    <div class="row end">${ex && canEdit ? `<button class="btn red" id="ldDel">مسح</button><span style="flex:1"></span>` : ""}${ex?.status === "contacted" && canEdit ? `<button class="btn ghost" id="ldBack">رجّعه مستني</button>` : ""}<button class="btn ghost" data-close>إلغاء</button>${canEdit ? `<button class="btn primary" id="ldOk">حفظ</button>` : ""}</div>`);
  if (!canEdit) return;
  $("#ldOk").onclick = async () => {
    const name = $("#ldN").value.trim(), phone = $("#ldP").value.trim();
    if (!name || digits(phone).length < 8) { toast("اكتب الاسم والتليفون", true); return; }
    const data = { name, phone, down: Math.max(0, +$("#ldD").value || 0), installment: Math.max(0, +$("#ldI").value || 0), unitType: $("#ldU").value.trim(), area: $("#ldA").value.trim(),
      yearly: $("#ldY").checked, notes: $("#ldNo").value.trim(), updatedAt: serverTimestamp() };
    try {
      if (ex) await updateDoc(doc(db, "leads", ex.id), data);
      else await addDoc(collection(db, "leads"), { ...data, date: today(), status: "waiting", contactedAt: "", salesId: S.user.uid, salesName: S.me.name, leaderId: myLeaderId(), createdAt: serverTimestamp(), createdAtMs: Date.now() });
      closeModal(); toast("اتحفظ");
    } catch (e) { console.error(e); toast(errMsg(e), true); }
  };
  if ($("#ldDel")) $("#ldDel").onclick = async () => { if (!confirm(`تمسح ${ex.name}؟`)) return; try { await deleteDoc(doc(db, "leads", ex.id)); closeModal(); toast("اتمسح"); } catch (e) { toast(errMsg(e), true); } };
  if ($("#ldBack")) $("#ldBack").onclick = async () => { try { await updateDoc(doc(db, "leads", ex.id), { status: "waiting", contactedAt: "" }); closeModal(); } catch (e) { toast(errMsg(e), true); } };
}

// ============================ التنبيهات (10 الصبح و6 بالليل) ============================
// الموبايل بيستقبل تنبيه حتى لو الأبلكيشن مقفول. الإرسال نفسه بيعمله «GitHub Actions» كل يوم في الميعاد.
const pushSupported = () => "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
const pushState = () => (!pushSupported() ? "unsupported" : Notification.permission === "granted" && localStorage.getItem("pushTok") ? "on" : Notification.permission === "denied" ? "denied" : "off");
function pushCard() {
  const st = (() => { try { return pushState(); } catch { return "unsupported"; } })();
  if (st === "on") return "";
  const ios = /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches;
  return `<div class="panel push-card no-print"><div>${ICON.bell}</div><div style="flex:1"><b>شغّل التنبيهات</b>
    <p class="muted small" style="margin:2px 0 0">${st === "denied" ? "التنبيهات مقفولة من إعدادات الموبايل. افتح إعدادات المتصفح وخلّي الموقع ده يبعت إشعارات." : ios ? "على الآيفون: دوس زرار المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتح الأبلكيشن من الأيقونة وبعدين شغّل التنبيهات." : st === "unsupported" ? "المتصفح ده مابيدعمش التنبيهات. افتح الأبلكيشن من Chrome." : "هيجيلك تنبيه الساعة 10 الصبح وقت تقرير الصبح، والساعة 6 وقت تقرير آخر اليوم، ولما يتبعتلك تاسك."}</p></div>
    ${st === "off" && !ios ? `<button class="btn primary sm" id="pushOn">شغّلها</button>` : ""}</div>`;
}
function bindPush(root) { const b = root.querySelector("#pushOn"); if (b) b.onclick = () => enablePush(true); }
async function enablePush(ask) {
  try {
    if (!VAPID_KEY) { if (ask) toast(isAdmin() ? "التنبيهات لسه محتاجة خطوة الإعداد (شوف ملف الشرح)" : "التنبيهات لسه مش متفعّلة من المدير", true); return; }
    if (!pushSupported()) return;
    const perm = ask ? await Notification.requestPermission() : Notification.permission;
    if (perm !== "granted") { if (ask) toast("لازم توافق على التنبيهات", true); render(); return; }
    const { getMessaging, getToken, isSupported } = await import("https://www.gstatic.com/firebasejs/11.0.2/firebase-messaging.js");
    if (!(await isSupported())) { if (ask) toast("المتصفح ده مابيدعمش التنبيهات", true); return; }
    const reg = await navigator.serviceWorker.ready;
    const token = await getToken(getMessaging(fbApp), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
    if (!token) return;
    const old = localStorage.getItem("pushTok");
    await setDoc(doc(db, "pushTokens", token.slice(-60).replace(/[^\w-]/g, "_")), { uid: S.user.uid, token, ua: navigator.userAgent.slice(0, 120), at: serverTimestamp() });
    localStorage.setItem("pushTok", token);
    if (ask) { toast("التنبيهات اشتغلت"); render(); }
    if (old && old !== token) deleteDoc(doc(db, "pushTokens", old.slice(-60).replace(/[^\w-]/g, "_"))).catch(() => {});
  } catch (e) { console.error(e); if (ask) toast("ماقدرتش أشغّل التنبيهات، جرب تاني", true); }
}
// حالة التنبيهات للمدير: آخر مرة اتشغلت، وكام جهاز مسجّل، ومين شغّل التنبيهات
async function loadPushStatus() {
  const box = document.getElementById("pushStatus"); if (!box) return;
  try {
    const [st, toks] = await Promise.all([getDoc(doc(db, "settings", "push")), getDocs(collection(db, "pushTokens"))]);
    const p = st.exists() ? st.data() : {};
    const by = {}; toks.docs.forEach((d) => { const u = d.data().uid; by[u] = (by[u] || 0) + 1; });
    const active = S.users.filter((u) => u.active);
    const on = active.filter((u) => by[u.id]), off = active.filter((u) => !by[u.id]);
    const last = p.lastRun ? new Date(p.lastRun) : null;
    const ago = last ? Math.round((Date.now() - last) / 60000) : null;
    const ok = ago !== null && ago <= 40;
    if (!document.getElementById("pushStatus")) return;
    document.getElementById("pushStatus").innerHTML = `<h3>${ICON.bell} حالة التنبيهات</h3>
      <div class="kv"><span>آخر مرة السيستم راجع وبعت</span><b class="${ok ? "ok-t" : "red-t"}">${last ? `${fmtDate(localDay(last))} ${fmtTime(last)} (من ${ago < 60 ? ago + " دقيقة" : Math.round(ago / 60) + " ساعة"})` : "لسه مااشتغلش"}</b></div>
      <div class="kv"><span>آخر تنبيهات اتبعتت</span><b>${p.lastSentAt ? `${p.lastSent} تنبيه — ${fmtDate(localDay(new Date(p.lastSentAt)))} ${fmtTime(new Date(p.lastSentAt))}` : "لسه مفيش"}</b></div>
      <div class="kv"><span>شغّلوا التنبيهات على موبايلهم</span><b>${on.length} من ${active.length}</b></div>
      ${on.length ? `<p class="small" style="margin:8px 0 0">✓ ${on.map((u) => esc(u.name)).join("، ")}</p>` : ""}
      ${off.length ? `<p class="small red-t" style="margin:4px 0 0;font-weight:400">لسه ماشغلوهاش: ${off.map((u) => esc(u.name)).join("، ")}</p>` : ""}
      ${!ok ? '<p class="muted small" style="margin:8px 0 0">السيستم المفروض يراجع كل ربع ساعة. لو آخر مرة من أكتر من 40 دقيقة، التشغيل التلقائي واقف.</p>' : ""}`;
  } catch (e) { console.error(e); box.innerHTML = `<h3>${ICON.bell} حالة التنبيهات</h3><p class="muted" style="margin:0">مش قادر أجيب الحالة دلوقتي.</p>`; }
}
// أول ما يفتح الأبلكيشن ولسه ماوافقش على التنبيهات: رسالة فيها زرار واحد (الموبايل لازم الشخص يوافق بنفسه)
function askPushOnOpen() {
  try {
    if (!VAPID_KEY || !S.me || !$("#modal").classList.contains("hidden")) return;
    const ios = /iPhone|iPad/.test(navigator.userAgent), standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    if (ios && !standalone) return; // على الآيفون لازم يفتحه من الأيقونة الأول، والكارت بيشرحله
    if (!pushSupported() || Notification.permission !== "default") return;
    const last = +localStorage.getItem("pushAskedAt") || 0;
    if (Date.now() - last < 6 * 3600000) return; // لو قال «بعدين» نسأله تاني بعد 6 ساعات
    openModal(`<div class="push-ask">${ICON.bell}<h3>شغّل التنبيهات</h3>
      <p>عشان يوصلك تنبيه بتقرير الصبح الساعة 10، وتقرير آخر اليوم الساعة 6، والتاسكات${seesTeam() ? " والحجوزات والتعاقدات الجديدة" : ""}.</p>
      <p class="muted small">بعد ما تدوس، الموبايل هيسألك: اختار <b>«السماح» / Allow</b>.</p>
      <button class="btn primary block lg" id="pushAskOk">تمام، شغّل التنبيهات</button>
      <button class="link" id="pushAskLater" style="display:block;margin:10px auto 0">بعدين</button></div>`, () => {
      $("#pushAskOk").onclick = async () => { closeModal(); await enablePush(true); };
      $("#pushAskLater").onclick = () => { localStorage.setItem("pushAskedAt", Date.now()); closeModal(); };
    });
  } catch (e) { console.error(e); }
}
// كل ما يفتح الأبلكيشن نجدّد التسجيل لو كان موافق قبل كده
function pushAutoRefresh() { try { if (pushSupported() && Notification.permission === "granted") enablePush(false); } catch {} }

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
    const visits = S.visits.map((v) => ({ "تاريخ الزيارة": v.date, "العميل": v.clientName, "التليفون": v.phone, "المشروع": v.project, "المنطقة": v.area, "المصدر": v.source, "مقابلة في الشركة": yn(v.officeMeeting), "نزل الموقع": yn(v.siteVisit), "حجز": yn(v.booked), "تعاقد": yn(v.contracted), "تاريخ التعاقد": v.contractDate || "", "الوحدة": v.unit || "", "القيمة": +v.price || 0, "سبب عدم الحجز": v.lostReason || "", "المتابعة": v.followUp || "", "ملاحظات": v.notes || "", "السيلز الحالي": v.salesName, "السيلز اللي جابه": v.originalSalesName }));
    const daily = S.daily.map((r) => ({ "اليوم": r.date, "السيلز": r.salesName, "وقت الصبح": r.morning ? fmtTime(tsDate(r.morning.at)) : "", "متابعات النهارده": r.morning?.followups ?? "", "متابعات اتعملت": r.evening?.followupsDone ?? "", "متأخر": r.morning?.overdue ?? "", "متأخر اتعمل": r.evening?.overdueDone ?? "", "زيارات جاية": r.morning?.visits ?? "", "أسماء الزيارات": (r.morning?.visitList || []).map((c) => `${c.name} ${c.phone}`).join(" | "), "زيارات تمت": r.evening?.visitsDone ?? "", "زيارات متسجلة": r.evening?.visitsRegistered ?? "", "رد": r.evening?.answered ?? "", "مردش": r.evening?.noAnswer ?? "", "مكالمات": r.evening?.calls ?? "", "أرقام جديدة": r.evening?.newNumbers ?? "", "أرقام جديدة رد": r.evening?.newAnswered ?? "", "أرقام جديدة مردش": r.evening?.newNoAnswer ?? "", "إعلانات": r.evening?.ads ?? "", "زيارات لبكرة": r.evening?.scheduled ?? "", "وقت آخر اليوم": r.evening ? fmtTime(tsDate(r.evening.at)) : "", "ملاحظات": r.evening?.notes || "" }));
    const leads = S.leads.map((x) => ({ "التاريخ": x.date, "العميل": x.name, "التليفون": x.phone, "المقدم (ألف)": x.down, "القسط (ألف)": x.installment, "دفعات سنوية": x.yearly ? "نعم" : "لا", "نوع الوحدة": x.unitType, "المنطقة": x.area, "الحالة": x.status === "contacted" ? "اتكلم" : "مستني", "السيلز": x.salesName, "ملاحظات": x.notes }));
    const tasks = S.tasks.map((t) => ({ "التاسك": t.title, "التفاصيل": t.details, "لـ": t.salesName, "من": t.createdByName, "الميعاد": t.due, "الحالة": t.status === "done" ? "خلص" : "مفتوح", "خلص يوم": t.doneAt, "ملاحظة": t.doneNote }));
    const team = S.users.map((u) => ({ "الاسم": u.name, "الإيميل": u.email, "الموبايل": u.phone || "", "الدور": ROLE_LABEL[u.role] || "سيلز", "الحالة": u.active ? "شغال" : "متوقف" }));
    const wb = X.utils.book_new();
    [["الزيارات", visits], ["التقارير اليومية", daily], ["مستنيين عرض", leads], ["التاسكات", tasks], ["الحسابات", team]].forEach(([n, rows]) => {
      const ws = X.utils.json_to_sheet(rows.length ? rows : [{ "-": "مفيش بيانات" }]); ws["!views"] = [{ RTL: true }]; X.utils.book_append_sheet(wb, ws, n);
    });
    X.writeFile(wb, `نسخة احتياطية - خطوة جروب سيلز - ${today()}.xlsx`);
    await setDoc(doc(db, "settings", "main"), { lastBackupAt: today() }, { merge: true });
    toast("اتحملت النسخة الاحتياطية ✓");
  } catch (e) { console.error(e); toast("ماقدرتش أعمل النسخة، جرب تاني", true); }
}

// ============================ مودال ============================
function openModal(html, after) {
  $("#modalCard").innerHTML = html; $("#modal").classList.remove("hidden");
  $("#modalCard").querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeModal));
  if (after) after();
}
function closeModal() { $("#modal").classList.add("hidden"); $("#modalCard").innerHTML = ""; }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

// ============================ PWA ============================
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

