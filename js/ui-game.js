// The game table on screen (a copy of the app's GameTableScreen): the oval felt table, the four seats,
// the trick in the middle, your hand, the power-suit sign, the host's decision, the celebration and
// the result. Each part is redrawn only when it changes, so animations are never cut short.

import * as E from "./engine.js";
import { HIDDEN } from "./game.js";
import { layout as handLayout, minOneRowWidth, CARD_WIDTH } from "./hand-layout.js";
import { joinNames } from "./rooms.js";
import { faceInnerHtml, faceBoxStyle, backInnerHtml, backClass } from "./designs.js";
import { chatButtonsHtml, reactionPopupHtml } from "./chat-ui.js";

export function esc(text) {
  return String(text == null ? "" : text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const SYMBOL = { SPADES: "♠", HEARTS: "♥", DIAMONDS: "♦", CLUBS: "♣" };
const suitName = s => s.charAt(0) + s.slice(1).toLowerCase();
const isRed = s => s === "HEARTS" || s === "DIAMONDS";
const DISPLAY_ORDER = ["SPADES", "HEARTS", "CLUBS", "DIAMONDS"];

/** Groups cards by suit (spades, hearts, clubs, diamonds), each group high to low. */
export function sortHand(cards) {
  return cards.slice().sort((a, b) => {
    const s = DISPLAY_ORDER.indexOf(E.suitOf(a)) - DISPLAY_ORDER.indexOf(E.suitOf(b));
    return s !== 0 ? s : E.RANKS.indexOf(E.rankOf(b)) - E.RANKS.indexOf(E.rankOf(a));
  });
}


function cardLabel(card) {
  const r = E.rankOf(card);
  return r.charAt(0) + r.slice(1).toLowerCase() + " of " + suitName(E.suitOf(card));
}

export function cardHtml(card, { power = false, playable = false, dim = false, style = "", action = false } = {}) {
  const cls = ["card", power ? "power" : "", playable ? "playable" : "", dim ? "dim" : ""].filter(Boolean).join(" ");
  const attrs = action ? ' data-action="card" data-card="' + esc(card) + '" role="button" tabindex="0"' : "";
  return '<div class="' + cls + '" style="' + faceBoxStyle() + style + '"' + attrs + ' aria-label="' + esc(cardLabel(card)) + '">' +
    faceInnerHtml(card) + "</div>";
}

export function backHtml(cls = "", style = "") {
  return '<div class="card-back ' + backClass() + " " + cls + '" style="' + style + '">' + backInnerHtml() + "</div>";
}

function seatTitle(s, seat) {
  const team = s.teams.find(t => t.seats.includes(seat));
  return team.name + " (" + s.players[seat].name + ")";
}

/** Where each seat's card lies in the middle of the table (no card ever covers another's corner). */
function trickOffset(rel, landscape) {
  if (landscape) return [[20, 46], [90, 0], [-20, -46], [-90, 0]][rel];
  return [[10, 52], [54, -20], [-12, -50], [-54, 10]][rel];
}

// ----- The shuffle show: riffle, then fan, then orbit (5 seconds), exactly as in the app -----
const SHUFFLE_CARDS = 12;
const lerp = (a, b, f) => a + (b - a) * f;
const ease = f => { const c = Math.min(1, Math.max(0, f)); return c * c * (3 - 2 * c); };

/** Riffle: two piles split apart, then the cards hop in one by one and interleave. */
function riffle(i, n, u) {
  const left = i % 2 === 0;
  const pileX = left ? -44 : 44;
  const pileY = -Math.floor(i / 2) * 2.5;
  const centerY = -i * 1.6;
  const baseX = lerp(0, pileX, ease(u / 0.25));
  const start = 0.30 + 0.5 * (i / (n - 1));
  const q = Math.min(1, Math.max(0, (u - start) / 0.18));
  const hop = Math.sin(Math.PI * q);
  return { x: lerp(baseX, 0, ease(q)), y: lerp(pileY, centerY, ease(q)) - 22 * hop, rotation: (left ? 14 : -14) * hop, pivotY: 0.5 };
}

/** Fan: the deck opens into a wide arc, wobbles, then gathers back together. */
function fan(i, n, u) {
  const target = lerp(-75, 75, i / (n - 1));
  const amount = u < 0.35 ? ease(u / 0.35) : u < 0.65 ? 1 : 1 - ease((u - 0.65) / 0.35);
  const wobble = u >= 0.35 && u <= 0.65 ? 4 * Math.sin((u - 0.35) / 0.3 * 2 * Math.PI) : 0;
  const baseY = -i * 1.6 * (1 - amount);
  return { x: 0, y: baseY + 20 * amount, rotation: target * amount + wobble, pivotY: 1.5 };
}

/** Orbit: the cards swirl around the centre in a ring, then collapse into a stack. */
function orbit(i, n, u) {
  const radius = u < 0.3 ? 78 * ease(u / 0.3) : u < 0.7 ? 78 : 78 * (1 - ease((u - 0.7) / 0.3));
  const k = radius / 78;
  const angle = 2 * Math.PI * i / n + u * 2 * Math.PI * 1.6;
  return {
    x: radius * Math.cos(angle),
    y: radius * 0.55 * Math.sin(angle) - i * 1.6 * (1 - k),
    rotation: (angle * 180 / Math.PI + 90) * k,
    pivotY: 0.5
  };
}

export function shufflePose(i, n, t) {
  if (t < 1.8) return riffle(i, n, t / 1.8);
  if (t < 3.4) return fan(i, n, (t - 1.8) / 1.6);
  return orbit(i, n, Math.min(1, (t - 3.4) / 1.6));
}

function setHTML(el, html) {
  if (el._html !== html) {
    el.innerHTML = html;
    el._html = html;
  }
}

export class TableView {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    root.innerHTML = `
      <div class="table-screen">
        <div class="score-header" data-part="score"></div>
        <div class="status-banner" data-part="status"></div>
        <div class="table-area" data-part="table">
          <div class="felt"></div>
          <div class="layer" data-part="power"></div>
          <div class="layer" data-part="seats"></div>
          <div class="layer center" data-part="center"></div>
          <div class="layer" data-part="deck"></div>
          <div class="layer" data-part="flights"></div>
          <div class="layer" data-part="celebrate"></div>
          <div class="layer" data-part="notice"></div>
          <div class="layer" data-part="turn"></div>
          <div class="layer" data-part="reactions"></div>
          <div class="table-voice" data-part="voice"></div>
        </div>
        <div class="messages" data-part="messages"></div>
        <div class="hand-area">
          <div class="hand-label" data-part="handLabel"></div>
          <div class="hand" data-part="hand"></div>
        </div>
      </div>
      <div class="table-controls" data-part="controls"></div>
      <div data-part="reactPopup"></div>
      <div data-part="overlay"></div>
      <div data-part="shower"></div>`;
    this.parts = {};
    root.querySelectorAll("[data-part]").forEach(el => { this.parts[el.dataset.part] = el; });
    this.flightEls = new Map();
  }

  render(g, ctx) {
    const s = g.st;
    if (!s) return;
    const landscape = ctx.landscape;
    this.root.classList.toggle("landscape", landscape);
    this.root.classList.toggle("portrait", !landscape);
    const P = this.parts;
    const table = P.table;
    const tw = table.clientWidth || 360;
    const th = table.clientHeight || 400;
    const mySeat = g.mySeat;
    const rematch = ctx.rematch;
    const completed = s.phase === E.Phase.COMPLETED;

    // ----- Score and status -----
    setHTML(P.score, s.teams.map(t =>
      '<div><div class="team-name">' + esc(t.name) + '</div><div class="team-score">Tens: ' + t.tens + "  Cards: " + t.cards + "</div></div>").join(""));
    const power = s.powerSuit ? s.powerSuit : "Not yet established";
    const phase = esc(s.phase);
    setHTML(P.status, landscape
      ? "<div>Power suit: " + esc(power) + "</div><div>Turn: " + esc(seatTitle(s, s.turn)) + "</div><div>Phase: " + phase + "</div>"
      : "Power suit: " + esc(power) + "   |   Turn: " + esc(seatTitle(s, s.turn)) + "   |   Phase: " + phase);

    // ----- Power suit watermark and badge -----
    setHTML(P.power, s.powerSuit
      ? '<div class="watermark">' + SYMBOL[s.powerSuit] + '</div><div class="power-chip"><b>POWER</b><span class="' +
        (isRed(s.powerSuit) ? "red" : "") + '">' + SYMBOL[s.powerSuit] + "</span>" + suitName(s.powerSuit) + "</div>"
      : "");

    // ----- Seats on the rim: partner on top, opponents left and right -----
    const seatStatus = seat => {
      if (!rematch || rematch.roomClosed) return null;
      if (completed) {
        if (rematch.leftSeats.has(seat)) return "Left";
        if (rematch.readySeats.has(seat)) return "✓ Joined";
        return "Joining…";
      }
      if (rematch.leftSeats.has(seat)) return "Left";
      if (rematch.seatedPeople.has(seat)) return "✓ Joined";
      return null;
    };
    const seatHtml = (seat, pos) => {
      const team = s.teams.find(t => t.seats.includes(seat));
      const turn = s.turn === seat && !completed;
      const status = seatStatus(seat);
      const count = g.visibleCardCount(seat);
      const shown = Math.min(count, 7);
      let fan = "";
      for (let i = 0; i < shown; i++) fan += backHtml("mini", "left:" + i * 10 + "px");
      const statusCls = status ? (status.startsWith("✓") ? "ok" : status === "Left" ? "left" : "wait") : "";
      return '<div class="seat seat-' + pos + '"><div class="nameplate' + (turn ? " turn" : "") + '">' +
        '<div class="np-team">' + esc(team.name) + '</div><div class="np-name">' + esc(s.players[seat].name) +
        '</div><div class="np-tricks">Tricks: ' + g.tricksWonBy(seat) + "</div>" +
        (status ? '<div class="np-status ' + statusCls + '">' + esc(status) + "</div>" : "") +
        '</div><div class="fan-wrap"><div class="fan" style="width:' + (shown * 10 + 22) + 'px">' + fan +
        '</div><div class="fan-count">' + count + " card" + (count === 1 ? "" : "s") + "</div></div></div>";
    };
    setHTML(P.seats, seatHtml((mySeat + 2) % 4, "top") + seatHtml((mySeat + 3) % 4, "left") + seatHtml((mySeat + 1) % 4, "right"));

    // ----- The middle: trick, collecting trick, result -----
    const trickHtml = (plays, extraCls = "", style = "") => {
      const cards = plays.map(p => {
        const [dx, dy] = trickOffset(g.relSeat(p.seat), landscape);
        return cardHtml(p.card, { power: s.powerSuit === E.suitOf(p.card), style: "transform:translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px))" });
      }).join("");
      return '<div class="trick ' + extraCls + '" style="' + style + '">' + cards + "</div>";
    };
    let center;
    if (g.collectingTrick) {
      const rel = g.relSeat(g.collectingTrick.winner);
      const hw = tw / 2, hh = th / 2;
      const [tx, ty] = [[0, hh - 50], [hw - 50, 0], [0, -(hh - 50)], [-(hw - 50), 0]][rel];
      center = trickHtml(g.collectingTrick.plays, g.collectingToWinner ? "collect" : "", "--tx:" + tx + "px;--ty:" + ty + "px");
    } else if (completed && g.celebrationStage === 0 && rematch && rematch.iAmReady && !rematch.roomClosed) {
      let text = "Next game starting…";
      if (rematch.waitingFor.length) text = "Next game starting… waiting for " + joinNames(rematch.waitingFor);
      else if (rematch.emptySeats > 0) text = "Next game starting… the host is filling the empty seat";
      center = '<div class="pill-sign">' + esc(text) + "</div>";
    } else if (completed && g.celebrationStage === 0) {
      center = this.resultsHtml(s, g, rematch, ctx, landscape);
    } else {
      center = trickHtml(s.trick);
    }
    setHTML(P.center, center);

    // ----- Shuffle show / the deck -----
    let deck = "";
    if (g.isShuffling) {
      // A new shuffle show starts each time the shuffling starts (also on a redeal).
      if (!this.shuffleStart) this.shuffleStart = performance.now();
      let cards = "";
      for (let i = 0; i < SHUFFLE_CARDS; i++) cards += backHtml("sh");
      deck = '<div class="shuffle" data-start="' + this.shuffleStart + '"><div class="glow"></div>' + cards + '<div class="shuffle-label"></div></div>';
    } else {
      this.shuffleStart = 0;
    }
    if (g.isShuffling) {
      // drawn below by the animation loop
    } else if (g.openingDealProgress >= 0 || s.phase === E.Phase.DEALING_REMAINDER) {
      const thickness = s.phase === E.Phase.DEALING_REMAINDER ? Math.max(1, Math.min(6, Math.floor(s.deck.length / 6) + 1)) : 6;
      let stack = "";
      for (let i = 0; i < thickness; i++) stack += backHtml("deck-card", "transform:translate(calc(-50% + " + (-i) + "px), calc(-50% + " + (-i) + "px))");
      deck = '<div class="deck">' + stack + "</div>";
    }
    setHTML(P.deck, deck);
    if (g.isShuffling) this.animateShuffle();

    // ----- Cards flying from the middle to a seat while dealing (each kept until it lands) -----
    const hw = tw / 2, hh = th / 2;
    const topInset = landscape ? 40 : 70;
    const alive = new Set();
    for (const f of g.flights) {
      alive.add(f.id);
      if (this.flightEls.has(f.id)) continue;
      const [tx, ty] = [[0, hh - 20], [hw - 40, 0], [0, -(hh - topInset)], [-(hw - 40), 0]][f.rel];
      const el = document.createElement("div");
      el.className = "card-back flight " + backClass();
      el.innerHTML = backInnerHtml();
      el.style.setProperty("--tx", tx + "px");
      el.style.setProperty("--ty", ty + "px");
      P.flights.appendChild(el);
      this.flightEls.set(f.id, el);
    }
    for (const [id, el] of this.flightEls) {
      if (!alive.has(id)) { el.remove(); this.flightEls.delete(id); }
    }

    // ----- Celebration: trophies fly from the winners' seats, then a flower burst -----
    let celebrate = "";
    if (g.celebrationStage === 1) {
      celebrate = g.celebrationWinnerSeats.map(seat => {
        const [tx, ty] = [[0, hh - 60], [hw - 60, 0], [0, -(hh - 60)], [-(hw - 60), 0]][g.relSeat(seat)];
        return '<div class="trophy" style="--fx:' + tx + "px;--fy:" + ty + 'px">🏆</div>';
      }).join("");
    } else if (g.celebrationStage === 2) {
      const petals = ["🌸", "🌼", "🌺", "🌷", "🌹", "✨"];
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        celebrate += '<div class="burst" style="--bx:' + Math.round(Math.cos(a) * 150) + "px;--by:" + Math.round(Math.sin(a) * 150) + 'px">' + petals[i % petals.length] + "</div>";
      }
    }
    setHTML(P.celebrate, celebrate);

    // ----- Online: a player left in the middle of a game / the host left -----
    let notice = "";
    if (rematch && !completed) {
      if (rematch.roomClosed) {
        notice = '<div class="left-sign center-sign"><div>The host left the room, so this game has ended.</div><button class="btn" data-action="end-game">End game</button></div>';
      } else {
        const seat = [...rematch.leftSeats][0];
        if (seat !== undefined) {
          const name = (s.players[seat] && s.players[seat].name) || "A player";
          notice = '<div class="left-sign top-sign"><div>' + esc(rematch.isHost ? name + " left the game." : name + " left the game. Waiting for the host to add a computer…") + "</div>" +
            (rematch.isHost ? '<button class="btn" data-action="replace-seat" data-seat="' + seat + '">Replace with computer</button>' : "") + "</div>";
        }
      }
    }
    setHTML(P.notice, notice);

    // ----- YOUR TURN (only for the player who has to play now) -----
    const playing = s.phase === E.Phase.NORMAL_PLAY || s.phase === E.Phase.POWER_SELECTION_TRICKS;
    const myTurn = s.turn === mySeat && playing && !g.collectingTrick && !g.isOpeningSequence && !g.powerAnnouncementVisible;
    setHTML(P.turn, myTurn ? '<div class="your-turn">⭐ YOUR TURN – play a card</div>' : "");

    // ----- Messages under the table -----
    const msgs = [];
    if (g.lastTrickMessage) msgs.push('<div class="msg">' + esc(g.lastTrickMessage) + "</div>");
    if (g.lastRejectionMessage) msgs.push('<div class="msg warn">' + esc(g.lastRejectionMessage) + "</div>");
    if (g.connectionProblem) msgs.push('<div class="msg warn">' + esc(g.connectionProblem) + "</div>");
    setHTML(P.messages, msgs.join(""));

    // ----- Your hand -----
    const myStatus = !rematch || rematch.roomClosed ? null : completed ? (rematch.readySeats.has(mySeat) ? "✓ Joined" : "Tap Continue") : "✓ Joined";
    setHTML(P.handLabel, esc("Your hand (" + seatTitle(s, mySeat) + ")  •  Tricks won: " + g.tricksWonBy(mySeat) + (myStatus ? "  •  " + myStatus : "")));
    const hand = sortHand(s.players[mySeat].hand.slice(0, g.visibleCardCount(mySeat)).filter(c => c !== HIDDEN));
    const isTurn = s.turn === mySeat && playing && !g.collectingTrick && !g.isOpeningSequence;
    const full = P.hand.clientWidth || 340;
    const target = landscape ? Math.max(full - 320, Math.min(full, minOneRowWidth(hand.length))) : full;
    const lay = handLayout(hand.map(c => E.suitOf(c)), Math.max(CARD_WIDTH, target));
    const shift = (full - target) / 2;
    const handHtml = lay.placements.map(p => {
      const card = hand[p.index];
      const legal = isTurn && !E.whyNot(s, mySeat, card);
      return cardHtml(card, {
        power: s.powerSuit === E.suitOf(card),
        playable: legal,
        dim: isTurn && !legal,
        action: true,
        style: "left:" + (p.x + shift) + "px;top:" + p.y + "px"
      });
    }).join("");
    P.hand.style.height = lay.height + "px";
    setHTML(P.hand, handHtml);

    // ----- Emoji reactions and typed messages over the sender's seat -----
    const bubbles = (ctx.chat ? ctx.chat.reactions : []).concat(g.botReactions || []);
    setHTML(P.reactions, bubbles.map(r => {
      const rel = g.relSeat(r.seat);
      return r.message !== undefined
        ? '<div class="bubble msg-bubble at-' + rel + '"><b>' + esc(r.senderName || "") + "</b><span>" + esc(r.message) + "</span></div>"
        : '<div class="bubble emoji-bubble at-' + rel + '">' + esc(r.emoji) + "</div>";
    }).join(""));

    // ----- Buttons that always stay on screen (plus chat and reactions online) -----
    setHTML(P.controls,
      '<button class="pill" data-action="ask-exit">✕ Exit</button>' +
      '<button class="pill" data-action="toggle-view">↻ ' + (landscape ? "Vertical" : "Horizontal") + "</button>" +
      '<button class="pill" data-action="toggle-sound">' + (ctx.soundOn ? "🔊" : "🔇") + "</button>" +
      (ctx.chat ? chatButtonsHtml(ctx.chat, ctx.showReactions) : ""));
    setHTML(P.reactPopup, ctx.chat && ctx.showReactions ? reactionPopupHtml() : "");
    setHTML(P.voice, ctx.voiceHtml || "");

    // ----- Signs over everything: power suit, host decision, exit question -----
    let overlay = "";
    if (g.powerAnnouncementVisible && s.powerSuit) {
      const lastTrick = s.completedTricks[s.completedTricks.length - 1];
      overlay = '<div class="overlay"><div class="power-sign">' +
        '<div class="ps-title">POWER SUIT</div><div class="ps-symbol ' + (isRed(s.powerSuit) ? "red" : "") + '">' + SYMBOL[s.powerSuit] + "</div>" +
        '<div class="ps-name">' + suitName(s.powerSuit).toUpperCase() + "</div>" +
        "<div>Set by " + esc(s.powerSelector !== null ? seatTitle(s, s.powerSelector) : "A player") + "</div>" +
        (lastTrick ? "<div>Trick won by " + esc(seatTitle(s, lastTrick.winner)) + "</div>" : "") +
        '<button class="btn primary" data-action="power-continue">Continue — deal the rest</button></div></div>';
    } else if (s.phase === E.Phase.AWAITING_HOST_DECISION && !g.collectingTrick) {
      const team = s.teams.find(t => t.serial === s.earlyWinTeam);
      if (g.amHost) {
        overlay = '<div class="overlay"><div class="dialog"><h3>Victory secured</h3><p>' +
          esc((team ? team.name : "A team") + " has captured " + (team ? team.tens : 0) + " tens and has mathematically secured the win. As the room host, do you want to continue playing the remaining cards for full statistics, or end the game now?") +
          '</p><div class="row"><button class="btn primary" data-action="decision" data-value="CONTINUE">Continue</button>' +
          '<button class="btn primary" data-action="decision" data-value="END">End game</button></div></div></div>';
      } else {
        overlay = '<div class="overlay soft"><div class="dialog"><h3 class="gold">A team has captured 3 tens</h3><p>Waiting for the host to choose: continue or end the game…</p></div></div>';
      }
    }
    if (ctx.askExit) {
      overlay += '<div class="overlay"><div class="dialog"><h3>Exit game?</h3><p>Your current game will be lost and you will go back to the home page.</p>' +
        '<div class="row"><button class="btn" data-action="keep-playing">Keep playing</button><button class="btn primary" data-action="end-game">Exit</button></div></div></div>';
    }
    setHTML(P.overlay, overlay);

    // Flowers showering over the whole screen before the result appears.
    let shower = "";
    if (g.celebrationStage === 1) {
      const petals = ["🌸", "🌼", "🌺", "🌷", "🌹"];
      for (let i = 0; i < 28; i++) {
        shower += '<div class="petal" style="left:' + ((i * 37) % 100) + "%;animation-delay:" + ((i * 70) % 1400) + "ms;font-size:" + (18 + (i * 7) % 16) + 'px">' + petals[i % petals.length] + "</div>";
      }
      shower = '<div class="shower">' + shower + "</div>";
    }
    setHTML(P.shower, shower);
  }

  /** Moves the shuffle show's cards every frame until the shuffle ends (the app's ShuffleShow). */
  animateShuffle() {
    if (this.shuffleLoop) return;
    const step = () => {
      const box = this.parts.deck.querySelector(".shuffle");
      if (!box) { this.shuffleLoop = null; return; }
      const t = Math.min(5, (performance.now() - Number(box.dataset.start)) / 1000);
      const cards = box.querySelectorAll(".sh");
      cards.forEach((el, i) => {
        const p = shufflePose(i, cards.length, t);
        el.style.transformOrigin = "50% " + (p.pivotY * 100) + "%";
        el.style.transform = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) rotate(" + p.rotation.toFixed(1) + "deg)";
      });
      const label = t < 1.8 ? "Shuffling…" : t < 3.4 ? "Mixing the deck…" : "Almost there…";
      const lab = box.querySelector(".shuffle-label");
      if (lab.textContent !== label) lab.textContent = label;
      this.shuffleLoop = requestAnimationFrame(step);
    };
    this.shuffleLoop = requestAnimationFrame(step);
  }

  resultsHtml(s, g, rematch, ctx, compact) {
    const winner = s.teams.find(t => t.serial === s.winnerTeam);
    const isDraw = s.isDraw || !winner;
    const left = isDraw ? s.teams[0] : winner;
    const right = s.teams.find(t => t !== left);
    let html = '<div class="results' + (compact ? " compact" : "") + '"><div class="r-title">GAME RESULT</div>';
    if (isDraw) html += '<div class="r-big">IT\'S A DRAW</div>';
    else html += '<div class="r-trophy">🏆</div><div class="r-winner">' + esc(left.name.toUpperCase()) + '</div><div class="r-wins">WINS THE GAME</div>';
    if (s.endedEarly) html += '<div class="r-note">Ended early by host decision</div>';
    html += '<div class="r-row"><div class="' + (isDraw ? "" : "gold") + '">' + esc(left.name) + '</div><div class="vs">VS</div><div>' + esc(right.name) + "</div></div>";
    const stat = (label, a, b) => '<div class="r-stat-label">' + label + '</div><div class="r-row big"><div class="' + (isDraw ? "" : "gold") + '">' + a + '</div><div class="vs"></div><div>' + b + "</div></div>";
    html += stat("Tens captured", left.tens, right.tens) + stat("Total cards", left.cards, right.cards);
    if (rematch) {
      if (rematch.roomClosed) {
        html += '<div class="r-note red">The host has left the room.</div><div class="row"><button class="btn" data-action="end-game">End game</button></div>';
      } else {
        html += '<div class="r-note">Next game starts in ' + ctx.secondsLeft + ' s</div><div class="row">' +
          '<button class="btn primary" data-action="continue-online">Continue</button><button class="btn" data-action="end-game">End game</button></div>';
      }
    } else {
      html += '<div class="row"><button class="btn primary" data-action="play-again">Play again</button><button class="btn" data-action="end-game">End game</button></div>';
    }
    return html + "</div>";
  }
}
