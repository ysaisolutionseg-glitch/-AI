import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createTransport, resetEmailTransport } from "../lib/email.js";

const smtpEnvironmentNames = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"];

describe("email transport compatibility", () => {
  it("declares the patched Nodemailer dependency", () => {
    const packageJson = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8")
    );

    expect(packageJson.dependencies.nodemailer).toBe("^10.6.5");
  });

  it("constructs a real transport with a sendMail function", () => {
    const originalEnvironment = new Map(
      smtpEnvironmentNames.map((name) => [name, process.env[name]])
    );

    resetEmailTransport();
    try {
      process.env.SMTP_HOST = "smtp.transport-test.invalid";
      process.env.SMTP_PORT = "2525";
      process.env.SMTP_USER = "transport-test@example.invalid";
      process.env.SMTP_PASS = "transport-test-password";

      const transport = createTransport();

      expect(transport).not.toBeNull();
      expect(typeof transport.sendMail).toBe("function");
    } finally {
      resetEmailTransport();
      for (const [name, value] of originalEnvironment) {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
    }
  });
});
