// Copy and paste between this device and Chrome in the display, on any
// device. The display has its own clipboard: a key press reaches Chrome as
// keys, and Chrome pastes what the display's clipboard holds. So:
//
// - The paste shortcut (Cmd+V on Apple devices, Ctrl+V elsewhere) lets the
//   browser paste into a hidden field, which needs no permission. The text
//   goes to the display's clipboard, and Chrome gets Ctrl+V.
// - What Chrome copies comes back from the display and is written to this
//   device's clipboard. After a copy shortcut (Cmd or Ctrl with C or X), the
//   clipboard item is written during the key press and its text follows, for
//   browsers that allow writing only then. When the device refuses, the drawer
//   offers a button that copies it.
// - On Apple devices other Cmd shortcuts reach Chrome as Ctrl ones, since
//   Chrome in the display runs on Linux.
// - Touch screens paste with the drawer's paste button and the on-screen
//   keyboard's own paste.

const CONTROL_L = 0xffe3;
const KEY_V = 0x0076;
const COPY_WAIT_MS = 2000;
const PASTE_WAIT_MS = 300;

/** Whether this device copies and pastes with Cmd: Macs, iPhones and iPads. */
export function applePlatform(nav = globalThis.navigator) {
  return /mac|iphone|ipad|ipod/i.test(nav?.userAgentData?.platform || nav?.platform || "");
}

/**
 * What a key press asks of the clipboard: `{ action, keysym }` with action
 * "paste", "copy" or "shortcut" (another Cmd shortcut on an Apple device), or
 * null for a key noVNC sends as it is.
 */
export function shortcutFor(event, apple) {
  if (event.altKey || !(apple ? event.metaKey : event.ctrlKey)) return null;
  // The letter as typed, or the key's place for layouts without Latin letters.
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase()
    : /^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : "";
  if (letter === "v") return { action: "paste", keysym: KEY_V };
  if (letter === "c" || letter === "x") return { action: "copy", keysym: letter.charCodeAt(0) };
  if (!apple) return null;
  const key = letter || ([...event.key].length === 1 ? event.key : "");
  return key ? { action: "shortcut", keysym: key.codePointAt(0) } : null;
}

const editable = (element) => Boolean(element?.isContentEditable) || /^(INPUT|TEXTAREA|SELECT)$/.test(element?.tagName ?? "");

export class ClipboardInput {
  #root;
  #rfb;
  #apple;
  #clipboard;
  #ClipboardItem;
  #onOffer;
  #catcher;
  #refocusTimer;
  #pasteHoldsControl = false;
  #expecting;
  #copyTimer;
  #offered = "";
  #pasted = "";

