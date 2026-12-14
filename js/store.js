// The Coin Store's wallet (a copy of the app's WalletClient and WalletViewModel). The wallet lives on
// the game server; the website only asks and shows the answer. Owned designs are remembered in this
// browser too, so they can be used offline.

import { GAME_SERVER } from "./config.js";

export class Wallet {
  constructor(onChange, getIdToken) {
    this.onChange = onChange;
    this.getIdToken = getIdToken;
    this.uid = null;
    this.wallet = null;
    this.owned = new Set();
    this.busy = false;
    this.notice = null;
    this.loadError = false;
  }

  changed() { this.onChange && this.onChange(); }

  /** Switches to this account (null when signed out) and loads its wallet. */
  setAccount(uid) {
    if (uid === this.uid) return;
    this.uid = uid;
    this.wallet = null;
    this.loadError = false;
    let saved = [];
    try { saved = uid ? JSON.parse(localStorage.getItem("das_phabi_owned_" + uid) || "[]") : []; } catch (e) { saved = []; }
    this.owned = new Set(saved);
    this.changed();
    if (uid) this.refresh();
  }

  refresh() { return this.run("", () => this.call("/wallet", null)); }
  buy(designId, designName) { return this.run(designName + " is yours.", () => this.call("/wallet/buy", { design: designId })); }
  getTestCoins() { return this.run("Test coins added.", () => this.call("/wallet/test-coins", {})); }

  async run(success, action) {
    if (!this.uid) { this.notice = "Please sign in to use the Coin Store."; this.changed(); return; }
    if (this.busy) return;
    const uid = this.uid;
    this.busy = true;
    this.loadError = false;
    this.changed();
    try {
      const summary = await action();
      if (uid !== this.uid) return;
      this.show(summary);
      if (success) this.notice = success;
    } catch (e) {
      if (uid !== this.uid) return;
      if (e.wallet) this.show(e.wallet);
      else this.loadError = true;
      this.notice = e.message || "Something went wrong. Please try again.";
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  show(summary) {
    this.wallet = summary;
    this.owned = new Set(summary.owned);
    localStorage.setItem("das_phabi_owned_" + this.uid, JSON.stringify(summary.owned));
  }

  async call(path, body) {
    let token = null;
    try { token = await this.getIdToken(false); } catch (e) { token = null; }
    if (!token) throw new Error("Could not confirm your login. Check the internet connection.");
    let res;
    try {
      res = await fetch(GAME_SERVER + path, {
        method: body ? "POST" : "GET",
        headers: body ? { "Authorization": "Bearer " + token, "Content-Type": "application/json" } : { "Authorization": "Bearer " + token },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      throw new Error("Could not reach the Coin Store. Check the internet connection.");
    }
    let json;
    try { json = await res.json(); } catch (e) { throw new Error("The Coin Store sent an answer the website did not understand."); }
    if (res.status === 401) throw new Error("Please sign in again.");
    const error = json.error || "";
    if ((res.status < 200 || res.status > 299) && error && !("coins" in json)) throw new Error(error);
    const summary = parse(json);
    if (error) { const e = new Error(error); e.wallet = summary; throw e; }
    return summary;
  }
}

function parse(o) {
  const test = o.testCoins;
  return {
    coins: Number(o.coins) || 0,
    owned: Array.isArray(o.owned) ? o.owned.map(String) : [],
    history: Array.isArray(o.history) ? o.history.map(h => ({ at: Number(h.at) || 0, kind: String(h.kind || ""), amount: Number(h.amount) || 0, detail: String(h.detail || ""), balance: Number(h.balance) || 0 })) : [],
    testPerGrant: test ? Number(test.perGrant) : null,
    testLeft: test ? Number(test.left) : null
  };
}

/** A history line for people, e.g. "Bought Neon Night". */
export function describeEntry(entry, designName) {
  if (entry.kind === "buy") return "Bought " + designName(entry.detail);
  if (entry.kind === "test") return "Test coins";
  if (entry.kind === "purchase") return "Bought coins";
  if (entry.kind === "ad") return "Watched an ad";
  return entry.kind;
}
