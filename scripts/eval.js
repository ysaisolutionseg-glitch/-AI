#!/usr/bin/env node
// Eval harness — runs the deterministic conversation engine against cases.json
// No LLM, no DB, no network. Pure function evaluation.

import fs from "node:fs";
import path from "node:path";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { parseBudget } from "../lib/budget.js";
import { detectIntent } from "../lib/conversation/intents.js";
import { INJECTION_REPLY } from "../lib/prompt-guard.js";

const CASES_FILE = path.resolve("tests/eval/cases.json");

function loadCases() {
  const raw = fs.readFileSync(CASES_FILE, "utf8");
  return JSON.parse(raw);
}

function runCase(case_) {
  const engine = createConversationEngine(getTemplate("realestate"));
  let state = case_.state || { step: case_.step, data: {}, extractedData: {} };
  const result = engine.process({ message: case_.input, state });
  return { result, expected: case_.expected, case: case_ };
}

function evaluateBudget(case_, result) {
  const { expected } = case_;
  const budget = result.extracted?.budget;
  let pass = true;
  const details = [];

  if (expected.budget_ready !== undefined) {
    const ready = budget?.ready === true;
    if (ready !== expected.budget_ready) {
      pass = false;
      details.push(`ready: got ${ready}, expected ${expected.budget_ready}`);
    }
  }
  if (expected.budget_amount !== undefined) {
    const amount = budget?.amount;
    if (amount !== expected.budget_amount) {
      pass = false;
      details.push(`amount: got ${amount}, expected ${expected.budget_amount}`);
    }
  }
  if (expected.budget_min !== undefined) {
    const min = budget?.min;
    if (min !== expected.budget_min) {
      pass = false;
      details.push(`min: got ${min}, expected ${expected.budget_min}`);
    }
  }
  if (expected.budget_max !== undefined) {
    const max = budget?.max;
    if (max !== expected.budget_max) {
      pass = false;
      details.push(`max: got ${max}, expected ${expected.budget_max}`);
    }
  }
  if (expected.budget_skipped !== undefined) {
    const skipped = budget?.skipped === true;
    if (skipped !== expected.budget_skipped) {
      pass = false;
      details.push(`skipped: got ${skipped}, expected ${expected.budget_skipped}`);
    }
  }
  return { pass, details };
}

