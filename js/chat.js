// Text chat and emoji reactions for the room you sit in (waiting room and game). A copy of the
// Android app's ChatViewModel, ChatRules and BotReactions: same database records, same rules, so web
// and Android players chat together.

import { firebase } from "./firebase.js";

export const ChatRules = {
  MAX_LENGTH: 200,
  /** The one-tap reactions. */
  REACTIONS: ["👍", "😂", "😮", "👏", "🔥", "🎉"],
  TEXT_GAP_MILLIS: 2000,
  EMOJI_GAP_MILLIS: 1000,
  /** 3 seconds for an emoji; 5 seconds or a little longer (up to about 7.5) for a typed message. */
  popupMillis(text, isEmoji) {
    return isEmoji ? 3000 : 5000 + Math.min(170, Math.max(0, text.length - 30)) * 15;
  },
  clean(raw) { return String(raw || "").trim().slice(0, 200); }
};

// A basic word filter: common swear words (English and Hindi in English letters) are shown as stars.
const BAD_WORDS = [
  "fuck", "fucking", "fucker", "motherfucker", "shit", "bitch", "bastard", "asshole", "dick",
  "cunt", "slut", "whore", "pussy",
  "chutiya", "chutiye", "madarchod", "maderchod", "behenchod", "bhenchod", "bhosdike", "bhosdi",
  "gandu", "randi", "harami", "lund", "lauda", "loda", "chod"
];
const BAD_WORD_PATTERN = new RegExp("\\b(" + BAD_WORDS.slice().sort((a, b) => b.length - a.length).join("|") + ")\\b", "gi");
export function mask(text) {
  return String(text).replace(BAD_WORD_PATTERN, w => w.charAt(0) + "*".repeat(w.length - 1));
}

/** How the computer players react (smug, delighted, crying), and how often. */
export const BotReactions = {
  pools: {
    WON_TRICK: ["😏", "😎", "😜", "😉"],
    WON_TEN: ["🤑", "😎", "🎉", "😏"],
    LOST_TEN: ["😭", "😢", "😡", "😤"],
    LOST_TRICK: ["🙄", "😅", "😐"],
    SET_POWER: ["😈", "😎", "💪"],
    WON_GAME: ["🎉", "😎", "🤑"],
    LOST_GAME: ["😭", "😢", "😤"]
  },
  chance: { WON_TRICK: 0.45, LOST_TRICK: 0.20, WON_TEN: 1, LOST_TEN: 1, SET_POWER: 0.8, WON_GAME: 1, LOST_GAME: 1 },
  /** The emoji for this event, or null when the computer stays quiet this time. */
  pick(event) {
    if (Math.random() >= this.chance[event]) return null;
    const pool = this.pools[event];
    return pool[Math.floor(Math.random() * pool.length)];
  }
};

let reactionCounter = 0;

export class Chat {
  constructor(onChange) {
    this.onChange = onChange;
    this.roomCode = null;
    this.myUid = "";
    this.myName = "";
    this.stopListening = null;
    this.reset();
  }

  changed() { this.onChange && this.onChange(); }

  reset() {
    this.messages = [];
    this.allMessages = [];
    this.unread = 0;
    this.panelOpen = false;
    this.error = null;
    this.notice = null;
    /** Emoji and typed messages popping up over the seats: { id, seat, emoji, message, senderName }. */
    this.reactions = [];
    this.seen = new Set();
    this.gotHistory = false;
  }

  get showOthers() { return localStorage.getItem("das_phabi_show_chat") !== "0"; }

  setShowOthers(show) {
    localStorage.setItem("das_phabi_show_chat", show ? "1" : "0");
    if (!show) this.unread = 0;
    this.messages = this.visible(this.allMessages);
    this.changed();
  }

  get blocked() {
    try { return new Set(JSON.parse(localStorage.getItem("das_phabi_blocked_" + this.myUid) || "[]")); } catch (e) { return new Set(); }
  }

  saveBlocked(set) {
    localStorage.setItem("das_phabi_blocked_" + this.myUid, JSON.stringify([...set]));
    this.messages = this.visible(this.allMessages);
    const hidden = new Set(this.allMessages.filter(m => set.has(m.uid)).map(m => m.id));
    this.reactions = this.reactions.filter(r => !hidden.has(r.id));
    this.changed();
  }

  visible(list) {
    const blocked = this.blocked;
    return list.filter(m => !blocked.has(m.uid)).map(m => m.kind === "text" ? { ...m, text: mask(m.text) } : m);
  }

  /** Starts listening to the room's chat (only seated players may read it). Safe to call again. */
  async start(code, uid, name) {
    this.myUid = uid;
    this.myName = name;
    if (this.roomCode === code && this.stopListening) return;
    this.stop();
    this.roomCode = code;
    const { db, F } = await firebase();
    if (this.roomCode !== code) return;
    const q = F.query(F.collection(db, "rooms", code, "chat"), F.orderBy("createdAt"), F.limitToLast(100));
    this.stopListening = F.onSnapshot(q, { includeMetadataChanges: true }, snap => {
      if (this.roomCode !== code) return;
      this.handleIncoming(snap);
    }, () => {
      this.error = "Chat is not available right now.";
      this.stopListening = null;
      this.changed();
    });
  }

  stop() {
    if (this.stopListening) this.stopListening();
    this.stopListening = null;
    this.roomCode = null;
    this.reset();
  }

