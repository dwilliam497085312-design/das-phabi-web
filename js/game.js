// The game on screen, offline and online: a faithful copy of the Android app's GameViewModel.
//
// OFFLINE: you are seat 0, your partner (the host) is seat 2, and the three computer seats play by
// themselves. The rules are engine.js, the very same file the game server uses.
//
// ONLINE: the game server runs the game. It shuffles, deals, checks every move and plays the computer
// seats; each player is sent only their own cards. This browser copies the server's messages into
// its table and plays the same animations as offline.

import * as E from "./engine.js";
import { GameServerConnection } from "./server.js";
import { pickTeamNames } from "./rooms.js";
import { BotReactions } from "./chat.js";

const CARD_PAUSE_MILLIS = 900;  // pause before another player's card is shown online
const SHUFFLE_MILLIS = 5000;    // the shuffle show before the deal
export const HIDDEN = "HIDDEN"; // a card the server did not reveal (always drawn face down)

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const now = () => Date.now();

/** Copies what the server says this player may see into a table state (other hands face down). */
function mirror(view, names, mySeat) {
  const trickCount = view.trickWinners ? view.trickWinners.length : 0;
  return {
    players: names.map((name, seat) => ({
      seat,
      name,
      hand: seat === mySeat ? view.myHand.slice() : new Array(view.handCounts[seat] || 0).fill(HIDDEN)
    })),
    teams: view.teams.map(t => ({ ...t })),
    deck: new Array(view.deckCount || 0).fill(HIDDEN),
    phase: view.phase,
    startingSeat: view.startingSeat || 0,
    turn: view.turn,
    referenceSuit: view.referenceSuit,
    powerSuit: view.powerSuit,
    powerSelector: view.powerSelector,
    completedTricks: (view.trickWinners || []).map((winner, i) =>
      i === trickCount - 1 && view.lastTrick ? { winner, plays: view.lastTrick.plays || [] } : { winner, plays: [] }),
    trick: (view.trick || []).map(p => ({ seat: p.seat, card: p.card })),
    ledSuit: view.ledSuit,
    earlyWinTeam: view.earlyWinTeam,
    endedEarly: !!view.endedEarly,
    winnerTeam: view.winnerTeam,
    isDraw: !!view.isDraw
  };
}

export class Game {
  constructor(onChange, sounds) {
    this.onChange = onChange;
    this.sounds = sounds;
    this.playerName = "You";
    this.epoch = 0;
    this.jobs = {};
    this.flightId = 0;
    this.resetUi();
    this.st = null; // null while on the home page
  }

  changed() { this.onChange && this.onChange(); }

  // ----- small helpers for timed steps that can be cancelled -----
  job(slot) { const t = { epoch: this.epoch }; this.jobs[slot] = t; return t; }
  alive(slot, t) { return this.jobs[slot] === t && t.epoch === this.epoch; }
  cancel(slot) { this.jobs[slot] = null; }

  resetUi() {
    this.epoch++;
    this.jobs = {};
    if (this.server) this.server.close();
    this.server = null;
    this.serverQueue = [];
    this.waitingForFirstDeal = false;
    this.pacing = false;
    this.lastShownAt = 0;
    this.online = null; // { roomCode, isHost, botSeats:Set, game, names }
    this.onlineGame = 0;
    this.publishing = false;
    this.dealingRemainder = false;
    this.mySeat = 0;
    this.amHost = true;
    this.celebrationStage = 0;
    this.celebrationWinnerSeats = [];
    this.powerAnnouncementVisible = false;
    this.collectingTrick = null;
    this.collectingToWinner = false;
    this.isShuffling = false;
    this.isOpeningSequence = false;
    this.openingDealProgress = -1;
    this.flights = [];
    this.lastRejectionMessage = null;
    this.lastTrickMessage = null;
    this.connectionProblem = null;
    this.botReactions = [];        // offline: computer emoji bubbles over their seats
    this.lastComputerReactionAt = 0;
  }

  get isOnline() { return this.online !== null; }

  setPlayerName(name) { this.playerName = (name && name.trim()) || "You"; }

