import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each worker gets an isolated DATA_DIR under /tmp/ys-test-data so tests
    // never write runtime JSON into the repository.
    setupFiles: ["./tests/setup.js"],
  },
});
