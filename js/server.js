// The live connection from this browser to its room on the game server (the same server as the
// Android app). It proves who the player is with their own Firebase login (no secret in the website)
// and reconnects by itself if the connection drops; the server then sends where the game stands.
//
// Browsers cannot add a login header to a live connection, so the login travels as the connection's
// "sub-protocol": ["dasphabi", "bearer.<login token>"]. The server answers "dasphabi".

import { GAME_SERVER } from "./config.js";

export class GameServerConnection {
  /**
   * getToken: async () => Firebase ID token (or null). onMessage(msg) and onProblem(textOrNull) are
   * called for every server message and every connection problem.
   */
  constructor(roomCode, seat, getToken, onMessage, onProblem) {
    this.roomCode = roomCode;
    this.seat = seat;
    this.getToken = getToken;
    this.onMessage = onMessage;
    this.onProblem = onProblem;
    this.socket = null;
    this.closedByUs = false;
    this.attempts = 0;
    this.timer = null;
    this.pingTimer = null;
    this.opened = false;
  }

  url() {
    const room = this.roomCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return GAME_SERVER.replace(/^http/, "ws").replace(/\/+$/, "") + "/room/" + room + "/connect?seat=" + this.seat;
  }

  start() {
    this.closedByUs = false;
    this.connectNow();
  }

  /** Sends one request (start / play / decision). Returns false when not connected right now. */
  send(data) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(data));
    return true;
  }

  /** Drops the connection and connects again (the server then reads the room's seats again). */
  reconnect() {
    const old = this.socket;
    this.socket = null;
    if (old) try { old.close(1000, "Reconnecting"); } catch (e) { /* ignore */ }
    this.connectNow();
  }

  close() {
    this.closedByUs = true;
    clearTimeout(this.timer);
    clearInterval(this.pingTimer);
    const old = this.socket;
    this.socket = null;
    if (old) try { old.close(1000, "Left the game"); } catch (e) { /* ignore */ }
  }

  connectNow() {
    clearTimeout(this.timer);
    const wait = this.attempts > 0 ? Math.min(10000, 1000 * this.attempts) : 0;
    this.timer = setTimeout(() => this.open(), wait);
  }

  async open() {
    if (this.closedByUs) return;
    let token = null;
    try { token = await this.getToken(); } catch (e) { token = null; }
    if (this.closedByUs) return;
    if (!token) {
      this.attempts++;
      this.onProblem("Could not confirm your login. Retrying…");
      this.connectNow();
      return;
    }
    let ws;
    try {
      ws = new WebSocket(this.url(), ["dasphabi", "bearer." + token]);
    } catch (e) {
      this.attempts++;
      this.onProblem("Reconnecting to the game…");
      this.connectNow();
      return;
    }
    this.socket = ws;
    let wasOpen = false;
    ws.onopen = () => {
      if (this.socket !== ws) return;
      wasOpen = true;
      this.attempts = 0;
      this.onProblem(null);
      clearInterval(this.pingTimer);
      // A small "ping" every 20 seconds keeps the connection open (like the app).
      this.pingTimer = setInterval(() => this.send({ type: "ping" }), 20000);
    };
    ws.onmessage = event => {
      if (this.socket !== ws) return;
      let msg = null;
      try { msg = JSON.parse(event.data); } catch (e) { return; }
      if (msg && typeof msg.type === "string") this.onMessage(msg);
    };
    ws.onclose = event => {
      if (this.socket !== ws) return; // an older connection we already replaced
      this.socket = null;
      clearInterval(this.pingTimer);
      if (this.closedByUs) return;
      if (event.code === 4000) {
        // Replaced by a newer connection for the same seat (for example another tab).
        this.onProblem("This game was opened somewhere else (another tab or device).");
        return;
      }
      // A browser does not say why a connection was refused. If it never opened several times in a
      // row, the server most likely refused this login, device or seat.
      this.attempts++;
      if (!wasOpen && this.attempts >= 4) {
        this.onProblem("Could not join this game. Check that you are signed in on this device only and still sitting at this table. Retrying…");
      } else {
        this.onProblem("Reconnecting to the game…");
      }
      this.connectNow();
    };
  }
}