  /** Where a seat is drawn, relative to you: 0 = bottom (you), 1 = right, 2 = top (partner), 3 = left. */
  relSeat(seat) { return (seat - this.mySeat + 4) % 4; }

  // ------------------------------------------------------------------------------------------
  // Starting and leaving
  // ------------------------------------------------------------------------------------------

  /** A brand-new offline match: shuffle show, then the deal, then play. */
  startNewGame() {
    this.resetUi();
    const teams = pickTeamNames(2);
    this.st = E.newFourPlayerMatch([this.playerName, "Opponent", "Partner", "Opponent"], 2, teams[0], teams[1]);
    E.startMatch(this.st, E.secureRandom);
    this.changed();
    this.runOpeningSequence();
  }

  /** Starts (or re-joins) an online match. The game server deals; this browser draws what it sends. */
  startOnlineGame(config, getToken) {
    this.resetUi();
    this.online = {
      roomCode: config.roomCode,
      isHost: config.isHost,
      botSeats: new Set(config.botSeats),
      game: config.game,
      names: config.seatNames
    };
    this.onlineGame = config.game;
    this.mySeat = config.mySeat;
    this.amHost = config.isHost;
    // No local shuffle: until the server's first message the table shows the shuffle.
    this.st = E.newFourPlayerMatch(config.seatNames, config.hostSeat, config.team1Name, config.team2Name);
    this.waitingForFirstDeal = true;
    this.onlineShuffleStartedAt = now();
    this.isOpeningSequence = true;
    this.isShuffling = true;
    this.openingDealProgress = 0;
    this.shuffleSound();
    this.changed();
    this.server = new GameServerConnection(
      config.roomCode, config.mySeat, getToken,
      msg => this.onServerMessage(msg),
      problem => { this.connectionProblem = problem; this.changed(); }
    );
    this.server.start();
  }

  /** Leaves the game and returns to the home page. */
  endGame() {
    this.resetUi();
    this.st = null;
    this.changed();
  }

  // ------------------------------------------------------------------------------------------
  // The opening: shuffle show and the five-card deal
  // ------------------------------------------------------------------------------------------

  shuffleSound() {
    const t = this.job("shuffleSound");
    (async () => {
      while (this.alive("shuffleSound", t) && this.isShuffling) {
        this.sounds.deal();
        await sleep(170);
      }
    })();
  }

  async runOpeningSequence(shuffleStartedAt = now()) {
    this.cancel("bots");
    const t = this.job("opening");
    this.isOpeningSequence = true;
    this.isShuffling = true;
    this.openingDealProgress = 0;
    this.shuffleSound();
    this.changed();
    await sleep(Math.min(SHUFFLE_MILLIS, Math.max(0, SHUFFLE_MILLIS - (now() - shuffleStartedAt))));
    if (!this.alive("opening", t)) return;
    this.isShuffling = false;
    const s = this.st;
    const total = s.players.reduce((n, p) => n + p.hand.length, 0);
    for (let i = 1; i <= total; i++) {
      const seat = (s.startingSeat + (i - 1)) % s.players.length;
      this.openingDealProgress = i;
      this.sounds.deal();
      this.launchFlight(seat);
      this.changed();
      await sleep(110);
      if (!this.alive("opening", t)) return;
    }
    await sleep(250);
    if (!this.alive("opening", t)) return;
    this.openingDealProgress = -1;
    this.isOpeningSequence = false;
    this.changed();
    this.lastShownAt = now();
    this.drainMoves();
    this.scheduleBots();
  }

  /** How many cards of a seat's hand to show (hands fill up card by card during the opening deal). */
  visibleCardCount(seat) {
    const s = this.st;
    if (!s) return 0;
    const actual = s.players[seat].hand.length;
    const p = this.openingDealProgress;
    if (p < 0) return actual;
    const n = s.players.length;
    const order = (seat - s.startingSeat + n) % n;
    const dealt = Math.floor(p / n) + (order < p % n ? 1 : 0);
    return Math.min(dealt, actual);
  }

