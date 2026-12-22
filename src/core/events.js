/**
 * Synchronous event bus that keeps systems decoupled.
 * Event names and payloads are listed in docs/CONTRACT.md.
 */
import { createLogger } from './logger.js';

const log = createLogger('events');

export class EventBus {
  #handlers = new Map();

  /** Subscribe. @returns {() => void} a function that unsubscribes. */
  on(name, handler) {
    if (!this.#handlers.has(name)) this.#handlers.set(name, new Set());
    this.#handlers.get(name).add(handler);
    return () => this.#handlers.get(name)?.delete(handler);
  }

  /** Emit. One failing handler is logged and never stops the others. */
  emit(name, payload = {}) {
    for (const handler of this.#handlers.get(name) ?? []) {
      try { handler(payload); } catch (error) { log.error(`handler for ${name} failed`, error); }
    }
  }
}