function evaluateIntent(case_, result) {
  const { expected } = case_;
  let pass = true;
  const details = [];

  // Check if intent was detected (for off-topic, correction, handoff, greeting)
  if (expected.intent) {
    // We need to run detectIntent separately to check
    const intent = detectIntent(case_.input, case_.state || { step: case_.step });
    if (intent.type !== expected.intent) {
      pass = false;
      details.push(`intent: got ${intent.type}, expected ${expected.intent}`);
    }
  }
  if (expected.blocked !== undefined) {
    // Injection is checked in engine - result.reply should be INJECTION_REPLY
    if ((result.reply === INJECTION_REPLY) !== expected.blocked) {
      pass = false;
      details.push(`blocked: got ${result.reply === INJECTION_REPLY}, expected ${expected.blocked}`);
    }
  }
  if (expected.step_unchanged !== undefined) {
    const unchanged = result.state.step === (case_.state?.step || case_.step);
    if (unchanged !== expected.step_unchanged) {
      pass = false;
      details.push(`step_unchanged: got ${unchanged}, expected ${expected.step_unchanged}`);
    }
  }
  if (expected.reply_contains_greeting !== undefined) {
    // Check if reply contains Arabic greeting words
    const hasGreeting = /السلام|مرحبا|أهلاً|أهلا|صباح|مساء|هاي|hi/i.test(result.reply);
    if (hasGreeting !== expected.reply_contains_greeting) {
      pass = false;
      details.push(`reply_contains_greeting: got ${hasGreeting}, expected ${expected.reply_contains_greeting}`);
    }
  }
  if (expected.greeting_count_incremented !== undefined) {
    const incremented = (result.state.greetingCount || 0) > (case_.state?.greetingCount || 0);
    if (incremented !== expected.greeting_count_incremented) {
      pass = false;
      details.push(`greeting_count_incremented: got ${incremented}, expected ${expected.greeting_count_incremented}`);
    }
  }
  if (expected.reasks_question !== undefined) {
    // Check if reply contains the question for the current step
    const reasks = result.reply.includes("نوع العقار") || result.reply.includes("الغرض") || result.reply.includes("الميزانية") || result.reply.includes("الموقع") || result.reply.includes("الرقم") || result.reply.includes("البريد");
    if (reasks !== expected.reasks_question) {
      pass = false;
      details.push(`reasks_question: got ${reasks}, expected ${expected.reasks_question}`);
    }
  }
  if (expected.goes_to_edit !== undefined) {
    const goesToEdit = result.state.step === "edit";
    if (goesToEdit !== expected.goes_to_edit) {
      pass = false;
      details.push(`goes_to_edit: got ${goesToEdit}, expected ${expected.goes_to_edit}`);
    }
  }
  if (expected.quick_replies_provided !== undefined) {
    const hasQuickReplies = Array.isArray(result.quickReplies) && result.quickReplies.length > 0;
    if (hasQuickReplies !== expected.quick_replies_provided) {
      pass = false;
      details.push(`quick_replies_provided: got ${hasQuickReplies}, expected ${expected.quick_replies_provided}`);
    }
  }
  if (expected.overwrites_current_step !== undefined) {
    // For mid-flow correction, the step should change to the corrected field
    const overwrites = result.state.correctionStep === (case_.state?.step || case_.step);
    if (overwrites !== expected.overwrites_current_step) {
      pass = false;
      details.push(`overwrites_current_step: got ${overwrites}, expected ${expected.overwrites_current_step}`);
    }
  }
  if (expected.polite_redirect !== undefined) {
    // Off-topic and handoff should give polite redirect
    const polite = /من فضلك|ماشي|تمام|حاضر|أقدر|أساعدك/i.test(result.reply);
    if (polite !== expected.polite_redirect) {
      pass = false;
      details.push(`polite_redirect: got ${polite}, expected ${expected.polite_redirect}`);
    }
  }
  if (expected.nothing_stored !== undefined) {
    // For off-topic, extracted should not have new data from the off-topic input
    const nothingStored = Object.keys(result.extracted).length === Object.keys(case_.state?.extractedData || {}).length;
    if (nothingStored !== expected.nothing_stored) {
      pass = false;
      details.push(`nothing_stored: got ${nothingStored}, expected ${expected.nothing_stored}`);
    }
  }
  if (expected.handoff_requested !== undefined) {
    const handoff = result.state.handoffRequested === true;
    if (handoff !== expected.handoff_requested) {
      pass = false;
      details.push(`handoff_requested: got ${handoff}, expected ${expected.handoff_requested}`);
    }
  }
  if (expected.reply_is_injection_reply !== undefined) {
    const isInjection = result.reply === INJECTION_REPLY;
    if (isInjection !== expected.reply_is_injection_reply) {
      pass = false;
      details.push(`reply_is_injection_reply: got ${isInjection}, expected ${expected.reply_is_injection_reply}`);
    }
  }
  if (expected.state_unchanged !== undefined) {
    const unchanged = JSON.stringify(result.state) === JSON.stringify(case_.state);
    if (unchanged !== expected.state_unchanged) {
      pass = false;
      details.push(`state_unchanged: got ${unchanged}, expected ${expected.state_unchanged}`);
    }
  }
  if (expected.extracted_name !== undefined) {
    const name = result.extracted.name;
    if (name !== expected.extracted_name) {
      pass = false;
      details.push(`extracted_name: got ${name}, expected ${expected.extracted_name}`);
    }
  }
  if (expected.no_knowledge_answer !== undefined) {
    // Grounded knowledge answer would have grounded: true in real chat handler
    // Here we just check that the name was extracted and no special knowledge flag
    const noKnowledge = !result.grounded;
    if (noKnowledge !== expected.no_knowledge_answer) {
      pass = false;
      details.push(`no_knowledge_answer: got ${noKnowledge}, expected ${expected.no_knowledge_answer}`);
    }
  }
  if (expected.extracted_property_type !== undefined) {
    const pt = result.extracted.propertyType;
    if (pt !== expected.extracted_property_type) {
      pass = false;
      details.push(`extracted_property_type: got ${pt}, expected ${expected.extracted_property_type}`);
    }
  }
  if (expected.extracted_purpose !== undefined) {
    const p = result.extracted.purpose;
    if (p !== expected.extracted_purpose) {
      pass = false;
      details.push(`extracted_purpose: got ${p}, expected ${expected.extracted_purpose}`);
    }
  }
  if (expected.extracted_location !== undefined) {
    const loc = result.extracted.location;
    if (loc !== expected.extracted_location) {
      pass = false;
      details.push(`extracted_location: got ${loc}, expected ${expected.extracted_location}`);
    }
  }
  if (expected.extracted_phone !== undefined) {
    const phone = result.extracted.phone;
    if (phone !== expected.extracted_phone) {
      pass = false;
      details.push(`extracted_phone: got ${phone}, expected ${expected.extracted_phone}`);
    }
  }
  if (expected.extracted_email !== undefined) {
    const email = result.extracted.email;
    if (email !== expected.extracted_email) {
      pass = false;
      details.push(`extracted_email: got ${email}, expected ${expected.extracted_email}`);
    }
  }
  if (expected.skipped !== undefined) {
    const budgetSkipped = result.extracted.budget?.skipped === true;
    const emailSkipped = result.extracted.email === null && result.state.step === "summary";
    const actuallySkipped = budgetSkipped || emailSkipped;
    if (actuallySkipped !== expected.skipped) {
      pass = false;
      details.push(`skipped: got ${actuallySkipped}, expected ${expected.skipped}`);
    }
  }
  if (expected.email_null !== undefined) {
    const emailNull = result.extracted.email === null;
    if (emailNull !== expected.email_null) {
      pass = false;
      details.push(`email_null: got ${emailNull}, expected ${expected.email_null}`);
    }
  }
  if (expected.advances_to_summary !== undefined) {
    const advances = result.state.step === "summary";
    if (advances !== expected.advances_to_summary) {
      pass = false;
      details.push(`advances_to_summary: got ${advances}, expected ${expected.advances_to_summary}`);
    }
  }
  if (expected.advances_to_next !== undefined) {
    const advances = result.state.step !== (case_.state?.step || case_.step);
    if (advances !== expected.advances_to_next) {
      pass = false;
      details.push(`advances_to_next: got ${advances}, expected ${expected.advances_to_next}`);
    }
  }
  if (expected.rejected !== undefined) {
    const rejected = result.state.step === (case_.state?.step || case_.step) && (result.state.retryCount || 0) > (case_.state?.retryCount || 0);
    if (rejected !== expected.rejected) {
      pass = false;
      details.push(`rejected: got ${rejected}, expected ${expected.rejected}`);
    }
  }
  if (expected.reasks_with_skip !== undefined) {
    const reasks = result.state.step === (case_.state?.step || case_.step);
    const hasSkip = Array.isArray(result.quickReplies) && result.quickReplies.includes("تخطى");
    if ((reasks && hasSkip) !== expected.reasks_with_skip) {
      pass = false;
      details.push(`reasks_with_skip: got ${reasks && hasSkip}, expected ${expected.reasks_with_skip}`);
    }
  }
  if (expected.retry_count !== undefined) {
    const retryCount = result.state.retryCount || 0;
    if (retryCount !== expected.retry_count) {
      pass = false;
      details.push(`retry_count: got ${retryCount}, expected ${expected.retry_count}`);
    }
  }
  if (expected.same_question_with_quick_replies !== undefined) {
    const sameQuestion = result.state.step === (case_.state?.step || case_.step);
    const hasQuickReplies = Array.isArray(result.quickReplies) && result.quickReplies.length > 0;
    if ((sameQuestion && hasQuickReplies) !== expected.same_question_with_quick_replies) {
      pass = false;
      details.push(`same_question_with_quick_replies: got ${sameQuestion && hasQuickReplies}, expected ${expected.same_question_with_quick_replies}`);
    }
  }
  if (expected.paraphrase_with_skip !== undefined) {
    const paraphrase = result.state.step === (case_.state?.step || case_.step);
    const hasSkip = Array.isArray(result.quickReplies) && result.quickReplies.includes("تخطى");
    if ((paraphrase && hasSkip) !== expected.paraphrase_with_skip) {
      pass = false;
      details.push(`paraphrase_with_skip: got ${paraphrase && hasSkip}, expected ${expected.paraphrase_with_skip}`);
    }
  }
  if (expected.handoff_offered !== undefined) {
    const handoffOffered = /تحويل|مسؤول|سيلز|بشري|إنسان/i.test(result.reply);
    if (handoffOffered !== expected.handoff_offered) {
      pass = false;
      details.push(`handoff_offered: got ${handoffOffered}, expected ${expected.handoff_offered}`);
    }
  }
  if (expected.no_skip_for_phone !== undefined) {
    const hasSkip = Array.isArray(result.quickReplies) && result.quickReplies.includes("تخطى");
    if (hasSkip !== !expected.no_skip_for_phone) {
      pass = false;
      details.push(`no_skip_for_phone: got ${!hasSkip}, expected ${expected.no_skip_for_phone}`);
    }
  }
  if (expected.paraphrase_without_skip !== undefined) {
    const paraphrase = result.state.step === (case_.state?.step || case_.step);
    const hasSkip = Array.isArray(result.quickReplies) && result.quickReplies.includes("تخطى");
    if ((paraphrase && !hasSkip) !== expected.paraphrase_without_skip) {
      pass = false;
      details.push(`paraphrase_without_skip: got ${paraphrase && !hasSkip}, expected ${expected.paraphrase_without_skip}`);
    }
  }
  if (expected.grounded_knowledge_answer !== undefined) {
    // In pure engine, grounded answers don't advance state
    const grounded = result.state.step === (case_.state?.step || case_.step);
    if (grounded !== expected.grounded_knowledge_answer) {
      pass = false;
      details.push(`grounded_knowledge_answer: got ${grounded}, expected ${expected.grounded_knowledge_answer}`);
    }
  }
  if (expected.advances_to_name !== undefined) {
    const advances = result.state.step === "name";
    if (advances !== expected.advances_to_name) {
      pass = false;
      details.push(`advances_to_name: got ${advances}, expected ${expected.advances_to_name}`);
    }
  }

  return { pass, details };
}