  launchFlight(seat) {
    const flight = { id: this.flightId++, rel: this.relSeat(seat) };
    this.flights.push(flight);
    setTimeout(() => {
      const i = this.flights.indexOf(flight);
      if (i >= 0) this.flights.splice(i, 1);
    }, 350);
  }

  // ------------------------------------------------------------------------------------------
  // Playing a card
  // ------------------------------------------------------------------------------------------

  onCardTapped(card) {
    const s = this.st;
    if (!s) return;
    const seat = this.mySeat;
    this.lastRejectionMessage = null;
    if (this.isOpeningSequence || this.collectingTrick) return; // wait for the deal / the trick to slide away
    if (seat !== s.turn) {
      this.lastRejectionMessage = "Please wait for your turn.";
      this.changed();
      return;
    }
    if (s.phase !== E.Phase.POWER_SELECTION_TRICKS && s.phase !== E.Phase.NORMAL_PLAY) {
      this.lastRejectionMessage = "No moves can be played right now.";
      this.changed();
      return;
    }
    const why = E.whyNot(s, seat, card);
    if (why) {
      this.lastRejectionMessage = why;
      this.changed();
      return;
    }
    if (this.online) {
      // Online: checked here for instant feedback; the server checks it again and tells everyone.
      if (this.publishing) return;
      if (!this.server || !this.server.send({ type: "play", card })) {
        this.lastRejectionMessage = "Not connected to the game. Reconnecting…";
        this.changed();
        return;
      }
      this.publishing = true;
      setTimeout(() => { this.publishing = false; }, 6000);
      return;
    }
    const result = E.playCard(s, seat, card, E.secureRandom);
    this.applyResult(result.ok ? result.trick : null, result.ok ? null : result.error);
    this.scheduleBots();
  }

  submitHostDecision(value) {
    if (this.online) {
      if (!this.amHost) return;
      if (!this.server || !this.server.send({ type: "decision", value })) {
        this.lastRejectionMessage = "Not connected to the game. Reconnecting…";
        this.changed();
      }
      return;
    }
    E.submitHostDecision(this.st, value);
    this.changed();
    if (this.st.phase === E.Phase.COMPLETED) this.startCelebration();
    this.scheduleBots();
  }

  applyResult(trick, error = null) {
    if (error) {
      this.lastRejectionMessage = error;
    } else {
      this.sounds.play();
      if (trick) {
        const s = this.st;
        const team = s.teams.find(t => t.seats.includes(trick.winner));
        this.lastTrickMessage = team.name + " (" + s.players[trick.winner].name + ") won the last trick";
        this.startTrickCollection(trick);
      }
    }
    this.changed();
  }

  /** Keeps the four played cards on the table for a moment, then slides them to the winner. */
  async startTrickCollection(trick) {
    const mood = this.job("mood");
    setTimeout(() => { if (this.alive("mood", mood)) this.reactToTrick(trick); }, 700);
    const t = this.job("collect");
    this.collectingTrick = trick;
    this.collectingToWinner = false;
    await sleep(1000);
    if (!this.alive("collect", t)) return;
    this.collectingToWinner = true;
    this.sounds.deal();
    this.changed();
    await sleep(550);
    if (!this.alive("collect", t)) return;
    this.collectingTrick = null;
    this.collectingToWinner = false;
    this.lastShownAt = now();
    const s = this.st;
    if (s.phase === E.Phase.COMPLETED) {
      this.startCelebration();
      this.changed();
      return;
    }
    if (s.phase === E.Phase.POWER_SELECTION_TRICKS && s.completedTricks.length === 0) {
      // Nobody failed to follow suit in five tricks: the cards were reshuffled and dealt again.
      this.runOpeningSequence();
      return;
    }
    if (s.phase === E.Phase.DEALING_REMAINDER && !this.dealingRemainder) {
      this.reactToPowerSuit();
      this.powerAnnouncementVisible = true;
      if (this.online) {
        // Online: nobody waits for anybody. The deal continues by itself after a moment.
        setTimeout(() => { if (this.alive("collect", t)) this.onPowerAnnouncementContinue(); }, 3000);
      }
    }
    this.changed();
    this.drainMoves();
    this.scheduleBots();
  }

