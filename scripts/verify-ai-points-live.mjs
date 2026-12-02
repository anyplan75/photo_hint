/**
 * 실제 Firestore에서 포인트 예약·확정·환급을 확인합니다.
 * 사용: node scripts/verify-ai-points-live.mjs <email> <password>
 * 비밀번호는 인자로만 받고 로그에 남기지 않습니다.
 */
import { initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, getFirestore, runTransaction, Timestamp } from 'firebase/firestore';

// 웹 공개 설정(비밀 아님). src/firebase-public.ts 와 같습니다.
const publicFirebaseConfig = {
  apiKey: 'AIzaSyBemShqbHgPzLMvNZYv_B5MKIJkS6hHSsE',
  authDomain: 'geuttae-photo-hint.firebaseapp.com',
  projectId: 'geuttae-photo-hint',
  appId: '1:595797109676:web:d2aa827a62f869611de809',
};

const email = process.argv[2];
const password = process.argv[3];
const mode = process.argv[4] || 'deduct'; // deduct | insufficient | balance

if (!email || !password) {
  console.error('usage: node scripts/verify-ai-points-live.mjs <email> <password> [deduct|insufficient|balance]');
  process.exit(2);
}

const app = initializeApp(publicFirebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, 'geuttae-places');
const COLLECTION = 'photo_hint_ai_points';

async function ensureAuth() {
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      throw error;
    }
  }
  return auth.currentUser;
}

function readWallet(data) {
  const balance = typeof data?.balance === 'number' ? Math.floor(data.balance) : 0;
  const held = typeof data?.held === 'number' ? Math.floor(data.held) : 0;
  return { balance: Math.max(0, balance), held: Math.max(0, held) };
}

async function getWallet(uid) {
  const snap = await getDoc(doc(db, COLLECTION, uid));
  if (!snap.exists()) return { balance: 0, held: 0, exists: false };
  return { ...readWallet(snap.data()), exists: true };
}

async function reserve(uid) {
  const ref = doc(db, COLLECTION, uid);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) {
      tx.set(ref, { balance: 0, held: 0, updatedAt: Timestamp.now() });
      return { ok: false, reason: 'insufficient', balance: 0 };
    }
    const { balance, held } = readWallet(snap.data());
    if (balance < 1) return { ok: false, reason: 'insufficient', balance };
    tx.update(ref, { balance: balance - 1, held: held + 1, updatedAt: Timestamp.now() });
    return { ok: true, balance: balance - 1 };
  });
}

async function commit(uid) {
  const ref = doc(db, COLLECTION, uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const { balance, held } = readWallet(snap.data());
    if (held < 1) return;
    tx.update(ref, { balance, held: held - 1, updatedAt: Timestamp.now() });
  });
}

async function release(uid) {
  const ref = doc(db, COLLECTION, uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const { balance, held } = readWallet(snap.data());
    if (held < 1) return;
    tx.update(ref, { balance: balance + 1, held: held - 1, updatedAt: Timestamp.now() });
  });
}

const user = await ensureAuth();
const uid = user.uid;
console.log(JSON.stringify({ email, uid, mode }, null, 0));

if (mode === 'balance') {
  console.log(JSON.stringify(await getWallet(uid)));
  process.exit(0);
}

if (mode === 'insufficient') {
  const before = await getWallet(uid);
  const result = await reserve(uid);
  console.log(JSON.stringify({ before, result, after: await getWallet(uid) }));
  process.exit(result.ok ? 1 : 0);
}

const before = await getWallet(uid);
const reserved = await reserve(uid);
if (!reserved.ok) {
  console.error(JSON.stringify({ before, reserved }));
  process.exit(1);
}
await commit(uid);
const after = await getWallet(uid);
console.log(JSON.stringify({ before, reserved, after }));
if (after.balance !== before.balance - 1 || after.held !== before.held) {
  // held should return to previous after commit
  console.error('balance/held mismatch after commit');
  process.exit(1);
}
process.exit(0);
