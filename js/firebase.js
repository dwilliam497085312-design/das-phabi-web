// Loads Firebase (sign-in and the Firestore database) from Google's own web address, only when it is
// needed. Offline play works without it.

import { FIREBASE_CONFIG, FIREBASE_READY } from "./config.js";

const VERSION = "12.6.0";
const BASE = "https://www.gstatic.com/firebasejs/" + VERSION + "/";

let loading = null;

/**
 * Returns { auth, db, A, F } where A is the firebase-auth module and F the firebase-firestore module,
 * or throws a friendly Error when Firebase is not set up or cannot be reached.
 */
export function firebase() {
  if (!FIREBASE_READY) {
    return Promise.reject(new Error("Online play is not set up yet: the Firebase web settings are missing in js/config.js."));
  }
  if (!loading) {
    loading = (async () => {
      const [app, A, F] = await Promise.all([
        import(BASE + "firebase-app.js"),
        import(BASE + "firebase-auth.js"),
        import(BASE + "firebase-firestore.js")
      ]);
      const fb = app.initializeApp(FIREBASE_CONFIG);
      const auth = A.getAuth(fb);
      // Stay signed in on this browser until the player signs out (like the app).
      await A.setPersistence(auth, A.browserLocalPersistence);
      const db = F.getFirestore(fb);
      return { auth, db, A, F };
    })().catch(error => {
      loading = null;
      console.warn("Firebase could not load:", error);
      throw new Error("Could not reach the online service. Please check your internet connection and try again.");
    });
  }
  return loading;
}
