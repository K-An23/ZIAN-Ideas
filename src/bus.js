'use strict';

const { EventEmitter } = require('node:events');

/**
 * In-process pub/sub for live run progress. The HTTP layer subscribes and
 * forwards events to the browser over SSE; the agent publishes into it.
 * Also mirrors every event into the `events` table so the frontend can
 * replay a run after the fact.
 */
class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(200);
    this.recent = [];
    this.recentLimit = 300;
    this.seq = 0;
  }

  /** Publish; `type` is the SSE event name. */
  publish(type, payload = {}) {
    const event = { ...payload, type, seq: ++this.seq, at: new Date().toISOString() };
    this.recent.push(event);
    if (this.recent.length > this.recentLimit) this.recent.splice(0, this.recent.length - this.recentLimit);
    this.emit('event', event);
    this.emit(type, event);
    return event;
  }

  since(seq = 0) {
    return this.recent.filter((e) => e.seq > Number(seq));
  }
}

const bus = new EventBus();

module.exports = { bus, EventBus };