  /** "Continue — deal the rest" on the power-suit sign: the rest of the deck, one card at a time. */
  async onPowerAnnouncementContinue() {
    if (!this.powerAnnouncementVisible) return;
    this.powerAnnouncementVisible = false;
    if (this.online) {
      // Online: the server has already dealt the rest; show this player's share of it.
      const i = this.serverQueue.findIndex(m => m.event && m.event.kind === "remainder");
      if (i >= 0) {
        const remainder = this.serverQueue.splice(i, 1)[0];
        this.animateRemainder(remainder);
      }
      this.changed();
      return;
    }
    const t = this.job("deal");
    this.dealingRemainder = true;
    try {
      await sleep(300);
      while (this.alive("deal", t) && this.st.phase === E.Phase.DEALING_REMAINDER) {
        const dealt = E.dealNextRemainderCard(this.st);
        if (dealt) {
          this.sounds.deal();
          this.launchFlight(dealt.seat);
        }
        this.changed();
        if (this.st.phase !== E.Phase.DEALING_REMAINDER) break;
        await sleep(120);
      }
    } finally {
      this.dealingRemainder = false;
    }
    if (!this.alive("deal", t)) return;
    this.changed();
    this.drainMoves();
    this.scheduleBots();
  }

  /** Two seconds of flowers, horns and bells, then a flower burst; the result shows after it. */
  async startCelebration() {
    const s = this.st;
    const winner = s.teams.find(t => t.serial === s.winnerTeam);
    if (s.isDraw || !winner) return;
    this.reactToGameEnd(winner.serial);
    this.celebrationWinnerSeats = winner.seats.slice();
    const t = this.job("celebration");
    this.celebrationStage = 1;
    this.changed();
    (async () => {
      const steps = [["horn", 300], ["bell", 300], ["horn", 350], ["bell", 350], ["bell", 300], ["horn", 0]];
      for (const [sound, wait] of steps) {
        if (!this.alive("celebration", t)) return;
        sound === "horn" ? this.sounds.horn() : this.sounds.bell();
        await sleep(wait);
      }
    })();
    await sleep(2000);
    if (!this.alive("celebration", t)) return;
    this.celebrationStage = 2;
    this.sounds.horn();
    this.sounds.bell();
    this.changed();
    await sleep(800);
    if (!this.alive("celebration", t)) return;
    this.celebrationStage = 0;
    this.changed();
  }

  // ------------------------------------------------------------------------------------------
  // Computer reactions (emoji over their seats), like the app
  // ------------------------------------------------------------------------------------------

  /** The seats this browser speaks for: offline every computer, online the host's computers. */
  computerSeats() {
    if (!this.st) return [];
    if (!this.online) return [0, 1, 2, 3].filter(x => x !== this.mySeat);
    return this.online.isHost ? [...this.online.botSeats] : [];
  }

  showComputerReaction(seat, emoji, force = false) {
    const t = now();
    if (!force && t - this.lastComputerReactionAt < 3500) return;
    this.lastComputerReactionAt = t;
    if (this.online) {
      if (this.computerReactionSender) this.computerReactionSender(seat, emoji);
      return;
    }
    const r = { id: "computer-" + (++this.flightId), seat, emoji };
    this.botReactions.push(r);
    this.changed();
    const epoch = this.epoch;
    setTimeout(() => {
      if (this.epoch !== epoch) return;
      this.botReactions = this.botReactions.filter(x => x !== r);
      this.changed();
    }, 3000);
  }

  teamSerialOf(seat) { return this.st.teams.find(t => t.seats.includes(seat)).serial; }

  /** After a trick, the computers react from their own team's point of view, but only one speaks. */
  reactToTrick(trick) {
    const seats = this.computerSeats();
    if (!seats.length || !this.st) return;
    const winnerSerial = this.teamSerialOf(trick.winner);
    const tens = trick.plays.filter(p => E.rankOf(p.card) === "TEN").length;
    for (const seat of seats.sort(() => Math.random() - 0.5)) {
      const wonIt = this.teamSerialOf(seat) === winnerSerial;
      const event = wonIt ? (tens > 0 ? "WON_TEN" : "WON_TRICK") : (tens > 0 ? "LOST_TEN" : "LOST_TRICK");
      const emoji = BotReactions.pick(event);
      if (!emoji) continue;
      this.showComputerReaction(seat, emoji);
      return;
    }
  }

