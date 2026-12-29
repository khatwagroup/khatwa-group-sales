// إعدادات الربط بمشروع Firebase الخاص بنظام السيلز (khatwa-group-sales)
// ده مش باسورد: ده عنوان المشروع بس. الحماية في قواعد Firestore (firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyCrouaGNBV1VhpEayRjNg2u2YvM8sg5tl8",
  authDomain: "khatwa-group-sales.firebaseapp.com",
  projectId: "khatwa-group-sales",
  storageBucket: "khatwa-group-sales.firebasestorage.app",
  messagingSenderId: "827856502076",
  appId: "1:827856502076:web:8785a2957896b6f4267239",
};

// إيميل صاحب النظام (المدير الأساسي). لازم يكون نفس الإيميل اللي في firestore.rules
export const OWNER_EMAILS = ["karimmohab5@gmail.com"];

export const COMPANY = "خطوة جروب";

// مفتاح التنبيهات (Web Push) من Firebase ← Project settings ← Cloud Messaging ← Web Push certificates
// لو فاضي، التنبيهات مش هتشتغل وباقي الأبلكيشن شغال عادي
export const VAPID_KEY = "BMOyghBV3meO1Ab7R3j47veNq3I29nlXRv7sHkku7cDMw0MQ4PFWwllDiqgZB41tecKHnWeKVDTsryYyy8oTTxg";
