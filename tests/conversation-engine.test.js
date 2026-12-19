import { describe, it, expect } from "vitest";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { REAL_ESTATE } from "../lib/templates/index.js";

describe("lib/conversation/engine — qualification flow", () => {
  it("starts the flow in intro and asks for the name", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "مرحبا", state: { step: "intro", data: {}, extractedData: {} } });
    expect(result.reply).toContain("أهلاً");
    expect(result.state.step).toBe("name");
    expect(result.isComplete).toBe(false);
  });

  it("collects the name and moves to property type", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ message: "Ahmed", state: { step: "name", data: {}, extractedData: {} } });
    expect(result.extracted.name).toBe("Ahmed");
    expect(result.state.step).toBe("propertyType");
  });

  it("uses quick replies for property type", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({ quickReply: "شقة", state: { step: "propertyType", data: {}, extractedData: {} } });
    expect(result.extracted.propertyType).toBe("شقة");
    expect(result.state.step).toBe("purpose");
    expect(result.quickReplies).toBeNull();
  });

  it("runs the full qualification flow to done", async () => {
    const engine = createConversationEngine();
    let state = { step: "intro", data: {}, extractedData: {} };
    let result = await engine.process({ message: "مرحبا", state });
    state = result.state;
    result = await engine.process({ message: "Ahmed", state });
    state = result.state;
    result = await engine.process({ quickReply: "شقة", state });
    state = result.state;
    result = await engine.process({ message: "سكني", state });
    state = result.state;
    result = await engine.process({ message: "معايا 3 مليون", state });
    state = result.state;
    result = await engine.process({ message: "التجمع الخامس", state });
    state = result.state;
    result = await engine.process({ message: "01008920677", state });
    state = result.state;
    // The optional email step follows the phone; skipping it keeps the flow.
    expect(result.state.step).toBe("email");
    result = await engine.process({ message: "تخطى", state });
    state = result.state;
    expect(result.state.step).toBe("summary");
    result = await engine.process({ message: "صح", state });
    state = result.state;
    expect(result.state.step).toBe("done");
    expect(result.isComplete).toBe(true);
    expect(result.extracted.phone).toBe("01008920677");
    expect(result.extracted.budget.amount).toBe(3000000);
  });

  it("rotates intro greetings and counts each greeting", async () => {
    const engine = createConversationEngine();
    const first = await engine.process({
      message: "السلام عليكم",
      state: { step: "intro", data: {}, extractedData: {} },
    });
    expect(first.reply).toBe(REAL_ESTATE.greetings[0]);
    expect(first.state.step).toBe("name");
    expect(first.state.greetingCount).toBe(1);

    const second = await engine.process({
      message: "مرحبا",
      state: { step: "intro", greetingCount: 1, data: {}, extractedData: {} },
    });
    expect(second.reply).toBe(REAL_ESTATE.greetings[1]);
    expect(second.state.greetingCount).toBe(2);
  });

  it("acknowledges a mid-flow greeting and re-asks without changing data", async () => {
    const engine = createConversationEngine();
    const state = {
      step: "propertyType",
      greetingCount: 1,
      data: { name: "Ahmed" },
      extractedData: { name: "Ahmed" },
    };
    const result = await engine.process({ message: "السلام عليكم", state });

    expect(result.state.step).toBe("propertyType");
    expect(result.state.data).toEqual(state.data);
    expect(result.extracted).toEqual(state.extractedData);
    expect(result.state.greetingCount).toBe(2);
    expect(result.reply).toContain(REAL_ESTATE.greetings[1]);
    expect(result.reply).toContain("ايه نوع العقار");
  });

  it("opens summary edit mode with quick replies for filled fields", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "خطأ",
      state: {
        step: "summary",
        data: { name: "Ahmed", propertyType: "شقة", phone: "01008920677" },
        extractedData: { name: "Ahmed", propertyType: "شقة", phone: "01008920677" },
      },
    });

    expect(result.state.step).toBe("edit");
    expect(result.quickReplies).toEqual(["الاسم", "نوع العقار", "الموبايل"]);
    expect(result.reply).toContain("تعدّل");
  });

  it("edits a selected summary field and returns to the summary", async () => {
    const engine = createConversationEngine();
    const summaryState = {
      step: "summary",
      data: { name: "Ahmed", propertyType: "شقة", phone: "01008920677" },
      extractedData: { name: "Ahmed", propertyType: "شقة", phone: "01008920677" },
    };
    const edit = await engine.process({ message: "عدلت", state: summaryState });
    const field = await engine.process({ quickReply: "الاسم", state: edit.state });
    const corrected = await engine.process({ message: "سارة", state: field.state });

    expect(corrected.extracted.name).toBe("سارة");
    expect(corrected.state.step).toBe("summary");
    expect(corrected.reply).toContain("سارة");
  });

  it("allows a correction to overwrite the current field", async () => {
    const engine = createConversationEngine();
    const correction = await engine.process({
      message: "عدلت",
      state: {
        step: "name",
        data: { name: "Ahmed" },
        extractedData: { name: "Ahmed" },
      },
    });
    expect(correction.state.step).toBe("name");
    expect(correction.extracted.name).toBe("Ahmed");

    const corrected = await engine.process({ message: "سارة", state: correction.state });
    expect(corrected.extracted.name).toBe("سارة");
    expect(corrected.state.step).toBe("propertyType");
  });

  it("redirects off-topic input and re-asks without storing it", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "اعملي موقع",
      state: { step: "location", data: { name: "Ahmed" }, extractedData: { name: "Ahmed" } },
    });

    expect(result.state.step).toBe("location");
    expect(result.extracted).toEqual({ name: "Ahmed" });
    expect(result.reply).toContain("العقار");
    expect(result.reply).toContain("فين المكان المفضل");
  });

  it("marks an explicit human handoff request without advancing", async () => {
    const engine = createConversationEngine();
    const result = await engine.process({
      message: "عايز أكلم مسؤول",
      state: { step: "budget", data: { name: "Ahmed" }, extractedData: { name: "Ahmed" } },
    });

    expect(result.state.handoffRequested).toBe(true);
    expect(result.state.step).toBe("budget");
    expect(result.extracted).toEqual({ name: "Ahmed" });
    expect(result.reply).toContain("مسؤول");
  });

  it("escalates repeated invalid input from quick replies to skip to handoff", async () => {
    const engine = createConversationEngine();
    let state = { step: "name", data: {}, extractedData: {} };

    const first = await engine.process({ message: "123", state });
    expect(first.state.retryCount).toBe(1);
    expect(first.quickReplies?.length).toBeGreaterThan(0);

    const second = await engine.process({ message: "123", state: first.state });
    expect(second.state.retryCount).toBe(2);
    expect(second.quickReplies).toContain("تخطى");
    expect(second.reply).toContain("بطريقة تانية");

    const third = await engine.process({ message: "123", state: second.state });
    expect(third.state.retryCount).toBe(3);
    expect(third.reply).toContain("مسؤول");
    expect(third.extracted.name).toBeUndefined();
  });
});