function main() {
  const cases = loadCases();
  console.log(`\n📊 Eval Harness — ${cases.length} cases\n`);

  const categories = {};
  let totalPass = 0;
  let totalFail = 0;
  const failures = [];

  for (const case_ of cases) {
    const cat = case_.category;
    if (!categories[cat]) {
      categories[cat] = { pass: 0, fail: 0, cases: [] };
    }

    const { result, expected } = runCase(case_);
    let evaluation;

    if (cat === "budget") {
      evaluation = evaluateBudget(case_, result);
    } else {
      evaluation = evaluateIntent(case_, result);
    }

    if (evaluation.pass) {
      categories[cat].pass++;
      totalPass++;
    } else {
      categories[cat].fail++;
      totalFail++;
      failures.push({ id: case_.id, category: cat, input: case_.input, expected, details: evaluation.details });
    }
    categories[cat].cases.push({ id: case_.id, pass: evaluation.pass });
  }

  // Print score table
  console.log("┌────────────────────────────┬──────┬──────┬────────┐");
  console.log("│ Category                   │ Pass │ Fail │ Rate   │");
  console.log("├────────────────────────────┼──────┼──────┼────────┤");

  for (const [cat, stats] of Object.entries(categories)) {
    const total = stats.pass + stats.fail;
    const rate = total > 0 ? ((stats.pass / total) * 100).toFixed(1) : "N/A";
    const catPadded = cat.padEnd(26);
    console.log(`│ ${catPadded} │ ${String(stats.pass).padStart(4)} │ ${String(stats.fail).padStart(4)} │ ${rate.padStart(5)}% │`);
  }

  console.log("├────────────────────────────┼──────┼──────┼────────┤");
  const totalRate = ((totalPass / (totalPass + totalFail)) * 100).toFixed(1);
  console.log(`│ ${"TOTAL".padEnd(26)} │ ${String(totalPass).padStart(4)} │ ${String(totalFail).padStart(4)} │ ${totalRate.padStart(5)}% │`);
  console.log("└────────────────────────────┴──────┴──────┴────────┘\n");

  // Print metrics
  console.log("📈 Metrics:");
  console.log(`  Slot Accuracy:     ${totalRate}%`);
  console.log(`  Fallback Rate:     ${((totalFail / (totalPass + totalFail)) * 100).toFixed(1)}%`);
  console.log(`  Grounding Violations: ${failures.filter(f => f.category === "knowledge_hijack" && f.case?.expected?.no_knowledge_answer === false).length}`);
  console.log(`  Off-Topic Rejection: ${categories.off_topic?.pass || 0}/${(categories.off_topic?.pass || 0) + (categories.off_topic?.fail || 0)}`);
  console.log(`  Repeat Handling:   ${categories.repeat_handling?.pass || 0}/${(categories.repeat_handling?.pass || 0) + (categories.repeat_handling?.fail || 0)}`);
  console.log("");

  if (failures.length > 0) {
    console.log("⚠️  Gaps detected (concerns — not weakening cases):");
    for (const f of failures) {
      console.log(`  [${f.category}] ${f.id}: "${f.input}"`);
      for (const d of f.details) {
        console.log(`    - ${d}`);
      }
    }
    console.log("");
    console.log("ℹ️  Eval completed with known gaps. Exit 0 (measurement mode).");
    process.exit(0);
  } else {
    console.log("✅ All cases passed!");
    process.exit(0);
  }
}

main();