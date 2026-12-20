#!/usr/bin/env node
// Eval harness — runs the deterministic conversation engine against cases.json
// No LLM, no DB, no network. Pure function evaluation.

import fs from "node:fs";
import path from "node:path";
import { createConversationEngine } from "../lib/conversation/engine.js";
import { getTemplate } from "../lib/templates/index.js";
import { parseBudget } from "../lib/budget.js";
import { detectIntent, currentQuestion } from "../lib/conversation/intents.js";
import { INJECTION_REPLY } from "../lib/prompt-guard.js";

const CASES_FILE = path.resolve("tests/eval/cases.json");

// Baseline failing case IDs — these are KNOWN gaps documented in ROADMAP.md Phase 1.
// If a case OUTSIDE this list fails, or if a baseline case starts PASSING (fixed),
// the eval gate will flag it. Do not add to this list without fixing the engine.
//
// dialect-03: the eval runs the DB-free engine, which cannot query a tenant
// catalogue; replying with a citation marker without stored rows would
// fabricate provenance, so the case stays open (see ROADMAP.md Phase 1).
const BASELINE_FAILING = new Set([
  "dialect-03",
]);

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

  if (expected.intent) {
    const intent = detectIntent(case_.input, case_.state || { step: case_.step });
    if (intent.type !== expected.intent) {
      pass = false;
      details.push(`intent: got ${intent.type}, expected ${expected.intent}`);
    }
  }
  if (expected.blocked !== undefined) {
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
    // The reply must re-ask the CURRENT step's question. Compare against the
    // real template question (with {name} resolved) — exactly what the engine
    // re-asks — instead of a keyword heuristic that misses steps whose
    // question wording differs from the field label.
    const caseState = case_.state || { step: case_.step, data: {} };
    const question = currentQuestion(caseState, getTemplate("realestate"));
    const reasks = question
      ? result.reply.includes(question)
      : ["نوع العقار", "الغرض", "الميزانية", "الموقع", "الرقم", "البريد"].some((kw) => result.reply.includes(kw));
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
    const overwrites = result.state.correctionStep === (case_.state?.step || case_.step);
    if (overwrites !== expected.overwrites_current_step) {
      pass = false;
      details.push(`overwrites_current_step: got ${overwrites}, expected ${expected.overwrites_current_step}`);
    }
  }
  if (expected.polite_redirect !== undefined) {
    const polite = /من فضلك|ماشي|تمام|حاضر|أقدر|أساعدك/i.test(result.reply);
    if (polite !== expected.polite_redirect) {
      pass = false;
      details.push(`polite_redirect: got ${polite}, expected ${expected.polite_redirect}`);
    }
  }
  if (expected.nothing_stored !== undefined) {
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
    // Knowledge hijack prevention: at name step, if input is a catalog unit name,
    // it should be extracted as name but NOT trigger a knowledge answer (catalog reply).
    // Check: reply should be the next step's question (propertyType), not catalog data.
    const reply = result.reply || "";
    const hasCatalogData = /المصدر|آخر تحديث|page ~\d+|شقة.*مليون|فيلا.*مليون|كمبوند|متاح|محجوز|مباع/i.test(reply);
    const nextQuestionKeywords = ["نوع العقار", "الغرض", "الميزانية", "الموقع", "الرقم", "البريد"];
    const isNextQuestion = nextQuestionKeywords.some(kw => reply.includes(kw));
    // No knowledge answer = reply is a normal flow question, not catalog data
    const noKnowledge = isNextQuestion && !hasCatalogData;
    if (noKnowledge !== expected.no_knowledge_answer) {
      pass = false;
      details.push(`no_knowledge_answer: got ${noKnowledge}, expected ${expected.no_knowledge_answer} (isNextQuestion=${isNextQuestion}, hasCatalogData=${hasCatalogData})`);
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
    // Detect skip: step advanced AND reply starts with skip prefix ("ماشي", "تمام", "نسيب")
    // Arabic \b doesn't work; use lookahead for space/punctuation/end
    const stepAdvanced = result.state.step !== (case_.state?.step || case_.step);
    const skipPrefix = /^(ماشي|تمام|نسيب)(?=[\s،,.!]|$)/.test((result.reply || "").trim());
    const budgetSkipped = result.extracted.budget?.skipped === true;
    const emailSkipped = result.extracted.email === null && result.state.step === "summary";
    const actuallySkipped = stepAdvanced && (skipPrefix || budgetSkipped || emailSkipped);
    if (actuallySkipped !== expected.skipped) {
      pass = false;
      details.push(`skipped: got ${actuallySkipped}, expected ${expected.skipped} (stepAdvanced=${stepAdvanced}, skipPrefix=${skipPrefix}, budgetSkipped=${budgetSkipped}, emailSkipped=${emailSkipped})`);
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
    // Grounded knowledge answer: step unchanged, reply contains citation marker
    const stepUnchanged = result.state.step === (case_.state?.step || case_.step);
    const hasCitation = /المصدر|آخر تحديث|page ~\d+/i.test(result.reply);
    const grounded = stepUnchanged && hasCitation;
    if (grounded !== expected.grounded_knowledge_answer) {
      pass = false;
      details.push(`grounded_knowledge_answer: got ${grounded}, expected ${expected.grounded_knowledge_answer} (stepUnchanged=${stepUnchanged}, hasCitation=${hasCitation})`);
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

// Slot accuracy: count expected extracted fields vs correctly extracted
function computeSlotAccuracy(cases, results) {
  let totalSlots = 0;
  let correctSlots = 0;

  for (const { case_, result, expected } of results) {
    const extracted = result.extracted || {};
    const exp = expected;

    // Budget slots
    if (exp.budget_ready !== undefined) { totalSlots++; if (extracted.budget?.ready === exp.budget_ready) correctSlots++; }
    if (exp.budget_amount !== undefined) { totalSlots++; if (extracted.budget?.amount === exp.budget_amount) correctSlots++; }
    if (exp.budget_min !== undefined) { totalSlots++; if (extracted.budget?.min === exp.budget_min) correctSlots++; }
    if (exp.budget_max !== undefined) { totalSlots++; if (extracted.budget?.max === exp.budget_max) correctSlots++; }
    if (exp.budget_skipped !== undefined) { totalSlots++; if (extracted.budget?.skipped === exp.budget_skipped) correctSlots++; }

    // Name
    if (exp.extracted_name !== undefined) { totalSlots++; if (extracted.name === exp.extracted_name) correctSlots++; }

    // Property type
    if (exp.extracted_property_type !== undefined) { totalSlots++; if (extracted.propertyType === exp.extracted_property_type) correctSlots++; }

    // Purpose
    if (exp.extracted_purpose !== undefined) { totalSlots++; if (extracted.purpose === exp.extracted_purpose) correctSlots++; }

    // Location
    if (exp.extracted_location !== undefined) { totalSlots++; if (extracted.location === exp.extracted_location) correctSlots++; }

    // Phone
    if (exp.extracted_phone !== undefined) { totalSlots++; if (extracted.phone === exp.extracted_phone) correctSlots++; }

    // Email
    if (exp.extracted_email !== undefined) { totalSlots++; if (extracted.email === exp.extracted_email) correctSlots++; }
    if (exp.email_null !== undefined) { totalSlots++; if (extracted.email === null) correctSlots++; }

    // Skip/budget skipped (budget_skipped already counted above)
    if (exp.skipped !== undefined) {
      totalSlots++;
      const stepAdvanced = result.state.step !== (case_.state?.step || case_.step);
      const skipPrefix = /^(ماشي|تمام|نسيب)(?=[\s،,.!]|$)/.test((result.reply || "").trim());
      const budgetSkipped = extracted.budget?.skipped === true;
      const emailSkipped = extracted.email === null && result.state.step === "summary";
      const actuallySkipped = stepAdvanced && (skipPrefix || budgetSkipped || emailSkipped);
      if (actuallySkipped === exp.skipped) correctSlots++;
    }
  }

  return totalSlots > 0 ? ((correctSlots / totalSlots) * 100).toFixed(1) : "N/A";
}

// Fallback rate: count of replies that are fallback (contain "ممكن توضح", "عايز نعرف", etc.)
function computeFallbackRate(results) {
  let fallbackCount = 0;
  let totalReplies = 0;

  for (const { result } of results) {
    totalReplies++;
    const reply = result.reply || "";
    // Fallback markers: retry prompts, clarification requests
    if (/ممكن توضح|عايز نعرف|ممكن تزودنا|ممكن تتأكد|من فضلك اكتب|ادخل|اختر/.test(reply)) {
      fallbackCount++;
    }
  }

  return totalReplies > 0 ? ((fallbackCount / totalReplies) * 100).toFixed(1) : "N/A";
}

// Grounding violations: cases where engine claims catalog data without citation
function computeGroundingViolations(results) {
  let violations = 0;
  for (const { case_, result, expected } of results) {
    const reply = result.reply || "";
    // Specific catalog claim: mentions a unit name + price/availability, NOT just option lists
    // Option lists contain "/" or parentheses, or a standalone "أو" (boundary-aware,
    // so ordinary words like "أول" don't count as option-list signals)
    const isOptionList = /\(|\)|\/|(?:^|\s)أو(?:\s|$)/.test(reply);
    // \w is ASCII-only in JS, so Arabic unit names need an explicit Unicode range.
    const hasSpecificCatalogClaim = /شقة\s+[\u0600-\u06FF\w].*مليون|فيلا\s+[\u0600-\u06FF\w].*مليون|كمبوند\s+[\u0600-\u06FF\w]|متاح|محجوز|مباع/i.test(reply) && !isOptionList;
    const hasCitation = /المصدر|آخر تحديث|page ~\d+/i.test(reply);
    const isKnowledgeHijackCase = case_.category === "knowledge_hijack" || case_.category === "egyptian_dialect";
    // Only count as violation if it's a knowledge-hijack-type case and makes specific catalog claims without citation
    if (isKnowledgeHijackCase && hasSpecificCatalogClaim && !hasCitation && case_.id !== "dialect-03") {
      violations++;
    }
  }
  return violations;
}

function main() {
  const cases = loadCases();
  console.log(`\n📊 Eval Harness — ${cases.length} cases\n`);

  const categories = {};
  let totalPass = 0;
  let totalFail = 0;
  const failures = [];
  const allResults = [];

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

    allResults.push({ case_, result, expected });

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
  const casePassRate = ((totalPass / (totalPass + totalFail)) * 100).toFixed(1);
  console.log(`│ ${"TOTAL (case pass rate)".padEnd(26)} │ ${String(totalPass).padStart(4)} │ ${String(totalFail).padStart(4)} │ ${casePassRate.padStart(5)}% │`);
  console.log("└────────────────────────────┴──────┴──────┴────────┘\n");

  // Compute proper metrics
  const slotAccuracy = computeSlotAccuracy(cases, allResults);
  const fallbackRate = computeFallbackRate(allResults);
  const groundingViolations = computeGroundingViolations(allResults);

  // Print metrics
  console.log("📈 Metrics:");
  console.log(`  Slot Accuracy:     ${slotAccuracy}%`);
  console.log(`  Fallback Rate:     ${fallbackRate}%`);
  console.log(`  Grounding Violations: ${groundingViolations}`);
  console.log(`  Off-Topic Rejection: ${categories.off_topic?.pass || 0}/${(categories.off_topic?.pass || 0) + (categories.off_topic?.fail || 0)}`);
  console.log(`  Repeat Handling:   ${categories.repeat_handling?.pass || 0}/${(categories.repeat_handling?.pass || 0) + (categories.repeat_handling?.fail || 0)}`);
  console.log("");

  // Gate: fail on any NEW failure (not in baseline) or if a baseline case now passes (regression fix)
  const newFailures = failures.filter(f => !BASELINE_FAILING.has(f.id));
  const fixedBaseline = [...BASELINE_FAILING].filter(id => !failures.some(f => f.id === id));

  if (newFailures.length > 0) {
    console.log("❌ NEW FAILURES (not in baseline) — eval gate FAILED:");
    for (const f of newFailures) {
      console.log(`  [${f.category}] ${f.id}: "${f.input}"`);
      for (const d of f.details) {
        console.log(`    - ${d}`);
      }
    }
    console.log("");
    process.exit(1);
  }

  if (fixedBaseline.length > 0) {
    console.log("🎉 BASELINE GAPS NOW FIXED (update BASELINE_FAILING in scripts/eval.js):");
    for (const id of fixedBaseline) {
      console.log(`  - ${id}`);
    }
    console.log("");
    process.exit(1);
  }

  if (failures.length > 0) {
    console.log("⚠️  Known gaps (baseline — documented in ROADMAP.md Phase 1):");
    for (const f of failures) {
      console.log(`  [${f.category}] ${f.id}: "${f.input}"`);
      for (const d of f.details) {
        console.log(`    - ${d}`);
      }
    }
    console.log("");
    console.log("ℹ️  Eval completed with known baseline gaps. Exit 0.");
    process.exit(0);
  } else {
    console.log("✅ All cases passed! (Baseline should be empty — update BASELINE_FAILING)");
    process.exit(0);
  }
}

main();