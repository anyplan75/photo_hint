import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getFunctions, type Functions } from 'firebase/functions';
import { publicFirebaseConfig } from './firebase-public';

/** 서울에 만든 촬영 지점 데이터베이스 이름입니다. 비밀 값이 아닙니다. */
export const PLACE_DATABASE_ID = 'geuttae-places';

/** Cloud Functions 지역(Firestore DB와 같음). */
export const FUNCTIONS_REGION = 'asia-northeast3';

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

let cached: FirebaseServices | null | undefined;

/** 공개 웹 설정이 있으면 로그인과 데이터베이스를 준비합니다. 없으면 null입니다. */
export function firebaseServices(): FirebaseServices | null {
  if (cached !== undefined) return cached;
  const config = readConfig();
  if (!config) {
    cached = null;
    return null;
  }
  const app = initializeApp(config);
  startAppCheck(app);
  cached = {
    app,
    auth: getAuth(app),
    db: getFirestore(app, PLACE_DATABASE_ID),
    functions: getFunctions(app, FUNCTIONS_REGION),
  };
  return cached;
}

/**
 * App Check(reCAPTCHA v3). 사이트 키가 있을 때만 켭니다.
 * Cloud Functions는 enforceAppCheck=true 이므로, 배포 전에 콘솔·사이트 키를 준비합니다.
 */
function startAppCheck(app: FirebaseApp): void {
  const siteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim();
  if (!siteKey) return;
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // 중복 초기화 등은 무시하고 인증·DB는 계속 씁니다.
  }
}

function readConfig(): { apiKey: string; authDomain: string; projectId: string; appId: string } | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() || publicFirebaseConfig.apiKey;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || publicFirebaseConfig.authDomain;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || publicFirebaseConfig.projectId;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() || publicFirebaseConfig.appId;
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return { apiKey, authDomain, projectId, appId };
}
