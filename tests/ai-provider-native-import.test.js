import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const projectRoot = fileURLToPath(new URL("../", import.meta.url));

describe("AI provider native ESM import", () => {
  it("imports api/chat.js successfully under native Node ESM", async () => {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        'const chatModule = await import("./api/chat.js"); if (typeof chatModule.chatHandler !== "function") process.exit(2); process.stdout.write("native-import-ok");',
      ],
      { cwd: projectRoot },
    );

    expect(stdout).toBe("native-import-ok");
    expect(stderr).toBe("");
  });
});