  /**
   * @param {HTMLElement} root The drawer's display, ahead of noVNC's canvas.
   * @param {() => object | undefined} rfb The connected noVNC client, if any.
   * @param {object} [options]
   * @param {boolean} [options.apple] Whether shortcuts use Cmd; detected when left out.
   * @param {(offered: boolean) => void} [options.onOffer] Called when a copy waits for the copy button, and when it no longer does.
   */
  constructor(root, rfb, { apple = applePlatform(), onOffer, clipboard = globalThis.navigator?.clipboard, ClipboardItem = globalThis.ClipboardItem } = {}) {
    this.#root = root;
    this.#rfb = rfb;
    this.#apple = apple;
    this.#onOffer = onOffer;
    this.#clipboard = clipboard;
    this.#ClipboardItem = ClipboardItem;
    const catcher = document.createElement("textarea");
    catcher.tabIndex = -1;
    catcher.setAttribute("aria-hidden", "true");
    catcher.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;resize:none;font-size:16px;pointer-events:none;";
    catcher.addEventListener("paste", (event) => {
      event.preventDefault();
      clearTimeout(this.#refocusTimer);
      this.#refocus();
      this.paste(event.clipboardData?.getData("text/plain") ?? "", this.#pasteHoldsControl);
    });
    // Whatever else reaches the field gives the display its keys back.
    catcher.addEventListener("keyup", () => this.#refocus());
    root.append(catcher);
    this.#catcher = catcher;
    root.addEventListener("keydown", this.#keydown, true);
  }

  dispose() {
    clearTimeout(this.#refocusTimer);
    this.#settle(null);
    this.#root.removeEventListener("keydown", this.#keydown, true);
    this.#catcher.remove();
  }

  /** Whether something Chrome copied waits for `copyOffered`. */
  get offered() {
    return Boolean(this.#offered);
  }

  /**
   * Pastes text into the focused field in Chrome, through the display's
   * clipboard. holdsControl: the person holds Ctrl, which noVNC passes on,
   * so it stays down.
   */
  paste(text, holdsControl = false) {
    const rfb = this.#rfb();
    if (!rfb || !text) return;
    this.#pasted = text;
    rfb.clipboardPasteFrom(text);
    this.#sendWithControl(rfb, KEY_V, holdsControl);
  }

  /** Pastes this device's clipboard; call it from a tap or click. False when the device refuses. */
  async pasteFromDevice() {
    let text;
    try {
      text = await this.#clipboard.readText();
    } catch {
      return false;
    }
    this.paste(text);
    return true;
  }

  /** What Chrome copied, as the display reports it. */
  remoteCopied(text) {
    if (this.#settle(text)) return;
    // What was just pasted from this device is on its clipboard already.
    if (text !== this.#pasted) this.#write(text);
  }

  /** Copies what the device refused earlier; call it from a tap or click. False when it refuses again. */
  async copyOffered() {
    try {
      await this.#clipboard.writeText(this.#offered);
    } catch {
      return false;
    }
    this.#offer("");
    return true;
  }

  #keydown = (event) => {
    const rfb = this.#rfb();
    // The on-screen keyboard's field handles its own paste.
    if (!rfb || editable(event.target)) return;
    if (this.#apple && event.key === "Meta") {
      // Cmd alone means nothing to Chrome on Linux; noVNC would send it as Alt.
      event.stopPropagation();
      return;
    }
    const shortcut = shortcutFor(event, this.#apple);
    if (!shortcut) return;
    if (shortcut.action === "copy") this.#expectCopy();
    // Ctrl+C and Ctrl+X go to Chrome through noVNC like any other key.
    if (shortcut.action === "copy" && !this.#apple) return;
    event.stopPropagation();
    if (shortcut.action === "paste") {
      // Not prevented, so the browser pastes, into the field focused now.
      this.#pasteHoldsControl = !this.#apple;
      this.#catcher.focus({ preventScroll: true });
      clearTimeout(this.#refocusTimer);
      this.#refocusTimer = setTimeout(() => this.#refocus(), PASTE_WAIT_MS);
      return;
    }
    event.preventDefault();
    this.#sendWithControl(rfb, shortcut.keysym, false);
  };

  #refocus() {
    if (document.activeElement !== this.#catcher) return;
    const rfb = this.#rfb();
    if (rfb) rfb.focus();
    else this.#catcher.blur();
  }

  // Ctrl is pressed even when the person holds it: on Windows noVNC holds a
  // Ctrl back briefly, in case it is the start of AltGr.
  #sendWithControl(rfb, keysym, holdsControl) {
    rfb.sendKey(CONTROL_L, "ControlLeft", true);
    rfb.sendKey(keysym, null);
    if (!holdsControl) rfb.sendKey(CONTROL_L, "ControlLeft", false);
  }

  // After a copy shortcut: write a clipboard item now, during the key press,
  // whose text is what Chrome copies next.
  #expectCopy() {
    this.#settle(null);
    if (!this.#ClipboardItem || !this.#clipboard?.write) return;
    const text = new Promise((resolve) => { this.#expecting = resolve; });
    this.#copyTimer = setTimeout(() => this.#settle(null), COPY_WAIT_MS);
    const blob = text.then((copied) => copied === null ? Promise.reject(new Error("Chrome copied nothing")) : new Blob([copied], { type: "text/plain" }));
    blob.catch(() => {});
    const fallBack = () => text.then((copied) => copied !== null && this.#write(copied));
    try {
      this.#clipboard.write([new this.#ClipboardItem({ "text/plain": blob })]).then(() => this.#offer(""), fallBack);
    } catch {
      fallBack();
    }
  }

  // Hands text to the pending clipboard item, if there is one.
  #settle(text) {
    const resolve = this.#expecting;
    this.#expecting = undefined;
    clearTimeout(this.#copyTimer);
    resolve?.(text);
    return Boolean(resolve);
  }

  #write(text) {
    const offer = () => this.#offer(text);
    if (!this.#clipboard?.writeText) offer();
    else this.#clipboard.writeText(text).then(() => this.#offer(""), offer);
  }

  #offer(text) {
    if (text === this.#offered) return;
    this.#offered = text;
    this.#onOffer?.(Boolean(text));
  }
}
