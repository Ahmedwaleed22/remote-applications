// The project's rules for agents using the browser, on the project's settings
// page. They replace the skill's default rules, and agents read them from
// /workspace/.browser/instructions.md before they use the browser. The panel
// reaches the Browser service through Remote's socket relay, as the drawer
// does: one short connection to load the rules and one for each save.

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>';

const PANEL = `<section class="remote-browser-settings">
  <header class="remote-browser-settings__header">
    <div class="remote-browser-settings__icon">${ICON}</div>
    <div>
      <h3 class="remote-browser-settings__title">Browser instructions for agents</h3>
      <p class="remote-browser-settings__lead">Agents in this project read these rules before they use the browser. Saving them replaces Browser's default rules in this project.</p>
    </div>
  </header>
  <div class="remote-browser-settings__body">
    <textarea class="remote-browser-settings__text" rows="16" spellcheck="false" aria-label="Browser instructions for agents"></textarea>
    <div class="remote-browser-settings__actions">
      <span class="remote-browser-settings__status" role="status"></span>
      <button type="button" class="remote-browser-settings__button" data-defaults>Use the defaults</button>
      <button type="button" class="remote-browser-settings__button remote-browser-settings__button--primary" data-save>Save</button>
    </div>
  </div>
</section>`;

export class InstructionsPanel {
  #url;
  #WebSocket;

  /**
   * @param {() => Promise<string>} url A fresh socket URL for the service's /instructions.
   * @param {typeof WebSocket} [WebSocketClass]
   */
  constructor(url, WebSocketClass = globalThis.WebSocket) {
    this.#url = url;
    this.#WebSocket = WebSocketClass;
  }

  /** Draws the panel into the slot's host; returns its cleanup. */
  mount(host) {
    host.innerHTML = PANEL;
    const text = host.querySelector("textarea");
    const status = host.querySelector("[role=status]");
    const save = host.querySelector("[data-save]");
    const defaults = host.querySelector("[data-defaults]");
    let disposed = false;
    let loaded;
    const show = (message) => { status.textContent = message; };
    // Save stays off until the rules have loaded, so a failed load can never
    // save an empty box over the project's rules.
    const busy = (value) => { save.disabled = defaults.disabled = text.disabled = value || !loaded; };

    const request = async (message, describe) => {
      busy(true);
      try {
        const state = await this.exchange(message);
        if (disposed) return;
        if (state.error) {
          show(state.error);
          return;
        }
        loaded = state;
        text.value = state.text;
        show(describe(state));
      } catch (error) {
        if (!disposed) show(loaded ? error.message : `${error.message} Reload this page to try again.`);
      } finally {
        if (!disposed) busy(false);
      }
    };

    show("Loading…");
    void request(undefined, (state) => state.custom ? "This project's own rules." : "Browser's default rules.");
    save.onclick = () => {
      show("Saving…");
      void request({ text: text.value }, (state) => state.custom
        ? "Saved. Agents follow these rules from their next browser task."
        : "Saved. Agents follow Browser's default rules.");
    };
    defaults.onclick = () => {
      text.value = loaded.defaults;
      show("Save to go back to Browser's default rules.");
    };
    return () => { disposed = true; };
  }

  /**
   * One exchange with the service: its current state, or, given a message,
   * the state after it saved the message.
   */
  async exchange(message) {
    const socket = new this.#WebSocket(await this.#url());
    return new Promise((resolve, reject) => {
      let sent = false;
      socket.onmessage = ({ data }) => {
        const state = JSON.parse(data);
        if (message && !sent && !state.error) {
          sent = true;
          socket.send(JSON.stringify(message));
          return;
        }
        socket.close();
        resolve(state);
      };
      socket.onclose = () => reject(new Error("Could not reach Browser in this project."));
    });
  }
}
