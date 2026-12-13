// The phone's on-screen keyboard for the display. A canvas cannot bring up an
// on-screen keyboard, so a hidden text field does. What is typed into it,
// including autocorrect and predictive text, reaches Chrome as key presses.
// The field always holds some filler text, so Backspace has something to
// delete and produces an input event. What is pasted into it goes through
// the display's clipboard instead of being typed.

const FILLER = "_".repeat(64);
const BACKSPACE = 0xff08;
const RETURN = 0xff0d;

// Keys that do not change the field's text, as X keysyms.
const NAMED_KEYS = {
  Enter: RETURN, Tab: 0xff09, Escape: 0xff1b, Delete: 0xffff,
  ArrowLeft: 0xff51, ArrowUp: 0xff52, ArrowRight: 0xff53, ArrowDown: 0xff54,
  Home: 0xff50, End: 0xff57, PageUp: 0xff55, PageDown: 0xff56,
};

export class KeyboardInput {
  #field;
  #rfb;
  #last = FILLER;

  /**
   * @param {HTMLElement} host Where the hidden field goes.
   * @param {() => object | undefined} rfb The connected noVNC client, if any.
   * @param {(text: string) => void} [onPaste] Pastes text into Chrome.
   */
  constructor(host, rfb, onPaste) {
    this.#rfb = rfb;
    const field = document.createElement("textarea");
    field.setAttribute("aria-label", "Type into the browser");
    for (const [name, value] of Object.entries({ autocapitalize: "off", autocomplete: "off", autocorrect: "off", spellcheck: "false" })) {
      field.setAttribute(name, value);
    }
    // 16 px keeps iOS from zooming the page when the field takes focus.
    field.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;" +
      "resize:none;font-size:16px;pointer-events:none;caret-color:transparent;";
    field.addEventListener("input", () => this.#input());
    field.addEventListener("keydown", (event) => this.#keydown(event));
    field.addEventListener("paste", (event) => {
      event.preventDefault();
      onPaste?.(event.clipboardData?.getData("text/plain") ?? "");
    });
    // A tap on the display would focus noVNC's canvas and close the
    // keyboard; it should not while the keyboard is open.
    field.addEventListener("focus", () => this.#setCanvasFocus(false));
    field.addEventListener("blur", () => this.#setCanvasFocus(true));
    host.append(field);
    this.#field = field;
  }

  get open() {
    return document.activeElement === this.#field;
  }

  /** Opens or closes the on-screen keyboard; call it from a tap or click. */
  toggle() {
    if (this.open) {
      this.#field.blur();
      return;
    }
    this.#reset();
    this.#field.focus({ preventScroll: true });
  }

  dispose() {
    this.#field.remove();
  }

  #reset() {
    this.#field.value = this.#last = FILLER;
    this.#field.setSelectionRange(FILLER.length, FILLER.length);
  }

  #input() {
    const rfb = this.#rfb();
    const { removed, added } = textChange(this.#last, this.#field.value);
    for (let i = 0; i < removed; i++) rfb?.sendKey(BACKSPACE, "Backspace");
    for (const char of added) {
      const keysym = keysymFor(char);
      if (keysym) rfb?.sendKey(keysym, null);
    }
    this.#last = this.#field.value;
    if (this.#last.length < FILLER.length / 2 || this.#last.length > FILLER.length * 4) this.#reset();
  }

  #keydown(event) {
    const keysym = NAMED_KEYS[event.key];
    if (!keysym || event.isComposing) return;
    event.preventDefault();
    this.#rfb()?.sendKey(keysym, event.code || null);
  }

  #setCanvasFocus(enabled) {
    const rfb = this.#rfb();
    if (rfb) rfb.focusOnClick = enabled;
  }
}

/** What changed from before to after: characters deleted from the end, then characters added. */
export function textChange(before, after) {
  const a = Array.from(before);
  const b = Array.from(after);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return { removed: a.length - same, added: b.slice(same) };
}

/** The X keysym that types char: Latin-1 keysyms equal their code point, the rest use X's Unicode range. */
export function keysymFor(char) {
  if (char === "\n") return RETURN;
  const code = char.codePointAt(0);
  if (code < 0x20 || code === 0x7f) return 0;
  return code < 0x100 ? code : 0x01000000 + code;
}
