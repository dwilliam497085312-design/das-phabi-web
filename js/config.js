// Das Phabi web: the public settings. NOTHING in this file is secret.
//
// These values only say WHICH Firebase project and which servers the game talks to. Every web game
// shows them to the browser, and your Android app already carries the same kind of values inside the
// APK. The safety comes from your Firestore rules and your two Cloudflare servers, which check every
// player's login, device and seat.
//
// NEVER put here: passwords, the Agora App Certificate, the APK signing key, or any "secret".

export const FIREBASE_CONFIG = {
  // The same public values as the Android app's google-services.json (they work for the web too).
  apiKey: "AIzaSyBkKOOaSSqZyKVBdypqK-FBjuG3gvQTPi0",
  appId: "1:236409425746:android:57721e18a576808a4bf48b",

  // These are already right for your project "das-phabi".
  authDomain: "das-phabi.firebaseapp.com",
  projectId: "das-phabi"
};

/** The game server (Cloudflare Worker "das-phabi-game"), the same one the Android app uses. */
export const GAME_SERVER = "https://das-phabi-game.dwilliam497085312.workers.dev";

/** The voice token server (Cloudflare Worker "agora-voice-token"), the same one the Android app uses. */
export const VOICE_TOKEN_URL = "https://agora-voice-token.dwilliam497085312.workers.dev";

/** True once the two Firebase values above have been pasted in. */
export const FIREBASE_READY =
  !FIREBASE_CONFIG.apiKey.startsWith("PASTE_") && !FIREBASE_CONFIG.appId.startsWith("PASTE_");
