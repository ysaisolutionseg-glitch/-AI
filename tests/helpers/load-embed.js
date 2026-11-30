// Test helper: evaluate the classic-script embed.js inside a vm sandbox and
// return the window.YSAWidget API it exposes.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

export function loadEmbed() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const code = fs.readFileSync(path.join(root, "public/widget/embed.js"), "utf8");
  const sandbox = {
    window: {},
    document: {
      currentScript: null,
      readyState: "complete",
      addEventListener() {},
      getElementById() {
        return null;
      },
      createElement() {
        return { style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} };
      },
      body: { appendChild() {} },
      head: { appendChild() {} },
      querySelector() {
        return null;
      },
    },
    console,
    setTimeout,
    clearTimeout,
    URL,
    fetch: () => Promise.resolve({ text: async () => "", json: async () => ({}) }),
  };
  vm.runInNewContext(code, sandbox, { filename: "public/widget/embed.js" });
  return sandbox.window.YSAWidget;
}
