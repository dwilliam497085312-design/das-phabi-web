// The chat panel (a copy of the app's ChatPanel): type a message, quick emoji reactions, the
// conversation, a "Show chat" switch, and tap a message to report it or block the player.
// It lives outside the screens, so new messages never wipe what you are typing.

import { ChatRules } from "./chat.js";

const esc = text => String(text == null ? "" : text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export class ChatPanelView {
  constructor(root, chat, getContext, onToast) {
    this.root = root;
    this.chat = chat;
    this.getContext = getContext; // () => ({ mySeat, landscape })
    this.onToast = onToast;
    this.open = false;
    this.picked = null;
    root.addEventListener("click", e => this.onClick(e));
    root.addEventListener("submit", e => { e.preventDefault(); this.submit(); });
  }

  render() {
    const chat = this.chat;
    if (chat.notice) { this.onToast(chat.notice); chat.notice = null; }
    const ctx = this.getContext();
    const shouldOpen = chat.panelOpen && !!chat.roomCode;
    if (!shouldOpen) {
      if (this.open) { this.root.innerHTML = ""; this.open = false; this.picked = null; }
      return;
    }
    if (!this.open) {
      this.open = true;
      this.root.innerHTML = `<div class="chat-cover" data-chat="close"></div>
        <div class="chat-panel">
          <div class="chat-head"><b>Chat</b><label class="chat-switch">Show chat <input type="checkbox" data-chat="show"></label>
            <button class="link" data-chat="close" aria-label="Close chat">✕</button></div>
          <div class="chat-blocked"></div>
          <form class="chat-type"><input class="chat-input" maxlength="${ChatRules.MAX_LENGTH}" placeholder="Type a message" autocomplete="off" enterkeyhint="send">
            <button class="btn primary small" type="submit">Send</button></form>
          <div class="chat-error"></div>
          <div class="chat-emoji">${ChatRules.REACTIONS.map(e => `<button data-chat="react" data-emoji="${e}">${e}</button>`).join("")}</div>
          <div class="chat-list"></div>
          <div class="chat-pick"></div>
        </div>`;
      this.root.querySelector('[data-chat="show"]').addEventListener("change", e => chat.setShowOthers(e.target.checked));
      if (!matchMedia("(pointer: coarse)").matches) this.root.querySelector(".chat-input").focus();
    }
    this.root.firstElementChild.nextElementSibling.classList.toggle("side", !!ctx.landscape);
    this.root.querySelector('[data-chat="show"]').checked = chat.showOthers;
    const blocked = chat.blocked.size;
    this.set(".chat-blocked", blocked
      ? `<span>Blocked players: ${blocked}</span> <button class="link small" data-chat="unblock">Unblock all</button>`
      : '<span class="muted">Tap a message to report it or block the player.</span>');
    const err = chat.error || (ctx.mySeat === null ? "Take a seat to chat." : "");
    this.set(".chat-error", err ? esc(err) : "");
    const visible = chat.messages.filter(m => chat.showOthers || m.uid === chat.myUid);
    const list = this.root.querySelector(".chat-list");
    const html = visible.map(m => {
      const mine = m.uid === chat.myUid;
      const who = mine ? "You" : m.name;
      const tap = mine ? "" : ` data-chat="pick" data-id="${esc(m.id)}"`;
      return m.kind === "emoji"
        ? `<div class="chat-line react"${tap}>${esc(who)} reacted ${esc(m.text)}</div>`
        : `<div class="chat-line"${tap}><b class="${mine ? "gold" : "green"}">${esc(who)}:</b> ${esc(m.text)}</div>`;
    }).join("");
    if (list._html !== html) {
      list.innerHTML = html;
      list._html = html;
      list.scrollTop = list.scrollHeight;
    }
    const m = this.picked && chat.messages.find(x => x.id === this.picked);
    this.set(".chat-pick", m
      ? `<div class="dialog small-dialog"><h3>${esc(m.name)}</h3><p>${esc(m.text)}</p><div class="row end">
          <button class="btn" data-chat="report">Report</button><button class="btn" data-chat="block">Block</button>
          <button class="btn primary" data-chat="cancel">Cancel</button></div></div>`
      : "");
  }

  set(sel, html) {
    const el = this.root.querySelector(sel);
    if (el && el._html !== html) { el.innerHTML = html; el._html = html; }
  }

  submit() {
    const input = this.root.querySelector(".chat-input");
    if (!input) return;
    if (this.chat.sendText(input.value, this.getContext().mySeat)) {
      input.value = "";
      input.blur();
      // Close after sending, so everyone (you too) sees the message pop up on the table.
      this.chat.closePanel();
    }
  }

  onClick(e) {
    const el = e.target.closest("[data-chat]");
    if (!el) return;
    const chat = this.chat;
    const what = el.dataset.chat;
    if (what === "close") chat.closePanel();
    else if (what === "react") chat.react(el.dataset.emoji, this.getContext().mySeat);
    else if (what === "unblock") chat.unblockAll();
    else if (what === "pick") { this.picked = el.dataset.id; this.render(); }
    else if (what === "cancel") { this.picked = null; this.render(); }
    else if (what === "report") { const id = this.picked; this.picked = null; chat.report(id); this.render(); }
    else if (what === "block") {
      const m = chat.allMessages.find(x => x.id === this.picked);
      this.picked = null;
      if (m) chat.block(m.uid);
      this.render();
    }
  }
}

/** The round chat and reaction buttons, with the red unread badge. */
export function chatButtonsHtml(chat, showReactions) {
  const badge = chat.unread > 0 ? `<span class="badge">${chat.unread > 9 ? "9+" : chat.unread}</span>` : "";
  return `<button class="circle" data-action="open-chat" aria-label="Chat">💬${badge}</button>` +
    `<button class="circle${showReactions ? " on" : ""}" data-action="toggle-reactions" aria-label="Reactions">😀</button>`;
}

export function reactionPopupHtml() {
  return '<div class="reaction-popup">' + ChatRules.REACTIONS.map(e => `<button data-action="send-reaction" data-emoji="${e}">${e}</button>`).join("") + "</div>";
}
