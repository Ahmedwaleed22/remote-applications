import { JSDOM } from "jsdom";

// Install DOM globals only for this test. Simulate layout changes explicitly
// since jsdom has no layout engine.
export function mountDOM(t) {
  const { window } = new JSDOM("<main></main>", {
    url: "https://remote.test/",
    pretendToBeVisual: true,
  });
  const previous = new Map();
  function install(name, value) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  }
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Node",
    "AbortController",
    "MouseEvent",
    "WheelEvent",
    "KeyboardEvent",
    "Event",
    "cancelAnimationFrame",
  ]) {
    install(key, window[key]);
  }
  // Touch inertia uses Node’s performance clock, while jsdom timestamps start at window creation.
  install("requestAnimationFrame", (fn) =>
    window.requestAnimationFrame(() => fn(performance.now())),
  );
  const observers = new Set();
  install(
    "ResizeObserver",
    class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(element) {
        this.element = element;
        observers.add(this);
      }
      disconnect() {
        observers.delete(this);
      }
    },
  );
  t.after(() => {
    window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    host: document.querySelector("main"),
    resize(width, height) {
      for (const { element, callback } of observers) {
        Object.defineProperties(element, {
          clientWidth: { configurable: true, value: width },
          clientHeight: { configurable: true, value: height },
        });
        element.getBoundingClientRect = () => ({ width, height });
        callback([{ target: element, contentRect: { width, height } }]);
      }
    },
  };
}
