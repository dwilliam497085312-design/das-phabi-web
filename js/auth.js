// Accounts: sign up, sign in, guest, forgot password, sign out, delete account, and the "one account,
// one device" record (sessions/{uid}), exactly like the Android app (AuthRepository + AuthViewModel).
// Passwords are never stored or logged by this website: they go straight to Firebase.

import { firebase } from "./firebase.js";
import { FIREBASE_READY } from "./config.js";

/** A random id for this browser, kept on this device only (the app keeps one per installation). */
function deviceId() {
  const key = "das_phabi_device_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    localStorage.setItem(key, id);
  }
  return id;
}

/** The few facts about the signed-in player that the screens need. */
function toUserInfo(u) {
  if (!u) return null;
  const mail = u.email || "";
  const name = (u.displayName && u.displayName.trim()) || mail.split("@")[0] || "Player";
  return { uid: u.uid, displayName: name, email: mail };
}

/** Turns a Firebase error into a short, friendly message (the same words as the app). */
export function friendlyAuthMessage(error) {
  const code = (error && error.code) || "";
  switch (code) {
    case "auth/weak-password": return "That password is too weak. Use at least 6 characters.";
    case "auth/email-already-in-use": return "An account with this email already exists. Try signing in instead.";
    case "auth/user-not-found": return "We could not find an account with that email.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/invalid-email":
    case "auth/invalid-login-credentials": return "The email or password is not correct.";
    case "auth/network-request-failed": return "No internet connection. Please check it and try again.";
    case "auth/too-many-requests": return "Too many attempts. Please wait a little and try again.";
    case "auth/operation-not-allowed": return "Email sign-in is not switched on yet in Firebase (Authentication, Sign-in method).";
    case "auth/unauthorized-domain": return "This website's address is not allowed yet in Firebase (Authentication > Settings > Authorized domains).";
    case "auth/requires-recent-login": return "Please sign in again, then try once more.";
  }
  if (error && error.message && !code) return error.message;
  return "Something went wrong. Please try again.";
}

function checkEmailAndPassword(email, password) {
  if (!email.includes("@") || email.trim().length < 5) return "Please enter a valid email address.";
  if (password.length < 6) return "Your password needs at least 6 characters.";
  return null;
}

export class Auth {
  constructor(onChange) {
    this.onChange = onChange;
    this.user = null;          // { uid, displayName, email } or null (guest)
    this.ready = !FIREBASE_READY; // true once we know whether someone is signed in
    this.busy = false;
    this.error = null;
    this.info = null;
    this.signedOutElsewhere = null;
    this.deleteBusy = false;
    this.deleteError = null;
    this.device = deviceId();
    this.claiming = false;
    this.watchedUid = null;
    this.unwatch = null;
    if (FIREBASE_READY) this.start();
  }

  changed() { this.onChange && this.onChange(); }

  async start() {
    try {
      const { auth, A } = await firebase();
      A.onAuthStateChanged(auth, u => {
        this.user = toUserInfo(u);
        this.ready = true;
        this.watchSession(this.user && this.user.uid, true);
        this.changed();
      });
    } catch (e) {
      this.ready = true;
      this.changed();
    }
  }

  /** The player's Firebase login token for the game server (renewed by Firebase when needed). */
  async idToken(refresh = false) {
    const { auth } = await firebase();
    const u = auth.currentUser;
    if (!u) return null;
    return u.getIdToken(!!refresh);
  }

  // ----- One account, one device -----

  async claimSession(uid) {
    const { auth, db, F } = await firebase();
    const u = auth.currentUser;
    if (!u || u.uid !== uid) return;
    const result = await u.getIdTokenResult(false);
    const authTime = Number(result.claims.auth_time);
    await F.setDoc(F.doc(db, "sessions", uid), { device: this.device, authTime, at: F.serverTimestamp() });
  }

