// Online rooms in Firestore: create, join, sit, add a computer, start, Continue, leave. The same
// documents and fields as the Android app (OnlineRepository + OnlineViewModel), so web and Android
// players sit in the same rooms. The Firestore rules decide who may write what.

import { firebase } from "./firebase.js";

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
export const TEAM_NAMES = [
  "Tiger", "Raj", "Maharaja", "Ace Rani", "Lucky Raj", "Jack Joker",
  "Card Shark", "Diamond Dev", "Heart Hero", "Club King", "Royal Ace", "Spade Star"
];

/** Room codes avoid look-alike characters (no 0, O, 1, I). */
export function newRoomCode() {
  const box = new Uint32Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(box);
  return Array.from(box, v => ROOM_ALPHABET[v % ROOM_ALPHABET.length]).join("");
}

export function cleanCode(input) {
  return String(input || "").toUpperCase().split("").filter(c => ROOM_ALPHABET.includes(c)).join("").slice(0, ROOM_CODE_LENGTH);
}

/** Pulls the room code out of pasted text such as a whole WhatsApp message. */
export function extractCode(text) {
  const re = /(?<![A-Za-z0-9])[A-HJ-NP-Za-hj-np-z2-9]{6}(?![A-Za-z0-9])/g;
  const found = String(text || "").match(re);
  return found ? found[found.length - 1].toUpperCase() : cleanCode(text);
}

