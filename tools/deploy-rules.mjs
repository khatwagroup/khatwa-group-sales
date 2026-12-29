// بينشر قواعد الحماية (firestore.rules) على Firebase لوحده، كل ما الملف يتغير على GitHub
import admin from "firebase-admin";
import { readFileSync } from "fs";
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("مفيش FIREBASE_SERVICE_ACCOUNT"); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const src = readFileSync("firestore.rules", "utf8");
const rs = await admin.securityRules().releaseFirestoreRulesetFromSource(src);
console.log("القواعد اتنشرت:", rs.name);
process.exit(0);