  handleIncoming(snap) {
    // The first answer from the browser's own cache can be out of date: wait for the server's.
    if (!this.gotHistory && snap.metadata.fromCache) return;
    const list = [];
    snap.docs.forEach(d => {
      const x = d.data({ serverTimestamps: "estimate" });
      if (typeof x.uid !== "string" || typeof x.text !== "string") return;
      list.push({ id: d.id, uid: x.uid, name: String(x.name || ""), seat: Number(x.seat), kind: x.kind === "emoji" ? "emoji" : "text", text: x.text });
    });
    this.allMessages = list;
    const shown = this.visible(list);
    const fresh = shown.filter(m => !this.seen.has(m.id));
    list.forEach(m => this.seen.add(m.id));
    this.messages = shown;
    if (!this.gotHistory) {
      // Everything already in the room when we arrived is history: no bubbles, no badge.
      this.gotHistory = true;
      this.changed();
      return;
    }
    for (const m of fresh) {
      if (m.kind === "emoji") {
        this.showReaction(m);
      } else {
        // A typed message pops up over the sender's seat so everyone at the table can read it.
        if (this.showOthers || m.uid === this.myUid) this.showReaction(m);
        if (this.showOthers && m.uid !== this.myUid && !this.panelOpen) this.unread++;
      }
    }
    this.changed();
  }

  showReaction(m) {
    const isEmoji = m.kind === "emoji";
    const r = isEmoji
      ? { id: m.id, seat: m.seat, emoji: m.text }
      : { id: m.id, seat: m.seat, emoji: "", message: m.text, senderName: m.uid === this.myUid ? "You" : m.name };
    this.reactions.push(r);
    setTimeout(() => {
      this.reactions = this.reactions.filter(x => x !== r);
      this.changed();
    }, ChatRules.popupMillis(m.text, isEmoji));
  }

  openPanel() { this.panelOpen = true; this.unread = 0; this.error = null; this.changed(); }
  closePanel() { this.panelOpen = false; this.changed(); }

  /** Sends a typed message. Returns true if it was accepted (so the text box can be cleared). */
  sendText(raw, seat) { return this.send("text", ChatRules.clean(raw), seat); }

  react(emoji, seat) { return this.send("emoji", emoji, seat); }

  send(kind, text, seat) {
    if (!this.roomCode) return false;
    if (seat === null || seat === undefined) { this.error = "Take a seat to chat."; this.changed(); return false; }
    if (!text) return false;
    const now = Date.now();
    if (now - (this.lastSentAt || 0) < ChatRules.EMOJI_GAP_MILLIS || (kind === "text" && now - (this.lastTextAt || 0) < ChatRules.TEXT_GAP_MILLIS)) {
      this.error = "Please wait a moment before sending again.";
      this.changed();
      return false;
    }
    this.lastSentAt = now;
    if (kind === "text") this.lastTextAt = now;
    this.error = null;
    this.write(this.myName, seat, kind, text).catch(() => {
      this.error = "Could not send. Check your connection.";
      this.changed();
    });
    return true;
  }

  /**
   * Online, the host plays the computer seats, so the host also sends their reactions, as the
   * "Computer" in that seat, so every player sees the bubble over the right seat.
   */
  sendAsComputer(seat, emoji) {
    if (!this.roomCode) return;
    const now = Date.now();
    if (now - (this.lastComputerSentAt || 0) < 1500) return;
    this.lastComputerSentAt = now;
    this.write("Computer", seat, "emoji", emoji).catch(() => {});
  }

  async write(name, seat, kind, text) {
    const code = this.roomCode;
    const { db, F } = await firebase();
    // The message and the seat's "last sent" time go in one write (the rules allow one per second per seat).
    const batch = F.writeBatch(db);
    batch.set(F.doc(F.collection(db, "rooms", code, "chat")), {
      uid: this.myUid, name, seat, seatKey: String(seat), kind, text, createdAt: F.serverTimestamp()
    });
    batch.set(F.doc(db, "rooms", code, "chatLimit", String(seat)), { last: F.serverTimestamp() });
    await batch.commit();
  }

  /** Reports a message (stored for the owner to read in the Firebase console). */
  async report(messageId) {
    const original = this.allMessages.find(m => m.id === messageId);
    if (!original || !this.roomCode) return;
    try {
      const { db, F } = await firebase();
      await F.addDoc(F.collection(db, "reports"), {
        reporter: this.myUid, reported: original.uid, reportedName: original.name, room: this.roomCode,
        messageId: original.id, text: original.text.slice(0, 200), createdAt: F.serverTimestamp()
      });
      this.notice = "Thanks. The message was reported.";
    } catch (e) {
      this.notice = "Could not send the report. Check your connection.";
    }
    this.changed();
  }

  /** Hides everything from this player for this account: messages, bubbles and voice. */
  block(uid) {
    if (!uid || uid === this.myUid) return;
    const set = this.blocked;
    set.add(uid);
    this.saveBlocked(set);
    this.notice = "Blocked. You will not see or hear this player.";
    this.changed();
  }

  unblockAll() {
    this.saveBlocked(new Set());
    this.notice = "Everyone is unblocked.";
    this.changed();
  }
}

/** Makes a reaction id for offline computer bubbles. */
export function localReactionId() { return "computer-" + (++reactionCounter); }
