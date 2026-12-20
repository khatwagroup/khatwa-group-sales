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
  query, where, onSnapshot, serverTimestamp, writeBatch,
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
  users: [],         // كل المستخدمين (للمدير بس)
  settings: null,    // settings/main
  unsub: [],
  filters: { month: null, q: "", status: "all", sales: "all", msgTab: "due" },
};
const isAdmin = () => S.me?.role === "admin";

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
  remindDays: 30,
  templates: {
    visited: "أهلاً أ/ {العميل} 👋\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nسعدنا جداً بزيارتك لمشروع {المشروع}، وحبيت أطمن عليك. لو عندك أي استفسار أنا موجود في أي وقت.",
    booked: "أهلاً أ/ {العميل} 🌟\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nمبروك حجزك في مشروع {المشروع}! أنا اللي هتابع معاك حجزك خطوة بخطوة، ولو احتجت أي حاجة كلمني على طول.",
    contracted: "أهلاً أ/ {العميل} 🏡\nمعاك {السيلز} من خطوة جروب للتطوير العقاري.\nألف مبروك تعاقدك في مشروع {المشروع}، وشكراً على ثقتك فينا. حبيت أطمن عليك وأفكرك إننا معاك في أي وقت.",
  },
};
const settings = () => ({ ...DEFAULT_SETTINGS, ...(S.settings || {}), templates: { ...DEFAULT_SETTINGS.templates, ...(S.settings?.templates || {}) } });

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
  S.user = user; S.me = null; S.visits = []; S.users = [];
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
    $("#topUser").textContent = `${S.me.name}${isAdmin() ? " • مدير" : ""}`;
    if (!location.hash) location.hash = isAdmin() ? "#admin" : "#home";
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
  // الإعدادات
  S.unsub.push(onSnapshot(doc(db, "settings", "main"), (s) => { S.settings = s.exists() ? s.data() : null; softRender(); }));
  // الزيارات
  const q = isAdmin() ? collection(db, "visits") : query(collection(db, "visits"), where("salesId", "==", S.user.uid));
  S.unsub.push(onSnapshot(q, (snap) => {
    S.visits = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAtMs || 0) - (a.createdAtMs || 0));
    softRender();
  }, (err) => { console.error(err); toast("مش قادر أجيب الزيارات", true); }));
  // المستخدمين (للمدير)
  if (isAdmin()) {
    S.unsub.push(onSnapshot(collection(db, "users"), (snap) => {
      S.users = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.role === "admin" ? -1 : 0) - (b.role === "admin" ? -1 : 0) || (a.name || "").localeCompare(b.name || "", "ar"));
      softRender();
    }));
  }
  // ملفي أنا (لو المدير وقفني وانا فاتح)
  S.unsub.push(onSnapshot(doc(db, "users", S.user.uid), (s) => {
    if (s.exists()) { S.me = { id: s.id, ...s.data() }; if (!S.me.active) blocked("حسابك اتوقف. كلّم المدير."); }
  }));
}

// ============================ التنقل ===============================
const NAV_SALES = [
  { h: "#home", t: "الرئيسية", i: ICON.home },
  { h: "#visits", t: "زياراتي", i: ICON.list },
  { h: "#new", fab: true, i: ICON.plus },
  { h: "#followups", t: "المتابعات", i: ICON.bell },
  { h: "#messages", t: "الرسايل", i: ICON.msg },
];
const NAV_ADMIN = [
  { h: "#admin", t: "التقارير", i: ICON.chart },
  { h: "#all", t: "الزيارات", i: ICON.list },
  { h: "#new", fab: true, i: ICON.plus },
  { h: "#messages", t: "الرسايل", i: ICON.msg },
  { h: "#team", t: "الفريق", i: ICON.team },
];
function renderNav(route) {
  const items = isAdmin() ? NAV_ADMIN : NAV_SALES;
  $("#nav").innerHTML = items.map((n) => n.fab
    ? `<button class="nav-fab" data-h="${n.h}" aria-label="زيارة جديدة">${n.i}</button>`
    : `<button class="nav-btn ${route === n.h ? "active" : ""}" data-h="${n.h}">${n.i}<span>${n.t}</span></button>`).join("");
  $("#nav").querySelectorAll("[data-h]").forEach((b) => b.onclick = () => { location.hash = b.dataset.h; });
}
window.addEventListener("hashchange", render);