  reactToPowerSuit() {
    const selector = this.st.powerSelector;
    if (selector === null || selector === undefined || !this.computerSeats().includes(selector)) return;
    const emoji = BotReactions.pick("SET_POWER");
    if (emoji) this.showComputerReaction(selector, emoji, true);
  }

  /** When the game ends, one computer on the winning team gloats and one on the losing team cries. */
  reactToGameEnd(winnerSerial) {
    const seats = this.computerSeats();
    const winner = seats.find(x => this.teamSerialOf(x) === winnerSerial);
    const loser = seats.find(x => this.teamSerialOf(x) !== winnerSerial);
    const epoch = this.epoch;
    setTimeout(() => {
      if (this.epoch !== epoch) return;
      if (winner !== undefined) { const e = BotReactions.pick("WON_GAME"); if (e) this.showComputerReaction(winner, e, true); }
      setTimeout(() => {
        if (this.epoch !== epoch) return;
        if (loser !== undefined) { const e = BotReactions.pick("LOST_GAME"); if (e) this.showComputerReaction(loser, e, true); }
      }, 1700);
    }, 500);
  }

  // ------------------------------------------------------------------------------------------
  // Offline computer players
  // ------------------------------------------------------------------------------------------

  async scheduleBots() {
    if (this.online) return; // online, the game server plays the computer seats
    const t = this.job("bots");
    for (;;) {
      const s = this.st;
      if (!s) return;
      const inPlay = s.phase === E.Phase.POWER_SELECTION_TRICKS || s.phase === E.Phase.NORMAL_PLAY;
      if (!inPlay || this.isOpeningSequence || this.collectingTrick) return;
      const seat = s.turn;
      if (seat === this.mySeat) return;
      await sleep(800);
      if (!this.alive("bots", t)) return;
      const card = E.computerCard(this.st, seat);
      if (!card) return;
      const result = E.playCard(this.st, seat, card, E.secureRandom);
      if (!result.ok) return;
      this.applyResult(result.trick);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Online: messages from the game server
  // ------------------------------------------------------------------------------------------

  onServerMessage(message) {
    if (!this.online) return;
    if (message.type === "hello") {
      // The host asks the server to deal this game (if it is already dealt, the server says where it stands).
      if (this.amHost) this.server.send({ type: "start", game: this.onlineGame });
      return;
    }
    if (message.type === "error") {
      this.publishing = false;
      this.lastRejectionMessage = message.error || "Not allowed.";
      this.changed();
      return;
    }
    if (message.type !== "game") return;
    const view = message.view;
    const event = message.event;
    if (!view || !event) return;
    if (message.game !== this.onlineGame) return; // an earlier game of this room
    if (event.kind === "dealt") this.showDeal(view);
    else if (event.kind === "rejoin" && this.waitingForFirstDeal && this.isFreshDeal(view)) this.showDeal(view);
    else if (event.kind === "rejoin") this.snapTo(view);
    else {
      this.serverQueue.push(message);
      this.drainMoves();
    }
  }

  isFreshDeal(view) {
    return view.phase === E.Phase.POWER_SELECTION_TRICKS && (view.trickWinners || []).length === 0 && (view.trick || []).length === 0;
  }

  apply(view) {
    this.st = mirror(view, this.online.names, this.mySeat);
  }

  showDeal(view) {
    this.waitingForFirstDeal = false;
    this.serverQueue = [];
    this.apply(view);
    this.runOpeningSequence(this.onlineShuffleStartedAt);
  }

  /** Re-joining (or reconnecting to) a game in progress: show where it stands at once. */
  snapTo(view) {
    this.waitingForFirstDeal = false;
    for (const slot of ["opening", "collect", "deal", "shuffleSound"]) this.cancel(slot);
    this.serverQueue = [];
    this.apply(view);
    this.isOpeningSequence = false;
    this.isShuffling = false;
    this.openingDealProgress = -1;
    this.collectingTrick = null;
    this.collectingToWinner = false;
    this.powerAnnouncementVisible = false;
    this.dealingRemainder = false;
    this.publishing = false;
    this.pacing = false;
    this.lastShownAt = now();
    this.changed();
    if (this.st.phase === E.Phase.COMPLETED && this.celebrationStage === 0) this.changed();
  }

  /** Shows one queued server message (a card played, or the host's decision). */
  showServerMessage(message) {
    const { view, event } = message;
    if (event.kind === "play") {
      this.apply(view);
      this.publishing = false;
      this.applyResult(event.trick ? { winner: event.trick.winner, plays: event.trick.plays } : null);
    } else if (event.kind === "remainder") {
      this.animateRemainder(message);
    } else {
      this.apply(view);
      this.changed();
      if (this.st.phase === E.Phase.COMPLETED) this.startCelebration();
    }
  }

  /** The rest of the deck, dealt one card at a time like offline (this player's own new cards from the server). */
  async animateRemainder(message) {
    const { view, event } = message;
    const t = this.job("deal");
    this.dealingRemainder = true;
    try {
      await sleep(300);
      let next = 0;
      for (const seat of event.order || []) {
        if (!this.alive("deal", t)) return;
        const s = this.st;
        const card = seat === this.mySeat ? (event.mine || [])[next++] || HIDDEN : HIDDEN;
        s.players[seat].hand.push(card);
        if (s.deck.length) s.deck.pop();
        this.sounds.deal();
        this.launchFlight(seat);
        this.changed();
        await sleep(120);
      }
    } finally {
      if (this.jobs.deal === t) this.dealingRemainder = false;
    }
    if (!this.alive("deal", t)) return;
    this.apply(view);
    this.changed();
    this.lastShownAt = now();
    this.drainMoves();
  }

  isBusyForMoves() {
    return this.isOpeningSequence || !!this.collectingTrick || this.powerAnnouncementVisible || this.dealingRemainder ||
      (this.st && this.st.phase === E.Phase.DEALING_REMAINDER);
  }

  /** Shows the waiting server messages, in order, as soon as the screen is ready for them. */
  drainMoves() {
    if (!this.online) return;
    for (;;) {
      const next = this.serverQueue[0];
      if (!next) break;
      if (next.event && next.event.kind === "remainder") {
        if (this.powerAnnouncementVisible || this.dealingRemainder || this.collectingTrick || this.isOpeningSequence) break;
        this.serverQueue.shift();
        this.animateRemainder(next);
        break;
      }
      if (this.isBusyForMoves() || this.pacing) break;
      // Another player's card waits until about a second after the table last changed.
      const event = next.event;
      if (event && event.kind === "play" && event.seat !== this.mySeat) {
        const wait = this.lastShownAt + CARD_PAUSE_MILLIS - now();
        if (wait > 0) {
          this.pacing = true;
          const epoch = this.epoch;
          setTimeout(() => {
            if (epoch !== this.epoch) return;
            this.pacing = false;
            this.drainMoves();
          }, wait);
          break;
        }
      }
      this.serverQueue.shift();
      this.showServerMessage(next);
      this.lastShownAt = now();
    }
  }

  /** Online, host only: the computer now plays [seat] (its player left). */
  letComputerPlaySeat(seat) {
    const o = this.online;
    if (!o || !o.isHost || seat === this.mySeat || o.botSeats.has(seat)) return;
    o.botSeats.add(seat);
    // Reconnect, so the game server reads the room's seats again and its computer takes over.
    if (this.server) this.server.reconnect();
  }

  /** Tricks a seat has won so far (a trick still sliding to its winner is counted on arrival). */
  tricksWonBy(seat) {
    const s = this.st;
    if (!s) return 0;
    return s.completedTricks.filter(t => t.winner === seat).length - (this.collectingTrick && this.collectingTrick.winner === seat ? 1 : 0);
  }
}
