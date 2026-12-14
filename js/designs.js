// Card designs: a copy of the app's CardThemeRegistry. A design only changes how cards and the table
// look; the corner of every card always shows its true rank and suit.
//
// Classic is free. Glossy Black and Renaissance Royal are premium designs: on the website they show
// "Coming soon" (no real-money payments yet). The other designs cost 300 coins in the Coin Store.

import * as E from "./engine.js";

export const DESIGN_PRICE = 300;
export const FREE_DESIGN = "classic";
export const PREMIUM = new Set(["glossy_black", "renaissance_royal"]);

const SUITS4 = { SPADES: "#121212", HEARTS: "#D01C2C", DIAMONDS: "#1559B7", CLUBS: "#0B7A33" };
const SUITS2 = { SPADES: "#121212", HEARTS: "#D01C2C", DIAMONDS: "#D01C2C", CLUBS: "#121212" };

export const DESIGNS = [
  {
    id: "classic", name: "Classic", tagline: "Traditional playing cards. Free, always.",
    images: true, suitColors: SUITS2,
    backTop: "#1E4FA8", backBottom: "#123577", backAccent: "#FFFFFF", emblem: "♠", backPattern: "lattice", backFrame: "plain",
    feltLight: "#0B6E4F", feltDark: "#07492F", rim: "#E8B84B"
  },
  {
    id: "glossy_black", name: "Glossy Black", tagline: "Shiny black cards with white, red and gold suits. Premium.",
    preview: ["assets/cards/previews/glossy_black_ace_spades.webp", "assets/cards/previews/glossy_black_king_hearts.webp"],
    backTop: "#1A1A1A", backBottom: "#000000", backAccent: "#D4AF37", emblem: "♠", backPattern: "none", backFrame: "ornate",
    feltLight: "#1F1F1F", feltDark: "#070707", rim: "#D4AF37"
  },
  {
    id: "renaissance_royal", name: "Renaissance Royal", tagline: "Parchment cards with painted royal portraits. Premium.",
    preview: ["assets/cards/previews/renaissance_royal_ace_spades.webp", "assets/cards/previews/renaissance_royal_king_hearts.webp"],
    backTop: "#7A1424", backBottom: "#3F0A13", backAccent: "#E8B84B", emblem: "👑", backPattern: "none", backFrame: "ornate",
    feltLight: "#5A1A22", feltDark: "#2E0B10", rim: "#E8B84B"
  },
  {
    id: "supercar_carbon", name: "Supercar Carbon", tagline: "Carbon fibre, chrome and racing red. Built for speed.",
    faceTop: "#2A2D33", faceBottom: "#111317", border: "#C9CED6", metallic: true, gloss: true, pattern: "carbon", patternColor: "#FFFFFF",
    suitArt: { SPADES: "🏎️", HEARTS: "🚘", DIAMONDS: "🏁", CLUBS: "⚙️" }, faceArt: { JACK: "🚦", QUEEN: "🔥", KING: "🏆", ACE: "⚡" },
    backTop: "#1B1D22", backBottom: "#0A0B0D", backAccent: "#E11D2E", emblem: "🏎️", backPattern: "carbon", backFrame: "racing",
    feltLight: "#22252B", feltDark: "#0A0B0E", rim: "#E11D2E"
  },
  {
    id: "luxury_currency", name: "Luxury Currency", tagline: "Dollar, rupee, euro and pound in emerald and gold. Pure wealth.",
    faceTop: "#0F3D2E", faceBottom: "#06221A", border: "#D4AF37", metallic: true, gloss: true, pattern: "lattice", patternColor: "#D4AF37",
    suitArt: { SPADES: "$", HEARTS: "₹", DIAMONDS: "€", CLUBS: "£" }, faceArt: { JACK: "💴", QUEEN: "💶", KING: "💷", ACE: "💰" }, artColor: "#E8C766",
    backTop: "#0B3B2C", backBottom: "#041A13", backAccent: "#D4AF37", emblem: "$", backPattern: "lattice", backFrame: "ornate",
    feltLight: "#145C45", feltDark: "#041A13", rim: "#D4AF37"
  },
  {
    id: "predators", name: "Wild Predators", tagline: "Fierce hunters of the wild.",
    faceTop: "#2A0F10", faceBottom: "#120607", border: "#B91C1C",
    suitArt: { SPADES: "🐺", HEARTS: "🦁", DIAMONDS: "🐯", CLUBS: "🦅" }, faceArt: { JACK: "🐊", QUEEN: "🐆", KING: "🦈", ACE: "🐻" },
    backTop: "#1A0A0A", backBottom: "#7F1D1D", backAccent: "#FBBF24", emblem: "🐺", backPattern: "none", backFrame: "plain",
    feltLight: "#3B1010", feltDark: "#150606", rim: "#B91C1C"
  },
  {
    id: "royal_gold", name: "Royal Gold", tagline: "Black-and-gold luxury.",
    faceTop: "#FFFBEB", faceBottom: "#F8E7B0", border: "#B8860B",
    suitArt: { SPADES: "⚜️", HEARTS: "💎", DIAMONDS: "🏆", CLUBS: "🔱" }, faceArt: { JACK: "🛡️", QUEEN: "👸", KING: "👑", ACE: "⭐" },
    backTop: "#111111", backBottom: "#3B2F0B", backAccent: "#E8B84B", emblem: "👑", backPattern: "none", backFrame: "plain",
    feltLight: "#1F2937", feltDark: "#0B1220", rim: "#E8B84B"
  },
  {
    id: "neon", name: "Neon Night", tagline: "Glowing neon on midnight blue.",
    faceTop: "#0F1226", faceBottom: "#05060F", border: "#22D3EE",
    suitArt: { SPADES: "🌙", HEARTS: "💗", DIAMONDS: "🔷", CLUBS: "🎮" }, faceArt: { JACK: "🤖", QUEEN: "🌌", KING: "🚀", ACE: "⚡" },
    backTop: "#0EA5E9", backBottom: "#7C3AED", backAccent: "#22D3EE", emblem: "⚡", backPattern: "none", backFrame: "plain",
    feltLight: "#0F2A4A", feltDark: "#050B1A", rim: "#22D3EE"
  }
];