// إعادة رسم بدون ما نبوّظ فورم مفتوح
function softRender() {
  const r = location.hash.split("/")[0];
  if (["#new", "#edit", "#settings"].includes(r) || !$("#modal").classList.contains("hidden")) return;
  render();
}

function render() {
  if (!S.me) return;
  const [route, arg] = location.hash.split("/");
  renderNav(route);
  window.scrollTo(0, 0);
  const v = $("#view");
  const pages = {
    "#home": pageHome, "#visits": pageVisits, "#new": () => pageForm(), "#edit": () => pageForm(arg),
    "#followups": pageFollowups, "#messages": pageMessages,
    "#admin": pageAdmin, "#all": pageVisits, "#team": pageTeam, "#settings": pageSettings,
  };
  const fn = pages[route] || (isAdmin() ? pageAdmin : pageHome);
  if (!isAdmin() && ["#admin", "#all", "#team", "#settings"].includes(route)) { location.hash = "#home"; return; }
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
  </div>`;
}
const isDue = (v) => v.followUp && v.followUp <= today() && !v.contracted && !v.followDone;
function visitCard(v, opts = {}) {
  const st = stageOf(v);
  const b = [];
  if (v.siteVisit) b.push('<span class="badge blue">نزل الموقع</span>');
  if (v.booked) b.push('<span class="badge amber">حجز</span>');
  if (v.contracted) b.push('<span class="badge green">تعاقد</span>');
  if (isDue(v)) b.push(`<span class="badge red">متابعة ${v.followUp < today() ? "متأخرة" : "النهارده"}</span>`);
  else if (v.followUp && !v.contracted && !v.followDone) b.push(`<span class="badge">متابعة ${fmtDate(v.followUp)}</span>`);
  if (isAdmin() || opts.showSales) b.push(`<span class="badge wine">${esc(v.salesName || userName(v.salesId))}</span>`);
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
  const mine = S.visits.filter((x) => x.originalSalesId === S.user.uid || x.salesId === S.user.uid);
  const s = stats(mine.filter((x) => x.date?.startsWith(m) && x.originalSalesId === S.user.uid));
  const due = S.visits.filter(isDue).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const recent = S.visits.slice(0, 5);
  v.innerHTML = `
    <div class="card hero">
      <div class="hello">أهلاً ${esc(S.me.name)} 👋</div>
      <div class="sub">ده ملخص شغلك في ${monthLabel(m)}</div>
    </div>
    ${kpis(s)}
    <button class="btn gold block" style="margin-bottom:14px;padding:15px;font-size:17px" onclick="location.hash='#new'">${ICON.plus} سجّل زيارة جديدة</button>
    <div class="card"><h3>${ICON.bell.replace("<svg", '<svg width="20" height="20" style="fill:var(--wine)"')} متابعات مستنياك (${due.length})</h3>
      <div class="list">${due.slice(0, 5).map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات النهارده 👌")}</div>
      ${due.length > 5 ? `<button class="btn ghost block" style="margin-top:10px" onclick="location.hash='#followups'">شوف الكل</button>` : ""}
    </div>
    <div class="card"><h3>آخر زياراتك</h3><div class="list">${recent.map((x) => visitCard(x)).join("") || emptyBox("لسه مفيش زيارات. سجّل أول زيارة من الزرار اللي فوق")}</div></div>`;
  bindCards(v);
}

// ============================ المتابعات ============================
function pageFollowups(v) {
  const due = S.visits.filter(isDue).sort((a, b) => a.followUp.localeCompare(b.followUp));
  const upcoming = S.visits.filter((x) => x.followUp && x.followUp > today() && !x.contracted && !x.followDone).sort((a, b) => a.followUp.localeCompare(b.followUp));
  v.innerHTML = `<div class="page-title"><h2>المتابعات</h2></div>
    <div class="card"><h3>النهارده والمتأخرة (${due.length})</h3><div class="list">${due.map((x) => visitCard(x, { followBtn: true })).join("") || emptyBox("مفيش متابعات متأخرة 👌")}</div></div>
    <div class="card"><h3>الجاية (${upcoming.length})</h3><div class="list">${upcoming.map((x) => visitCard(x)).join("") || emptyBox("مفيش متابعات جاية")}</div></div>`;
  bindCards(v);
}

// ============================ قائمة الزيارات ============================
function pageVisits(v) {
  const F = S.filters; if (!F.month) F.month = thisMonth();
  const admin = isAdmin();
  const sales = S.users.filter((u) => u.role !== "admin" || S.visits.some((x) => x.salesId === u.id));
  const dupPhones = admin ? duplicatePhones() : new Set();
  let list = S.visits.filter((x) => F.month === "all" || x.date?.startsWith(F.month));
  if (admin && F.sales !== "all") list = list.filter((x) => x.salesId === F.sales || x.originalSalesId === F.sales);
  if (F.status !== "all") list = list.filter((x) => (F.status === "site" ? x.siteVisit : F.status === "booked" ? x.booked : F.status === "contracted" ? x.contracted : F.status === "due" ? isDue(x) : true));
  const q = F.q.trim().toLowerCase();
  if (q) list = list.filter((x) => [x.clientName, x.phone, x.project, x.area, x.notes].join(" ").toLowerCase().includes(q));
  const chips = [["all", "الكل"], ["site", "نزل الموقع"], ["booked", "حجز"], ["contracted", "تعاقد"], ["due", "متابعة"]];
  v.innerHTML = `
    <div class="page-title"><h2>${admin ? "كل الزيارات" : "زياراتي"}</h2>
      <div class="row">${admin ? `<button class="btn sm ghost" id="csv">${ICON.dl}Excel</button>` : ""}</div></div>
    <div class="toolbar">
      ${monthSelect("fMonth", F.month, true)}
      ${admin ? `<select class="input" id="fSales"><option value="all">كل السيلز</option>${sales.map((u) => `<option value="${u.id}" ${F.sales === u.id ? "selected" : ""}>${esc(u.name)}${u.active ? "" : " (متوقف)"}</option>`).join("")}</select>` : ""}
      <input class="input" id="fQ" placeholder="🔍 دور بالاسم أو التليفون أو المشروع" value="${esc(F.q)}">
    </div>
    <div class="chips" style="margin-bottom:12px">${chips.map(([k, t]) => `<button class="chip ${F.status === k ? "on" : ""}" data-st="${k}">${t}</button>`).join("")}</div>
    ${kpis(stats(list))}
    <div class="list" id="vlist">${list.map((x) => visitCard(x, { dup: dupPhones.has(digits(x.phone)) })).join("") || emptyBox("مفيش زيارات بالاختيارات دي")}</div>`;
  $("#fMonth").onchange = (e) => { F.month = e.target.value; render(); };
  if (admin) $("#fSales").onchange = (e) => { F.sales = e.target.value; render(); };
  let t; $("#fQ").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; render(); const i = $("#fQ"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); };
  v.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { F.status = b.dataset.st; render(); });
  if (admin) $("#csv").onclick = () => exportCSV(list, `زيارات-${F.month}`);
  bindCards(v);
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
      <div class="field"><label>ملاحظات</label><textarea class="input" id="notes" placeholder="العميل عايز إيه؟ الخطوة الجاية؟">${esc(d.notes || "")}</textarea></div>
      <p id="dupWarn" class="badge red hidden" style="display:block;margin-bottom:12px"></p>
      <button class="btn gold block" type="submit" id="saveBtn" style="padding:15px;font-size:17px">${ex ? "حفظ التعديل" : "حفظ الزيارة"}</button>
      ${ex && admin ? `<button class="btn red block" type="button" id="delBtn" style="margin-top:10px">مسح الزيارة</button>` : ""}
    </form>`;
  const vals = { siteVisit: !!d.siteVisit, booked: !!d.booked, contracted: !!d.contracted, source: d.source || "" };
  v.querySelectorAll("[data-seg]").forEach((sg) => sg.querySelectorAll("button").forEach((b) => b.onclick = () => {
    const key = sg.dataset.seg; vals[key] = b.dataset.v === "1";
    // اللي تعاقد أكيد حجز، واللي حجز أكيد نزل الموقع (نظبطها لوحدها)
    if (key === "contracted" && vals.contracted) { vals.booked = true; vals.siteVisit = true; }
    if (key === "booked" && vals.booked) vals.siteVisit = true;
    v.querySelectorAll("[data-seg]").forEach((g) => g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", (x.dataset.v === "1") === vals[g.dataset.seg])));
  }));
  v.querySelectorAll("[data-src]").forEach((b) => b.onclick = () => { vals.source = vals.source === b.dataset.src ? "" : b.dataset.src; v.querySelectorAll("[data-src]").forEach((x) => x.classList.toggle("on", x.dataset.src === vals.source)); });
  $("#phone").addEventListener("blur", () => {
    const p = digits($("#phone").value); const w = $("#dupWarn");
    const other = p && S.visits.find((x) => digits(x.phone) === p && x.id !== id);
    if (other) { w.textContent = `⚠️ الرقم ده متسجل قبل كده: ${other.clientName} (${fmtDate(other.date)})`; w.classList.remove("hidden"); } else w.classList.add("hidden");
  });
  $("#vf").onsubmit = async (e) => {
    e.preventDefault();
    const phone = $("#phone").value.trim();
    if (digits(phone).length < 8) { toast("رقم التليفون ناقص", true); return; }
    const salesId = admin ? $("#salesId").value : S.user.uid;
    const salesName = admin ? (S.users.find((u) => u.id === salesId)?.name || "") : S.me.name;
    const data = {
      date: $("#date").value, clientName: $("#clientName").value.trim(), phone,
      project: $("#project").value.trim(), area: $("#area").value.trim(), source: vals.source,
      siteVisit: vals.siteVisit, booked: vals.booked, contracted: vals.contracted,
      followUp: $("#followUp").value, notes: $("#notes").value.trim(), updatedAt: serverTimestamp(),
    };
    if (ex && ex.followUp !== data.followUp) data.followDone = false;
    const btn = $("#saveBtn"); btn.disabled = true;
    try {
      if (ex) {
        if (admin) { data.salesId = salesId; data.salesName = salesName; }
        await updateDoc(doc(db, "visits", ex.id), data);
        toast("اتحفظ التعديل ✓");
      } else {
        await addDoc(collection(db, "visits"), {
          ...data, salesId, salesName, originalSalesId: salesId, originalSalesName: salesName,
          followDone: false, lastMsgAt: "", createdBy: S.user.uid, createdAt: serverTimestamp(), createdAtMs: Date.now(),
        });
        toast("اتسجلت الزيارة ✓");
      }
      location.hash = admin ? "#all" : "#visits";
    } catch (err) { console.error(err); toast(errMsg(err), true); btn.disabled = false; }
  };
  if (ex && admin) $("#delBtn").onclick = async () => {
    if (!confirm(`متأكد إنك عايز تمسح زيارة ${ex.clientName}؟ مش هينفع ترجعها.`)) return;
    try { await deleteDoc(doc(db, "visits", ex.id)); toast("اتمسحت"); location.hash = "#all"; } catch (err) { toast(errMsg(err), true); }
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
        <div class="meta">${esc(c.project || "—")} • ${esc(c.phone)}${isAdmin() ? " • " + esc(c.salesName || "") : ""}</div>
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
  const inMonth = S.visits.filter((x) => F.month === "all" || x.date?.startsWith(F.month));
  const people = S.users.filter((u) => u.role !== "admin" || S.visits.some((x) => x.originalSalesId === u.id));
  const rows = people.map((u) => {
    const mine = inMonth.filter((x) => (x.originalSalesId || x.salesId) === u.id);
    const due = S.visits.filter((x) => x.salesId === u.id && isDue(x)).length;
    return { u, ...stats(mine), due };
  });
  const tot = stats(inMonth); tot.due = S.visits.filter(isDue).length;
  const best = Math.max(0, ...rows.map((r) => r.contracted));
  const dups = duplicatePhones();
  const dupList = [...dups].map((p) => S.visits.filter((x) => digits(x.phone) === p));
  v.innerHTML = `
    <div class="print-only print-head"><img src="img/logo.png" alt=""><div><div class="pt">تقرير زيارات السيلز — ${monthLabel(F.month)}</div><div>${COMPANY} • تاريخ الطباعة: ${fmtDate(today())}</div></div></div>
    <div class="page-title no-print"><h2>تقارير السيلز</h2>
      <div class="row"><button class="btn sm ghost" id="csv">${ICON.dl}Excel</button><button class="btn sm wine" onclick="window.print()">${ICON.print}طباعة</button></div></div>
    <div class="toolbar no-print">${monthSelect("aMonth", F.month, true)}</div>
    ${kpis(tot)}
    <div class="card"><h3>أداء كل سيلز — ${monthLabel(F.month)}</h3>
      <div class="table-wrap"><table class="t">
        <thead><tr><th>السيلز</th><th>الزيارات</th><th>نزل الموقع</th><th>حجز</th><th>تعاقد</th><th>% الحجز</th><th>% التعاقد</th><th>متابعات متأخرة</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td>${esc(r.u.name)}${r.u.active ? "" : ' <span class="badge red">متوقف</span>'}</td>
          <td>${r.visits}</td><td>${r.site}</td><td>${r.booked}</td>
          <td class="${r.contracted && r.contracted === best ? "top-star" : ""}">${r.contracted}${r.contracted && r.contracted === best ? " ⭐" : ""}</td>
          <td>${pct(r.booked, r.visits)}%</td><td>${pct(r.contracted, r.visits)}%</td>
          <td>${r.due ? `<span class="badge amber">${r.due}</span>` : "0"}</td></tr>`).join("") || `<tr><td colspan="8" class="muted">لسه مفيش سيلز. ضيفهم من صفحة «الفريق»</td></tr>`}
          <tr class="total"><td>الإجمالي</td><td>${tot.visits}</td><td>${tot.site}</td><td>${tot.booked}</td><td>${tot.contracted}</td><td>${pct(tot.booked, tot.visits)}%</td><td>${pct(tot.contracted, tot.visits)}%</td><td>${tot.due}</td></tr>
        </tbody></table></div>
      <p class="muted small" style="margin:8px 2px 0">كل زيارة بتتحسب للسيلز اللي جابها، حتى لو اتنقلت لسيلز تاني بعدين.</p>
    </div>
    ${dupList.length ? `<div class="card no-print"><h3>⚠️ عملاء متسجلين عند أكتر من سيلز (${dupList.length})</h3><div class="list">${dupList.map((g) => `<div class="vcard"><div class="name">${esc(g[0].clientName)} • ${esc(g[0].phone)}</div><div class="meta">${g.map((x) => `${esc(x.originalSalesName || x.salesName)} (${fmtDate(x.date)})`).join(" ، ")}</div></div>`).join("")}</div></div>` : ""}
    <div class="row no-print" style="margin-top:6px"><button class="btn ghost" onclick="location.hash='#settings'">${ICON.gear}الإعدادات (المشاريع والرسايل)</button></div>`;
  $("#aMonth").onchange = (e) => { F.month = e.target.value; render(); };
  $("#csv").onclick = () => exportCSV(inMonth, `تقرير-${F.month}`);
}

function exportCSV(list, name) {
  const H = ["تاريخ الزيارة", "اسم العميل", "رقم التليفون", "المشروع", "المنطقة", "مصدر العميل", "نزل الموقع", "حجز", "تعاقد", "ميعاد المتابعة", "ملاحظات", "السيلز الحالي", "السيلز اللي جابه"];
  const yn = (b) => (b ? "نعم" : "لا");
  const rows = list.map((v) => [fmtDate(v.date), v.clientName, "\u200E" + (v.phone || ""), v.project, v.area, v.source, yn(v.siteVisit), yn(v.booked), yn(v.contracted), fmtDate(v.followUp), v.notes, v.salesName, v.originalSalesName]);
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
    <div class="page-title"><h2>الفريق</h2><button class="btn sm gold" id="addU">${ICON.plus}إضافة سيلز</button></div>
    <div class="list">${S.users.map((u) => `
      <div class="vcard" style="cursor:default;border-right-color:${u.active ? "var(--gold)" : "var(--red)"}">
        <div class="top-line"><div class="name">${esc(u.name)}</div>
          ${u.role === "admin" ? '<span class="badge wine">مدير</span>' : ""}<span class="badge ${u.active ? "green" : "red"}">${u.active ? "شغال" : "متوقف"}</span></div>
        <div class="meta" style="direction:ltr;text-align:right">${esc(u.email)}${u.phone ? " • " + esc(u.phone) : ""}</div>
        <div class="meta">عملاء معاه دلوقتي: <b>${count(u.id)}</b> • زيارات جابها: <b>${made(u.id)}</b></div>
        ${u.id !== S.user.uid ? `<div class="acts">
          <button class="btn sm ghost" data-ren="${u.id}">تعديل الاسم</button>
          <button class="btn sm ${u.active ? "red" : "wine"}" data-act="${u.id}">${u.active ? "إيقاف الحساب" : "تشغيل الحساب"}</button>
          ${count(u.id) ? `<button class="btn sm wine" data-move="${u.id}">نقل عملاؤه لسيلز تاني</button>` : ""}
          <button class="btn sm ghost" data-reset="${u.email}">ابعت رابط الباسورد</button>
        </div>` : `<div class="acts"><button class="btn sm ghost" data-ren="${u.id}">تعديل اسمي</button></div>`}
      </div>`).join("")}</div>
    <div class="card" style="margin-top:14px"><h3>لما سيلز يمشي</h3>
      <p class="muted" style="margin:0">١) دوس <b>«نقل عملاؤه لسيلز تاني»</b> واختار السيلز الجديد، كل العملاء والمتابعات هتروح له.<br>٢) دوس <b>«إيقاف الحساب»</b> فمايقدرش يدخل تاني.<br>شغله القديم بيفضل محسوب باسمه في التقارير، ومفيش أي حاجة بتتمسح.</p></div>`;
  $("#addU").onclick = addUserModal;
  v.querySelectorAll("[data-act]").forEach((b) => b.onclick = async () => {
    const u = S.users.find((x) => x.id === b.dataset.act);
    const msg = u.active ? `إيقاف حساب ${u.name}؟ مش هيقدر يدخل الأبلكيشن، وشغله هيفضل محفوظ.` : `تشغيل حساب ${u.name} تاني؟`;
    if (!confirm(msg)) return;
    try { await updateDoc(doc(db, "users", u.id), { active: !u.active }); toast(u.active ? "اتوقف الحساب" : "الحساب اشتغل"); } catch (e) { toast(errMsg(e), true); }
  });
  v.querySelectorAll("[data-move]").forEach((b) => b.onclick = () => moveModal(b.dataset.move));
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

function addUserModal() {
  openModal(`<h3>إضافة سيلز جديد</h3>
    <div class="field"><label>الاسم <span class="req">*</span></label><input class="input" id="nuName"></div>
    <div class="field"><label>الإيميل <span class="req">*</span></label><input class="input ltr" id="nuEmail" type="email" inputmode="email"></div>
    <div class="field"><label>الموبايل</label><input class="input ltr" id="nuPhone" inputmode="tel"></div>
    <p class="muted small">هيتبعت للسيلز إيميل فيه رابط يعمل منه الباسورد بتاعه بنفسه، وبعدها يدخل الأبلكيشن على طول.</p>
    <div class="row end"><button class="btn ghost" data-close>إلغاء</button><button class="btn gold" id="nuOk">إضافة</button></div>`);
  $("#nuOk").onclick = async () => {
    const name = $("#nuName").value.trim(), email = $("#nuEmail").value.trim().toLowerCase(), phone = $("#nuPhone").value.trim();
    if (!name || !email) { toast("اكتب الاسم والإيميل", true); return; }
    const btn = $("#nuOk"); btn.disabled = true; btn.textContent = "جاري الإضافة...";
    // نعمل الحساب من نسخة تانية من Firebase عشان المدير مايخرجش
    const tmp = initializeApp(firebaseConfig, "add-" + Date.now());
    try {
      const tAuth = getAuth(tmp);
      const pass = crypto.getRandomValues(new Uint32Array(4)).join("-") + "Aa!";
      const cred = await createUserWithEmailAndPassword(tAuth, email, pass);
      await setDoc(doc(db, "users", cred.user.uid), { name, email, phone, role: "sales", active: true, createdAt: serverTimestamp() });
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
          salesId: to.id, salesName: to.name, transferredFrom: fromId, transferredFromName: from.name, transferredAt: today(),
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
    </div>
    <button class="btn gold block" id="sSave" style="padding:15px">حفظ الإعدادات</button>`;
  const arr = (id) => $(id).value.split("\n").map((x) => x.trim()).filter(Boolean);
  $("#sSave").onclick = async () => {
    try {
      await setDoc(doc(db, "settings", "main"), {
        templates: { visited: $("#tV").value, booked: $("#tB").value, contracted: $("#tC").value },
        remindDays: Math.max(1, +$("#rD").value || 30),
        projects: arr("#lP"), areas: arr("#lA"), sources: arr("#lS"), updatedAt: serverTimestamp(),
      });
      toast("اتحفظت الإعدادات ✓");
    } catch (e) { toast(errMsg(e), true); }
  };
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