export function pickTeamNames(count) {
  const pool = TEAM_NAMES.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

/** A short, friendly message for a failed online action. */
export function friendlyOnlineMessage(error) {
  const code = (error && error.code) || "";
  if (code === "permission-denied") return "Not allowed. The seat may already be taken, or the Firestore rules have not been published yet.";
  if (code === "unavailable") return "No internet connection. Please check it and try again.";
  if (error && error.friendly) return error.message;
  if (error && error.message && !code) return error.message;
  return "Something went wrong. Please try again.";
}

function friendly(message) {
  const e = new Error(message);
  e.friendly = true;
  return e;
}

function toRoom(snap) {
  if (!snap.exists()) return null;
  const d = snap.data();
  if (typeof d.hostUid !== "string" || d.seed === undefined || d.seed === null) return null;
  return {
    code: snap.id,
    hostUid: d.hostUid,
    hostName: d.hostName || "",
    status: d.status || "lobby",
    team1Name: (d.team1Name || "").trim() || "Team 1",
    team2Name: (d.team2Name || "").trim() || "Team 2",
    game: Number(d.game || 1),
    voiceToken: d.voiceToken || null
  };
}

function toSeat(snap) {
  const seat = Number(snap.id);
  if (!Number.isInteger(seat)) return null;
  const d = snap.data();
  return { seat, uid: d.uid || "", name: (d.name || "").trim() || "Player", isBot: d.isBot === true };
}

/** "Raj", "Raj and Priya", "Raj, Priya and Asha". */
export function joinNames(names) {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

export const Rematch = {
  waitingFor(seats, readyGame, game) {
    return seats.filter(s => !s.isBot && readyGame[s.seat] !== game).sort((a, b) => a.seat - b.seat);
  },
  emptySeats(seats) {
    return [0, 1, 2, 3].filter(n => !seats.some(s => s.seat === n));
  },
  everyoneReady(seats, readyGame, game) {
    return this.emptySeats(seats).length === 0 && this.waitingFor(seats, readyGame, game).length === 0;
  }
};

/** Creating, joining and filling an online room, and Continue after a game. */
export class Rooms {
  constructor(onChange) {
    this.onChange = onChange;
    this.reset();
  }

  reset() {
    this.room = null;
    this.seats = [];
    this.busy = false;
    this.error = null;
    this.myUid = "";
    this.myName = "";
    this.readyGame = {};
    this.continuedFromGame = 0;
    this.stopRoom = null;
    this.stopSeats = null;
    this.stopReady = null;
  }

  changed() { this.onChange && this.onChange(); }

  get mySeat() {
    const s = this.seats.find(x => x.uid === this.myUid && !x.isBot);
    return s ? s.seat : null;
  }

  get isHost() {
    return !!this.myUid && !!this.room && this.room.hostUid === this.myUid;
  }

  clearError() { this.error = null; this.changed(); }

  async busyRun(block) {
    this.error = null;
    this.busy = true;
    this.changed();
    try {
      await block();
    } catch (e) {
      console.warn(e);
      this.error = friendlyOnlineMessage(e);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  async refs() {
    const { db, F } = await firebase();
    const roomDoc = code => F.doc(db, "rooms", code);
    const seatsOf = code => F.collection(db, "rooms", code, "seats");
    const seatDoc = (code, seat) => F.doc(db, "rooms", code, "seats", String(seat));
    const readyOf = code => F.collection(db, "rooms", code, "ready");
    return { db, F, roomDoc, seatsOf, seatDoc, readyOf };
  }

  createRoom(user) {
    return this.busyRun(async () => {
      const { F, roomDoc, seatDoc } = await this.refs();
      const teams = pickTeamNames(2);
      for (let attempt = 0; attempt !== 6; attempt++) {
        const code = newRoomCode();
        if ((await F.getDoc(roomDoc(code))).exists()) continue;
        // The game server shuffles: no shuffle number is stored in the room (seed stays 0).
        await F.setDoc(roomDoc(code), {
          hostUid: user.uid,
          hostName: user.displayName,
          seed: 0,
          status: "lobby",
          team1Name: teams[0],
          team2Name: teams[1],
          game: 1,
          createdAt: F.serverTimestamp()
        });
        // By house rule the host always sits in seat 2 (the seat opposite seat 0).
        await F.setDoc(seatDoc(code, 2), { uid: user.uid, name: user.displayName, isBot: false });
        this.myUid = user.uid;
        this.myName = user.displayName;
        this.seats = [{ seat: 2, uid: user.uid, name: user.displayName, isBot: false }];
        this.room = { code, hostUid: user.uid, hostName: user.displayName, status: "lobby", team1Name: teams[0], team2Name: teams[1], game: 1, voiceToken: null };
        this.observe(code);
        return;
      }
      throw friendly("Could not create a room. Please try again.");
    });
  }

  joinRoom(rawCode, user) {
    const code = extractCode(rawCode);
    if (code.length !== ROOM_CODE_LENGTH) {
      this.error = "Room codes have " + ROOM_CODE_LENGTH + " letters and numbers.";
      this.changed();
      return;
    }
    return this.busyRun(async () => {
      const { F, roomDoc, seatsOf } = await this.refs();
      const found = toRoom(await F.getDoc(roomDoc(code)));
      if (!found) throw friendly("No room found with that code.");
      const current = (await F.getDocs(seatsOf(code))).docs.map(toSeat).filter(Boolean);
      const alreadyIn = current.some(s => s.uid === user.uid && !s.isBot);
      if (found.status === "closed") throw friendly("That room has been closed.");
      if (found.status === "playing" && !alreadyIn) throw friendly("That game has already started.");
      if (!alreadyIn && current.length >= 4) throw friendly("That room is full.");
      this.myUid = user.uid;
      this.myName = user.displayName;
      this.seats = current;
      this.room = found;
      this.observe(code);
    });
  }

  async observe(code) {
    this.stopAll();
    this.continuedFromGame = 0;
    const { F, roomDoc, seatsOf } = await this.refs();
    this.stopRoom = F.onSnapshot(roomDoc(code), snap => {
      const latest = toRoom(snap);
      if (latest && this.room && this.room.code === code) this.room = latest;
      this.maybeStartNextGame();
      this.changed();
    }, e => { this.error = friendlyOnlineMessage(e); this.changed(); });
    this.stopSeats = F.onSnapshot(seatsOf(code), snap => {
      if (!this.room || this.room.code !== code) return;
      this.seats = snap.docs.map(toSeat).filter(Boolean);
      this.watchReadyWhenSeated(code);
      this.maybeStartNextGame();
      this.changed();
    }, e => { this.error = friendlyOnlineMessage(e); this.changed(); });
    // Continue marks can only be read by seated players: the listener starts once you have a seat.
    this.watchReadyWhenSeated(code);
  }

  async watchReadyWhenSeated(code) {
    if (this.mySeat === null || this.stopReady) return;
    const { F, readyOf } = await this.refs();
    if (this.stopReady) return;
    this.stopReady = F.onSnapshot(readyOf(code), snap => {
      const ready = {};
      snap.docs.forEach(d => {
        const seat = Number(d.id);
        const game = d.data().game;
        if (Number.isInteger(seat) && typeof game === "number") ready[seat] = game;
      });
      this.readyGame = ready;
      this.maybeStartNextGame();
      this.changed();
    }, () => {
      // Not seated (any more) or the rules are not published yet: tried again on the next seat change.
      if (this.stopReady) { this.stopReady(); }
      this.stopReady = null;
    });
  }

  stopAll() {
    for (const stop of [this.stopRoom, this.stopSeats, this.stopReady]) if (stop) stop();
    this.stopRoom = this.stopSeats = this.stopReady = null;
  }

  isReadyAfter(game) {
    const seat = this.mySeat;
    return seat !== null && this.readyGame[seat] === game;
  }

  /** "Continue" at the end of an online game: this player wants to play the next game in this room. */
  markReady(game) {
    const room = this.room;
    const seat = this.mySeat;
    if (!room || seat === null) return;
    return this.busyRun(async () => {
      const { F, db } = await this.refs();
      await F.setDoc(F.doc(db, "rooms", room.code, "ready", String(seat)), { uid: this.myUid, game, at: F.serverTimestamp() });
    });
  }

  /** Host only: puts a computer player in every empty seat (someone left after the game). */
  fillEmptySeatsWithComputers() {
    const room = this.room;
    if (!room || !this.isHost) return;
    const empty = Rematch.emptySeats(this.seats);
    return this.busyRun(async () => {
      for (const seat of empty) await this.writeComputer(room.code, seat);
    });
  }

  async writeComputer(code, seat) {
    const { F, seatDoc } = await this.refs();
    await F.setDoc(seatDoc(code, seat), { uid: this.myUid, name: "Computer", isBot: true });
  }

  /** On the host's device: everybody tapped Continue and every seat is filled, so start the next game. */
  async maybeStartNextGame() {
    const current = this.room;
    if (!current || !this.isHost || current.status !== "playing") return;
    if (this.continuedFromGame >= current.game) return;
    if (!Rematch.everyoneReady(this.seats, this.readyGame, current.game)) return;
    this.continuedFromGame = current.game;
    try {
      const { F, roomDoc } = await this.refs();
      await F.updateDoc(roomDoc(current.code), { game: current.game + 1, seed: 0 });
    } catch (e) {
      this.continuedFromGame = 0; // try again on the next update
      this.error = friendlyOnlineMessage(e);
      this.changed();
    }
  }

  /** Host only, during a game: a computer takes over [seat], only if that player has left the room. */
  replaceWithComputer(seat) {
    const room = this.room;
    if (!room || !this.isHost || seat === this.mySeat) return;
    if (this.seats.some(s => s.seat === seat)) return; // that player is still in the room
    return this.busyRun(async () => {
      const { F, seatDoc } = await this.refs();
      const ref = seatDoc(room.code, seat);
      if ((await F.getDoc(ref)).exists()) await F.deleteDoc(ref);
      await this.writeComputer(room.code, seat);
    });
  }

  claimSeat(seat) {
    const room = this.room;
    if (!room) return;
    return this.busyRun(async () => {
      const { F, seatDoc } = await this.refs();
      await F.setDoc(seatDoc(room.code, seat), { uid: this.myUid, name: this.myName, isBot: false });
    });
  }

  addComputer(seat) {
    const room = this.room;
    if (!room) return;
    return this.busyRun(() => this.writeComputer(room.code, seat));
  }

  removeSeat(seat) {
    const room = this.room;
    if (!room) return;
    return this.busyRun(async () => {
      const { F, seatDoc } = await this.refs();
      await F.deleteDoc(seatDoc(room.code, seat));
    });
  }

  /** Host only: starts the game for everybody (all four seats must be filled). */
  startGame() {
    const room = this.room;
    if (!room || !this.isHost || this.seats.length < 4) return;
    return this.busyRun(async () => {
      const { F, roomDoc } = await this.refs();
      await F.updateDoc(roomDoc(room.code), { status: "playing" });
    });
  }

  /**
   * Leaves the room. Leaving frees your seat (in the middle of a game too, so the host can let a
   * computer take it), and the host leaving closes the room for everybody.
   */
  leaveRoom() {
    const current = this.room;
    const uid = this.myUid;
    const seat = this.mySeat;
    this.stopAll();
    this.room = null;
    this.seats = [];
    this.readyGame = {};
    this.error = null;
    this.changed();
    if (current && (current.status === "lobby" || current.status === "playing")) {
      (async () => {
        try {
          const { F, roomDoc, seatDoc } = await this.refs();
          if (current.hostUid === uid) await F.updateDoc(roomDoc(current.code), { status: "closed" });
          else if (seat !== null) await F.deleteDoc(seatDoc(current.code, seat));
        } catch (e) { /* best effort */ }
      })();
    }
  }

  /** Everything the game needs to start, or null if the table is not complete yet. */
  buildConfig() {
    const room = this.room;
    const mine = this.mySeat;
    if (!room || mine === null || this.seats.length < 4) return null;
    const names = [];
    for (let i = 0; i !== 4; i++) {
      const s = this.seats.find(x => x.seat === i);
      if (!s) return null;
      names.push(s.name);
    }
    return {
      roomCode: room.code,
      mySeat: mine,
      hostSeat: 2,
      isHost: this.isHost,
      team1Name: room.team1Name,
      team2Name: room.team2Name,
      seatNames: names,
      botSeats: this.seats.filter(s => s.isBot).map(s => s.seat),
      game: room.game
    };
  }
}
