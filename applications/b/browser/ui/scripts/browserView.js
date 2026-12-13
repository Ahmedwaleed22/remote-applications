// The project's headed Chrome in the drawer, shown and driven over VNC with
// noVNC. Everything on screen is Chrome's own window, and a person's input
// reaches it as real keyboard and mouse events. On a phone, a swipe scrolls,
// a tap clicks and the keyboard button opens the on-screen keyboard. Copy and
// paste reach this device's clipboard on any device (clipboardInput.js).

import settings from "../config.json" with { type: "json" };
import { ClipboardInput } from "./clipboardInput.js";
import { KeyboardInput } from "./keyboardInput.js";
import { TouchInput } from "./touchInput.js";

const KEYBOARD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>';
const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const PASTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>';

export class BrowserView {
  #host;
  #screen;
  #url;
  #setStatus;
  #setActions;
  #rfb;
  #connecting = false;
  #failures = 0;
  #retryTimer;
  #visible = false;
  #disposed = false;
  #observer;
  #touch;
  #keyboard;
  #clipboard;
  #coarse;
  #visibilityChanged = () => this.#checkVisible();

  /**
   * @param {HTMLElement} host The drawer body.
   * @param {object} options
   * @param {() => Promise<string>} options.url A fresh display socket URL.
   * @param {(status: { label: string, active: boolean } | null) => void} [options.setStatus]
   * @param {(actions: object[] | null) => void} [options.setActions]
   */
  constructor(host, { url, setStatus, setActions }) {
    this.#host = host;
    this.#url = url;
    this.#setStatus = setStatus;
    this.#setActions = setActions;
    const root = document.createElement("div");
    root.style.cssText = "position: relative; height: 100%; overflow: hidden;";
    this.#screen = document.createElement("div");
    this.#screen.style.cssText = "height: 100%;";
    root.append(this.#screen);
    host.replaceChildren(root);
    this.#touch = new TouchInput(this.#screen);
    this.#clipboard = new ClipboardInput(root, () => this.#rfb, { onOffer: () => this.#showActions() });
    this.#keyboard = new KeyboardInput(root, () => this.#rfb, (text) => this.#clipboard.paste(text));
    // Touch screens have no copy and paste shortcuts: they get buttons.
    this.#coarse = Boolean(window.matchMedia?.("(any-pointer: coarse)").matches);
    this.#showActions();
    // A closed drawer has no size. Disconnect then, so the browser can stop
    // when nobody uses it.
    this.#observer = new ResizeObserver(this.#visibilityChanged);
    this.#observer.observe(this.#screen);
    document.addEventListener("visibilitychange", this.#visibilityChanged);
    this.#checkVisible();
  }

  dispose() {
    this.#disposed = true;
    this.#observer.disconnect();
    document.removeEventListener("visibilitychange", this.#visibilityChanged);
    this.#touch.dispose();
    this.#keyboard.dispose();
    this.#clipboard.dispose();
    this.#disconnect();
    this.#setActions?.(null);
    this.#host.replaceChildren();
  }

  #checkVisible() {
    const { width, height } = this.#screen.getBoundingClientRect();
    const visible = width >= 1 && height >= 1 && !document.hidden;
    if (visible === this.#visible) return;
    this.#visible = visible;
    if (visible) void this.#connect();
    else this.#disconnect();
  }

  async #connect() {
    if (this.#disposed || !this.#visible || this.#rfb || this.#connecting) return;
    this.#connecting = true;
    this.#status(this.#failures ? "Reconnecting" : "Connecting", false);
    try {
      // Loaded on first use, so Remote's page does not carry noVNC until then.
      const [{ default: RFB }, url] = await Promise.all([import("./vendor/novnc/rfb.js"), this.#url()]);
      if (this.#disposed || !this.#visible) return;
      const rfb = new RFB(this.#screen, url, { shared: true });
      // display.resizeToDrawer: the display takes this drawer's size, for
      // everyone and for agents too. display.scaleToFit: drawers of another
      // size see it scaled to fit.
      rfb.resizeSession = settings.display.resizeToDrawer;
      rfb.scaleViewport = settings.display.scaleToFit;
      rfb.focusOnClick = !this.#keyboard.open;
      rfb.addEventListener("connect", () => {
        this.#failures = 0;
        this.#status("Connected", true);
      });
      rfb.addEventListener("disconnect", () => {
        if (this.#rfb !== rfb) return;
        this.#rfb = undefined;
        this.#retry();
      });
      rfb.addEventListener("clipboard", (event) => this.#clipboard.remoteCopied(event.detail.text));
      this.#rfb = rfb;
    } catch {
      this.#retry();
    } finally {
      this.#connecting = false;
    }
  }

  #retry() {
    if (this.#disposed || !this.#visible) return;
    this.#failures++;
    this.#status("Reconnecting", false);
    const { firstDelayMs, maxDelayMs } = settings.reconnect;
    this.#retryTimer = setTimeout(() => void this.#connect(), Math.min(firstDelayMs * 2 ** (this.#failures - 1), maxDelayMs));
  }

  #disconnect() {
    clearTimeout(this.#retryTimer);
    const rfb = this.#rfb;
    this.#rfb = undefined;
    rfb?.disconnect();
  }

  // The header's buttons: on touch screens the keyboard and paste, and copy
  // whenever this device refused what Chrome copied.
  #showActions() {
    if (this.#disposed) return;
    const actions = [];
    if (this.#clipboard.offered) actions.push({ id: "copy", label: "Copy to this device", icon: COPY, onClick: () => void this.#copy() });
    if (this.#coarse) {
      actions.push({ id: "keyboard", label: "Keyboard", icon: KEYBOARD, onClick: () => this.#keyboard.toggle() });
      actions.push({ id: "paste", label: "Paste into the browser", icon: PASTE, onClick: () => void this.#paste() });
    }
    this.#setActions?.(actions);
  }

  /** Pastes this device's clipboard into the focused field in Chrome. */
  async #paste() {
    if (!this.#rfb) return;
    if (!(await this.#clipboard.pasteFromDevice())) {
      this.#status("Allow clipboard access to paste", true);
      return;
    }
    if (!this.#keyboard.open) this.#rfb?.focus();
  }

  async #copy() {
    if (!(await this.#clipboard.copyOffered())) this.#status("This device did not allow copying", true);
  }

  #status(label, active) {
    this.#setStatus?.({ label, active });
  }
}
