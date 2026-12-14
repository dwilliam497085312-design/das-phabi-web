// Das Phabi game rules for the server (security tasks C2, C3, C4).
// A faithful copy of the app's Kotlin engine (engine/DasPhabiEngine.kt and engine/rules/*), so a game
// on the server plays exactly like a game in the app. Tested card for card against the Kotlin engine.
// Pure JavaScript: no Cloudflare features here, so it can be tested anywhere.
//
// Cards are text such as "SPADES:TEN" (the same codes the app already uses online).

export const SUITS = ["SPADES", "HEARTS", "DIAMONDS", "CLUBS"];
export const RANKS = ["TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "JACK", "QUEEN", "KING", "ACE"];

export const Phase = {
  DEALING_PRELIMINARY: "DEALING_PRELIMINARY",
  POWER_SELECTION_TRICKS: "POWER_SELECTION_TRICKS",
  DEALING_REMAINDER: "DEALING_REMAINDER",
  NORMAL_PLAY: "NORMAL_PLAY",
  AWAITING_HOST_DECISION: "AWAITING_HOST_DECISION",
  COMPLETED: "COMPLETED"
};

const EARLY_WIN_TENS = 3;

export function suitOf(card) { return card.split(":")[0]; }
export function rankOf(card) { return card.split(":")[1]; }
function strength(card) { return RANKS.indexOf(rankOf(card)); }
function isTen(card) { return rankOf(card) === "TEN"; }
export function isCard(text) {
  if (typeof text !== "string") return false;
  const parts = text.split(":");
  return parts.length === 2 && SUITS.includes(parts[0]) && RANKS.includes(parts[1]);
}

/** A fresh, unshuffled 52-card deck, in the same order as the Kotlin Deck.newStandardDeck(). */
export function standardDeck() {
  const cards = [];
  for (const s of SUITS) for (const r of RANKS) cards.push(s + ":" + r);
  return cards;
}

/** The same shuffle as java.util.Collections.shuffle(list, random). */
export function shuffleInPlace(cards, random) {
  for (let i = cards.length; i > 1; i--) {
    const j = random.nextInt(i);
    const t = cards[i - 1];
    cards[i - 1] = cards[j];
    cards[j] = t;
  }
}

/** The real server's random source: cryptographically secure, every value equally likely. */
export const secureRandom = {
  nextInt(bound) {
    const limit = Math.floor(0x100000000 / bound) * bound;
    const box = new Uint32Array(1);
    for (;;) {
      crypto.getRandomValues(box);
      if (limit > box[0]) return box[0] % bound;
    }
  }
};

/**
 * A new four-player match (MatchFactory.newFourPlayerMatch): seats 0 & 2 are team 1, seats 1 & 3 team 2.
 * names: 4 names, index 0 = the seat to the host's right. hostSeat must not be 0.
 */
export function newFourPlayerMatch(names, hostSeat, team1Name = "Team 1", team2Name = "Team 2") {
  if (!Array.isArray(names) || names.length !== 4) throw new Error("Four-player mode requires exactly 4 players.");
  if (hostSeat === 0) throw new Error("By house rule, the host never occupies seat 0.");
  return {
    players: names.map((name, seat) => ({ seat, name, isHost: seat === hostSeat, hand: [] })),
    teams: [
      { serial: 1, name: team1Name, seats: [0, 2], tens: 0, cards: 0 },
      { serial: 2, name: team2Name, seats: [1, 3], tens: 0, cards: 0 }
    ],
    deck: standardDeck(),
    phase: Phase.DEALING_PRELIMINARY,
    startingSeat: 0,
    turn: 0,
    referenceSuit: null,
    powerSuit: null,
    powerSelector: null,
    completedTricks: [],
    trick: [],          // [{ seat, card }] of the trick in progress
    ledSuit: null,
    earlyWinTeam: null,
    hostDecision: null,
    endedEarly: false,
    winnerTeam: null,
    isDraw: false,
    remainderNextSeat: 0
  };
}

function nextSeat(state, seat) { return (seat + 1) % state.players.length; }
function teamOf(state, seat) { return state.teams.find(t => t.seats.includes(seat)); }
function hand(state, seat) { return state.players[seat].hand; }
function hasSuit(state, seat, suit) { return hand(state, seat).some(c => suitOf(c) === suit); }

function dealPreliminaryFiveEach(state) {
  const n = state.players.length;
  for (let k = 0; k !== 5; k++) {
    for (let i = 0; i !== n; i++) {
      const seat = (state.startingSeat + i) % n;
      state.players[seat].hand.push(state.deck.shift());
    }
  }
}

/** DasPhabiEngine.startMatch(): shuffle and deal 5 cards each. */
export function startMatch(state, random = secureRandom) {
  shuffleInPlace(state.deck, random);
  state.players.forEach(p => { p.hand = []; });
  state.completedTricks = [];
  state.trick = [];
  state.ledSuit = null;
  state.referenceSuit = null;
  state.powerSuit = null;
  state.powerSelector = null;
  state.phase = Phase.DEALING_PRELIMINARY;
  dealPreliminaryFiveEach(state);
  state.phase = Phase.POWER_SELECTION_TRICKS;
  state.turn = state.startingSeat;
}

/** Why [card] cannot be played by [seat] right now, or null when it is legal. */
export function whyNot(state, seat, card) {
  if (state.phase !== Phase.POWER_SELECTION_TRICKS && state.phase !== Phase.NORMAL_PLAY) return "You cannot play a card right now.";
  if (!isCard(card) || !hand(state, seat).includes(card)) return "That card is not in your hand.";
  if (seat !== state.turn) return "It is not your turn.";
  const led = state.ledSuit;
  if (led === null) return null;
  if (hasSuit(state, seat, led) && suitOf(card) !== led) {
    const name = led.charAt(0) + led.slice(1).toLowerCase();
    return "You must follow " + name + " because you have " + name + ".";
  }
  return null;
}

/** Every card [seat] may play now, in hand order. */
export function legalCards(state, seat) {
  return hand(state, seat).filter(c => whyNot(state, seat, c) === null);
}

/** The computer's choice, the same as the app's: the first legal card in its hand. */
export function computerCard(state, seat) {
  return legalCards(state, seat)[0] || null;
}

function resolveTrick(ledSuit, plays, powerSuit) {
  const best = list => list.reduce((a, b) => (strength(b.card) > strength(a.card) ? b : a));
  const power = powerSuit ? plays.filter(p => suitOf(p.card) === powerSuit) : [];
  if (power.length) return best(power);
  return best(plays.filter(p => suitOf(p.card) === ledSuit));
}

function completeTrick(state, wasPowerSelection) {
  const winner = resolveTrick(state.ledSuit, state.trick, state.powerSuit);
  const trick = { ledSuit: state.ledSuit, plays: state.trick.slice(), winner: winner.seat, wasPowerSelection };
  state.completedTricks.push(trick);
  const team = teamOf(state, winner.seat);
  team.cards += trick.plays.length;
  team.tens += trick.plays.filter(p => isTen(p.card)).length;
  state.trick = [];
  state.ledSuit = null;
  return trick;
}

/**
 * Plays a card for [seat] (power-selection stage or normal play). Returns
 * { ok: true, trick } (trick = the finished trick, or null) or { ok: false, error }.
 */
export function playCard(state, seat, card, random = secureRandom) {
  const error = whyNot(state, seat, card);
  if (error) return { ok: false, error };
  return state.phase === Phase.POWER_SELECTION_TRICKS
    ? playPreliminary(state, seat, card, random)
    : playNormal(state, seat, card);
}

function playPreliminary(state, seat, card, random) {
  const lead = state.ledSuit === null;
  if (lead) {
    state.ledSuit = suitOf(card);
    if (state.referenceSuit === null) state.referenceSuit = suitOf(card);
  }
  if (!lead && state.powerSuit === null && !hasSuit(state, seat, state.referenceSuit)) {
    // The first player who cannot follow the reference suit: their card's suit becomes the power suit.
    state.powerSuit = suitOf(card);
    state.powerSelector = seat;
  }
  removeFromHand(state, seat, card);
  state.trick.push({ seat, card });
  state.turn = nextSeat(state, seat);
  let trick = null;
  if (state.trick.length === state.players.length) {
    trick = completeTrick(state, true);
    if (state.powerSuit !== null) {
      state.phase = Phase.DEALING_REMAINDER;
      state.remainderNextSeat = nextSeat(state, state.powerSelector);
      state.turn = state.powerSelector;
    } else if (state.completedTricks.filter(t => t.wasPowerSelection).length === 5) {
      reshuffleAndRedeal(state, random);
    } else {
      state.turn = trick.winner;
    }
  }
  return { ok: true, trick };
}

function playNormal(state, seat, card) {
  if (state.ledSuit === null) state.ledSuit = suitOf(card);
  removeFromHand(state, seat, card);
  state.trick.push({ seat, card });
  state.turn = nextSeat(state, seat);
  let trick = null;
  if (state.trick.length === state.players.length) {
    trick = completeTrick(state, false);
    state.turn = trick.winner;
    if (state.players.every(p => p.hand.length === 0)) {
      finalize(state, false);
    } else if (state.earlyWinTeam === null) {
      const secured = state.teams.find(t => t.tens >= EARLY_WIN_TENS);
      if (secured) {
        state.earlyWinTeam = secured.serial;
        state.phase = Phase.AWAITING_HOST_DECISION;
      }
    }
  }
  return { ok: true, trick };
}

function removeFromHand(state, seat, card) {
  const h = hand(state, seat);
  h.splice(h.indexOf(card), 1);
}

/** Nobody failed to follow suit in five preliminary tricks: everything is reshuffled and redealt. */
function reshuffleAndRedeal(state, random) {
  const all = [...state.players.flatMap(p => p.hand), ...state.completedTricks.flatMap(t => t.plays.map(p => p.card)),
    ...state.trick.map(p => p.card), ...state.deck];
  if (all.length !== 52 || new Set(all).size !== 52) throw new Error("Card integrity violated before reshuffle.");
  state.players.forEach(p => { p.hand = []; });
  state.completedTricks = [];
  state.teams.forEach(t => { t.tens = 0; t.cards = 0; });
  state.deck = standardDeck();
  shuffleInPlace(state.deck, random);
  state.phase = Phase.DEALING_PRELIMINARY;
  state.referenceSuit = null;
  state.powerSuit = null;
  state.powerSelector = null;
  dealPreliminaryFiveEach(state);
  state.phase = Phase.POWER_SELECTION_TRICKS;
  state.turn = state.startingSeat;
}

/**
 * Deals ONE remainder card (starting to the right of the power-suit selector). Returns
 * { seat, card } for the card dealt, or null when there was none. When the deck runs out, normal play
 * begins and the selector leads.
 */
export function dealNextRemainderCard(state) {
  if (state.phase !== Phase.DEALING_REMAINDER) throw new Error("Not dealing the remainder.");
  let dealt = null;
  if (state.deck.length) {
    const card = state.deck.shift();
    state.players[state.remainderNextSeat].hand.push(card);
    dealt = { seat: state.remainderNextSeat, card };
    state.remainderNextSeat = nextSeat(state, state.remainderNextSeat);
  }
  if (!state.deck.length) {
    state.phase = Phase.NORMAL_PLAY;
    state.turn = state.powerSelector;
  }
  return dealt;
}

/** The host's choice after a team has secured 3 tens: "CONTINUE" or "END". */
export function submitHostDecision(state, decision) {
  if (state.phase !== Phase.AWAITING_HOST_DECISION) return { ok: false, error: "No host decision is pending." };
  if (decision !== "CONTINUE" && decision !== "END") return { ok: false, error: "Unknown decision." };
  state.hostDecision = decision;
  if (decision === "END") finalize(state, true);
  else state.phase = Phase.NORMAL_PLAY;
  return { ok: true };
}

function finalize(state, endedEarly) {
  state.endedEarly = endedEarly;
  const [a, b] = state.teams;
  let winner = null;
  if (a.tens !== b.tens) winner = a.tens > b.tens ? a : b;
  else if (a.cards !== b.cards) winner = a.cards > b.cards ? a : b;
  state.isDraw = winner === null;
  state.winnerTeam = winner ? winner.serial : null;
  state.phase = Phase.COMPLETED;
}

/**
 * What one player is allowed to see (C2, private hands): their own cards only; for everyone else just
 * how many cards they hold. Everything else (the trick on the table, scores, power suit) is public.
 */
export function viewFor(state, seat) {
  return {
    phase: state.phase,
    turn: state.turn,
    mySeat: seat,
    myHand: seat === null ? [] : hand(state, seat).slice(),
    handCounts: state.players.map(p => p.hand.length),
    deckCount: state.deck.length,
    trick: state.trick.map(p => ({ seat: p.seat, card: p.card })),
    lastTrick: state.completedTricks.length ? state.completedTricks[state.completedTricks.length - 1] : null,
    completedTrickCount: state.completedTricks.length,
    trickWinners: state.completedTricks.map(t => t.winner),
    ledSuit: state.ledSuit,
    startingSeat: state.startingSeat,
    referenceSuit: state.referenceSuit,
    powerSuit: state.powerSuit,
    powerSelector: state.powerSelector,
    teams: state.teams.map(t => ({ serial: t.serial, name: t.name, seats: t.seats, tens: t.tens, cards: t.cards })),
    earlyWinTeam: state.earlyWinTeam,
    endedEarly: state.endedEarly,
    winnerTeam: state.winnerTeam,
    isDraw: state.isDraw
  };
}