  async watchSession(uid, claimIfEmpty) {
    if (uid === this.watchedUid) return;
    if (this.unwatch) { this.unwatch(); this.unwatch = null; }
    this.watchedUid = uid;
    if (!uid) return;
    const { db, F } = await firebase();
    if (this.watchedUid !== uid) return;
    this.unwatch = F.onSnapshot(F.doc(db, "sessions", uid), snap => {
      const data = snap.exists() ? snap.data() : null;
      const device = data ? data.device || null : null;
      const hasAuthTime = !!(data && "authTime" in data);
      if ((device === null || (device === this.device && !hasAuthTime)) && claimIfEmpty) {
        this.claimSession(uid).catch(() => {});
      } else if (device !== null && device !== this.device && this.watchedUid === uid && !this.claiming) {
        this.signedOutElsewhere = "Your account was signed in on another device, so you were signed out here.";
        this.signOut();
      }
    }, () => { /* Rules not published yet or offline: keep playing on this device. */ });
  }

  clearMessages() { this.error = null; this.info = null; }

  async run(block) {
    this.clearMessages();
    this.busy = true;
    this.changed();
    try {
      await block();
      const { auth } = await firebase();
      this.user = toUserInfo(auth.currentUser);
    } catch (e) {
      this.error = friendlyAuthMessage(e);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  signIn(email, password) {
    const problem = checkEmailAndPassword(email, password);
    if (problem) { this.error = problem; this.info = null; this.changed(); return; }
    return this.run(async () => {
      const { auth, A } = await firebase();
      this.claiming = true;
      try {
        await A.signInWithEmailAndPassword(auth, email.trim(), password);
        await this.claimSession(auth.currentUser.uid).catch(() => {});
      } finally {
        this.claiming = false;
      }
    });
  }

  signUp(name, email, password) {
    const problem = name.trim().length < 2 ? "Please enter your name (at least 2 letters)." : checkEmailAndPassword(email, password);
    if (problem) { this.error = problem; this.info = null; this.changed(); return; }
    return this.run(async () => {
      const { auth, A } = await firebase();
      this.claiming = true;
      try {
        const result = await A.createUserWithEmailAndPassword(auth, email.trim(), password);
        await A.updateProfile(result.user, { displayName: name.trim() });
        await result.user.reload();
        await this.claimSession(auth.currentUser.uid).catch(() => {});
      } finally {
        this.claiming = false;
      }
    });
  }

  async resetPassword(email) {
    if (!email.includes("@")) {
      this.error = "Type your email address above first, then tap Forgot password.";
      this.info = null;
      this.changed();
      return;
    }
    this.clearMessages();
    this.busy = true;
    this.changed();
    try {
      const { auth, A } = await firebase();
      await A.sendPasswordResetEmail(auth, email.trim());
      this.info = "We sent a password reset link to " + email.trim() + ". Check your inbox.";
    } catch (e) {
      this.error = friendlyAuthMessage(e);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  async signOut() {
    if (this.unwatch) { this.unwatch(); this.unwatch = null; }
    this.watchedUid = null;
    this.user = null;
    this.clearMessages();
    this.changed();
    try {
      const { auth, A } = await firebase();
      await A.signOut(auth);
    } catch (e) { /* already signed out */ }
  }

  async deleteAccount(password, onDeleted) {
    if (!password) { this.deleteError = "Type your password to confirm."; this.changed(); return; }
    this.deleteError = null;
    this.deleteBusy = true;
    this.changed();
    try {
      const { auth, A } = await firebase();
      const u = auth.currentUser;
      if (!u || !u.email) throw new Error("Not signed in.");
      if (this.unwatch) { this.unwatch(); this.unwatch = null; }
      this.watchedUid = null;
      this.claiming = true;
      await A.reauthenticateWithCredential(u, A.EmailAuthProvider.credential(u.email, password));
      await A.deleteUser(u);
      this.user = null;
      this.clearMessages();
      this.info = "Your account was deleted.";
      onDeleted && onDeleted();
    } catch (e) {
      this.deleteError = friendlyAuthMessage(e);
      if (this.user) this.watchSession(this.user.uid, true);
    } finally {
      this.claiming = false;
      this.deleteBusy = false;
      this.changed();
    }
  }
}