export function designById(id) { return DESIGNS.find(d => d.id === id) || DESIGNS[0]; }
export function isPremium(id) { return PREMIUM.has(id); }
export function isFree(id) { return id === FREE_DESIGN; }
export function canUse(id, owned) { return isFree(id) || (!isPremium(id) && owned.has(id)); }

// ----- The design in use (remembered in this browser) -----

let current = designById(localStorage.getItem("das_phabi_design"));

export function currentDesign() { return current; }

export function fourColourSuits() { return localStorage.getItem("das_phabi_four_colour") !== "0"; }
export function setFourColourSuits(on) { localStorage.setItem("das_phabi_four_colour", on ? "1" : "0"); }

/** Uses a design (the table and card backs change colour at once). */
export function useDesign(id) {
  current = designById(id);
  localStorage.setItem("das_phabi_design", current.id);
  applyTableColours();
}

/** If the design in use is no longer allowed (another account, or not bought), go back to Classic. */
export function checkDesignAllowed(owned) {
  if (!canUse(current.id, owned)) useDesign(FREE_DESIGN);
}

export function applyTableColours() {
  const d = current;
  const root = document.documentElement.style;
  root.setProperty("--felt-light", d.feltLight);
  root.setProperty("--felt-dark", d.feltDark);
  root.setProperty("--rim", d.rim);
  root.setProperty("--back-top", d.backTop);
  root.setProperty("--back-bottom", d.backBottom);
  root.setProperty("--back-accent", d.backAccent);
}

// ----- Drawing -----

const SYMBOL = { SPADES: "♠", HEARTS: "♥", DIAMONDS: "♦", CLUBS: "♣" };
const RANK_TEXT = { TWO: "2", THREE: "3", FOUR: "4", FIVE: "5", SIX: "6", SEVEN: "7", EIGHT: "8", NINE: "9", TEN: "10", JACK: "J", QUEEN: "Q", KING: "K", ACE: "A" };

/** The inside of a card (picture or drawn design). */
export function faceInnerHtml(card, design = current) {
  const rank = E.rankOf(card);
  const suit = E.suitOf(card);
  if (design.images) {
    return '<img src="assets/cards/classic/' + rank.toLowerCase() + "_" + suit.toLowerCase() + '.webp" alt="" draggable="false">';
  }
  const ink = (design.suitColors && design.suitColors[suit]) || (fourColourSuits() ? SUITS4 : SUITS2)[suit];
  const art = (design.faceArt && design.faceArt[rank]) || (design.suitArt && design.suitArt[suit]) || SYMBOL[suit];
  const outline = design.outline || "#FFFFFF";
  const corner = '<b>' + RANK_TEXT[rank] + "</b><i>" + SYMBOL[suit] + "</i>";
  return '<div class="face ' + (design.pattern ? "pat-" + design.pattern : "") + (design.gloss ? " gloss" : "") + '" style="--face-top:' + design.faceTop +
    ";--face-bottom:" + design.faceBottom + ";--ink:" + ink + ";--outline:" + outline + ";--pattern:" + (design.patternColor || "#fff") + '">' +
    '<span class="art" style="' + (design.artColor ? "color:" + design.artColor : "color:" + ink) + '">' + art + "</span>" +
    '<span class="ci tl">' + corner + '</span><span class="ci br">' + corner + "</span></div>";
}

/** Extra class and style for the card's outer box (border). */
export function faceBoxStyle(design = current) {
  if (design.images) return "";
  return design.metallic
    ? "border:1.5px solid " + design.border + ";box-shadow:inset 0 0 0 1px rgba(255,255,255,.35), 0 2px 4px rgba(0,0,0,.45);"
    : "border:1px solid " + design.border + ";";
}

/** A face-down card in the design's colours. */
export function backInnerHtml(design = current) {
  return '<span class="emblem">' + design.emblem + "</span>";
}

export function backClass(design = current) {
  return "bp-" + design.backPattern + " bf-" + design.backFrame;
}
