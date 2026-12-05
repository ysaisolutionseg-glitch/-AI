// Channel registry — one place that knows which messaging channels exist.
// Adapters register themselves here so routes and the admin API can look a
// channel up by name without importing every provider module.

import { WebAdapter } from "./web-adapter.js";
import { TelegramAdapter } from "./telegram-adapter.js";
import { WhatsAppAdapter } from "./whatsapp-adapter.js";

const channels = new Map();

/**
 * Register (or replace) a channel adapter.
 *
 * @param {import("./adapter-interface.js").ChannelAdapter} adapter
 * @returns {object} the registered adapter
 */
export function registerChannel(adapter) {
  if (!adapter || typeof adapter !== "object") {
    throw new Error("registerChannel requires an adapter instance");
  }
  const name = String(adapter.name || "").trim().toLowerCase();
  if (!name) {
    throw new Error("registerChannel requires an adapter with a name");
  }
  channels.set(name, adapter);
  return adapter;
}

/**
 * Look up a channel adapter by name.
 *
 * @param {string} name
 * @returns {object|null}
 */
export function getChannel(name) {
  const key = String(name || "").trim().toLowerCase();
  if (!key) return null;
  return channels.get(key) || null;
}

/**
 * All registered adapters in registration order.
 *
 * @returns {object[]}
 */
export function getAllChannels() {
  return [...channels.values()];
}

function registerDefaults() {
  registerChannel(new WebAdapter());
  registerChannel(new TelegramAdapter());
  registerChannel(new WhatsAppAdapter());
}

/**
 * Clear and restore the built-in channels. Tests and hot reloads use this;
 * runtime code should not need it.
 *
 * @returns {void}
 */
export function resetChannelRegistry() {
  channels.clear();
  registerDefaults();
}

registerDefaults();
