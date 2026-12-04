import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("../lib/db-service.js", () => import("./helpers/mock-db.js"));

import { app } from "../src/server.js";
import { createSessionToken } from "../lib/admin.js";
import { LEAD_STATUSES, normalizeStatus, canTransition } from "../lib/lead-status.js";

let server;
let baseUrl;
const cookie = `ys_ai_admin=${createSessionToken()}`;

beforeAll(async () => {
  server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

async function createLead(name = "Status Lead") {
  const res = await fetch(`${baseUrl}/api/widget/lead`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: "demo",
      name,
      propertyType: "شقة",
      location: "التجمع الخامس",
      phone: "01008920677",
    }),
  });
  expect(res.status).toBe(201);
  const body = await res.json();
  const list = await fetch(`${baseUrl}/api/leads?search=${encodeURIComponent(name)}`, {
    headers: { Cookie: cookie },
  });
  const listBody = await list.json();
  return { id: listBody.leads[0].id, status: body.lead.status };
}

describe("lib/lead-status — lifecycle", () => {
  it("exposes the five canonical statuses", () => {
    expect(LEAD_STATUSES).toEqual(["new", "contacted", "qualified", "won", "lost"]);
  });

  it("normalizes canonical and legacy labels", () => {
    expect(normalizeStatus("New Lead")).toBe("new");
    expect(normalizeStatus("Contacted")).toBe("contacted");
    expect(normalizeStatus("Qualified")).toBe("qualified");
    expect(normalizeStatus("Won")).toBe("won");
    expect(normalizeStatus("Lost")).toBe("lost");
    expect(normalizeStatus("contacted")).toBe("contacted");
    expect(normalizeStatus("nonsense")).toBeNull();
  });

  it("allows forward lifecycle transitions only", () => {
    expect(canTransition("new", "contacted")).toBe(true);
    expect(canTransition("contacted", "qualified")).toBe(true);
    expect(canTransition("qualified", "won")).toBe(true);
    expect(canTransition("qualified", "lost")).toBe(true);
    expect(canTransition("new", "won")).toBe(false);
    expect(canTransition("won", "contacted")).toBe(false);
    expect(canTransition("lost", "new")).toBe(false);
    expect(canTransition("new", "new")).toBe(true);
  });
});

describe("PATCH /api/leads/:id/status", () => {
  it("requires admin auth", async () => {
    const res = await fetch(`${baseUrl}/api/leads/123/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "contacted" }),
    });
    expect(res.status).toBe(401);
  });

  it("creates leads with the default new status", async () => {
    const { status } = await createLead("Default Status Lead");
    expect(status).toBe("new");
  });

  it("moves a lead through contacted → qualified → won", async () => {
    const { id } = await createLead("Funnel Lead");

    for (const status of ["contacted", "qualified", "won"]) {
      const res = await fetch(`${baseUrl}/api/leads/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ status }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(normalizeStatus(body.lead.Status)).toBe(status);
    }

    const detail = await fetch(`${baseUrl}/api/leads/${id}`, { headers: { Cookie: cookie } });
    const detailBody = await detail.json();
    expect(normalizeStatus(detailBody.lead.Status)).toBe("won");
    expect(detailBody.lead.contactedAt).toBeTruthy();
  });

  it("rejects an invalid transition", async () => {
    const { id } = await createLead("Invalid Transition Lead");
    const res = await fetch(`${baseUrl}/api/leads/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "won" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_STATUS_TRANSITION");
  });

  it("accepts legacy labels and filters them by canonical status", async () => {
    const { id } = await createLead("Legacy Status Lead");
    const patch = await fetch(`${baseUrl}/api/leads/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "Contacted" }),
    });
    expect(patch.status).toBe(200);

    const list = await fetch(`${baseUrl}/api/leads?status=contacted`, { headers: { Cookie: cookie } });
    const body = await list.json();
    expect(body.leads.some((lead) => lead.id === id)).toBe(true);
  });
});
