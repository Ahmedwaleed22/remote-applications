// Touch on the display works as on a phone: a swipe scrolls the page under the
// finger, with a fling when the finger lets go, and a tap clicks. noVNC would
// turn a one-finger swipe into a mouse drag, so touches are taken here, before
// they reach noVNC's canvas, and passed on as the wheel and mouse events noVNC
// already understands.

import settings from "../config.json" with { type: "json" };

// touch.wheelStepPixels is how far Chrome scrolls per wheel step. noVNC sends
// one step per 50 pixels of wheel delta, so this keeps the page moving with
// the finger.
const NOVNC_WHEEL_STEP = 50;
const WHEEL_PER_PIXEL = NOVNC_WHEEL_STEP / settings.touch.wheelStepPixels;
// How far a finger may wander and still count as a tap, in CSS pixels.
const TAP_SLOP = settings.touch.tapSlopPixels;
// How much of a fling's speed is left after each 16 ms frame.
const FRICTION = settings.touch.flingFriction;
const EVENTS = ["touchstart", "touchmove", "touchend", "touchcancel"];

export class TouchInput {
  #screen;
  #origin;
  #last;
  #moved = false;
  #velocity = { x: 0, y: 0 };
  #fling = 0;
  #handle = (event) => this.#touch(event);

  /** @param {HTMLElement} screen The element noVNC draws its canvas in. */
  constructor(screen) {
    this.#screen = screen;
    // The browser must not pan or zoom Remote's page while a finger is on
    // the display.
    screen.style.touchAction = "none";
    for (const type of EVENTS) screen.addEventListener(type, this.#handle, { capture: true, passive: false });
  }

  dispose() {
    cancelAnimationFrame(this.#fling);
    for (const type of EVENTS) this.#screen.removeEventListener(type, this.#handle, { capture: true });
  }

  #touch(event) {
    // noVNC never sees a touch. Cancelling it also keeps focus where it
    // is, so an open keyboard stays open while the person taps the page.
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
    const touch = event.touches[0];
    switch (event.type) {
      case "touchstart":
        if (event.touches.length > 1) return;
        cancelAnimationFrame(this.#fling);
        this.#origin = this.#last = { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
        this.#moved = false;
        this.#velocity = { x: 0, y: 0 };
        return;
      case "touchmove":
        if (!touch || !this.#last) return;
        if (!this.#moved && Math.hypot(touch.clientX - this.#origin.x, touch.clientY - this.#origin.y) < TAP_SLOP) return;
        this.#moved = true;
        this.#scrollBy(touch.clientX, touch.clientY, this.#last.x - touch.clientX, this.#last.y - touch.clientY, event.timeStamp);
        return;
      case "touchend":
        if (event.touches.length > 0 || !this.#last) return;
        if (this.#moved) this.#flingFrom(this.#last);
        else this.#click(this.#origin.x, this.#origin.y);
        this.#last = undefined;
        return;
      default: // touchcancel
        this.#last = undefined;
    }
  }

  #scrollBy(x, y, dx, dy, time) {
    const elapsed = Math.max(time - this.#last.time, 1);
    this.#velocity = { x: dx / elapsed, y: dy / elapsed };
    this.#last = { x, y, time };
    this.#wheel(x, y, dx, dy);
  }

  /** Keeps scrolling after the finger lifts, slowing down like a phone does. */
  #flingFrom({ x, y }) {
    let { x: vx, y: vy } = this.#velocity;
    let previous = performance.now();
    const frame = (now) => {
      const elapsed = now - previous;
      previous = now;
      const keep = FRICTION ** (elapsed / 16);
      vx *= keep;
      vy *= keep;
      if (Math.hypot(vx, vy) < 0.05) return;
      this.#wheel(x, y, vx * elapsed, vy * elapsed);
      this.#fling = requestAnimationFrame(frame);
    };
    this.#fling = requestAnimationFrame(frame);
  }

  #wheel(x, y, dx, dy) {
    this.#canvas()?.dispatchEvent(new WheelEvent("wheel", {
      clientX: x, clientY: y, deltaX: dx * WHEEL_PER_PIXEL, deltaY: dy * WHEEL_PER_PIXEL,
      deltaMode: 0, bubbles: true, cancelable: true,
    }));
  }

  #click(x, y) {
    const canvas = this.#canvas();
    if (!canvas) return;
    const send = (target, type) => target.dispatchEvent(new MouseEvent(type, {
      clientX: x, clientY: y, button: 0, buttons: type === "mousedown" ? 1 : 0,
      bubbles: true, cancelable: true, view: window,
    }));
    send(canvas, "mousemove");
    send(canvas, "mousedown");
    // On mousedown noVNC lays an overlay over the whole page to capture the
    // mouse, and takes it away when the overlay gets the mouseup. Send the
    // release to what is under the finger now, as a real mouse would.
    send(document.elementFromPoint(x, y) ?? canvas, "mouseup");
  }

  #canvas() {
    return this.#screen.querySelector("canvas");
  }
}
