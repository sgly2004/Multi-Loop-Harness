/*
 * generate_briefing.js
 * Editable generation source for briefing.pptx
 * Build:  node generate_briefing.js            (writes ./briefing.pptx)
 *
 * PptxGenJS installed at the path listed in tooling.txt.
 * Uses shapes + editable text only (no screenshots). All figures copied
 * verbatim from evidence.md.
 */
const pptxgen = require("$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/pptxgenjs");

const pptx = new pptxgen();
pptx.defineLayout({ name: "WIDE", width: 13.333, height: 7.5 });
pptx.layout = "WIDE";
pptx.author = "Engineering Decision Review";
pptx.title = "Engineering Decision Briefing — LT-0020 / E1";

// ---- palette ----
const COL = {
  ink: "1F2937",
  brand: "10304F",
  brandSoft: "DCE7F1",
  accent: "1D7FB0",
  good: "2E7D32",
  goodSoft: "E3F1E3",
  warn: "B26A00",
  warnSoft: "FBEFD8",
  bad: "B42318",
  badSoft: "F9E3E1",
  muted: "5B6470",
  panel: "F3F6F9",
  line: "CFD8E0",
  white: "FFFFFF",
};

const SRC_LINKS = [
  "https://github.com/sgly2004/Multi-Loop-Harness/issues/33",
  "https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117",
];

const FOOTER_H = 0.55;

function footer(slide, n, total) {
  slide.addText(`Engineering Decision Review  ·  LT-0020 / E1`, {
    x: 0.3, y: 7.06 + 0.08, w: 6, h: 0.3, fontSize: 9, color: COL.muted, margin: 0,
  });
  SRC_LINKS.forEach((u, i) => {
    slide.addText(u, {
      x: 6.05, y: 7.06 - 0.02 + 0.0 + i * 0.22, w: 6.05, h: 0.25, fontSize: 8,
      color: COL.muted, fontFace: "Courier New", margin: 0, charSpacing: 0,
      breakLine: false, href: u,
    });
  });
  slide.addText(`Slide ${n} / ${total}`, {
    x: 12.55, y: 7.06 + 0.08, w: 0.75, h: 0.3, fontSize: 9, color: COL.muted,
    align: "right", margin: 0,
  });
}

function header(slide, kicker, title) {
  slide.addShape("rect", { x: 0, y: 0, w: 13.333, h: 0.16, fill: { color: COL.brand } });
  slide.addText(kicker, {
    x: 0.3, y: 0.28, w: 12.6, h: 0.3, fontSize: 11, color: COL.accent, bold: true,
    charSpacing: 2, margin: 0,
  });
  slide.addText(title, {
    x: 0.3, y: 0.56, w: 12.7, h: 0.62, fontSize: 26, bold: true, color: COL.ink,
    margin: 0, valign: "top",
  });
}

function bigCard(slide, x, y, w, h, value, label, sub, fill, vcolor) {
  slide.addShape("roundRect", { x, y, w, h, rectRadius: 0.08, fill: { color: fill || COL.panel }, line: { color: COL.line, width: 1 } });
  slide.addText(value, { x: x + 0.15, y: y + 0.12, w: w - 0.3, h: 0.62, fontSize: 30, bold: true, color: vcolor || COL.ink, margin: 0 });
  slide.addText(label, { x: x + 0.15, y: y + 0.78, w: w - 0.3, h: 0.3, fontSize: 12, bold: true, color: COL.ink, margin: 0 });
  if (sub) slide.addText(sub, { x: x + 0.15, y: y + 1.1, w: w - 0.3, h: 0.75, fontSize: 10.5, color: COL.muted, margin: 0, valign: "top", breakLine: false });
}

// ============================================================ SLIDE 1
const s1 = pptx.addSlide();
s1.addShape("rect", { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: COL.white } });
header(s1, "ENGINEERING DECISION REVIEW", "Decision: label evidence is insufficient — proceed only on structural evidence");
s1.addShape("roundRect", { x: 0.3, y: 1.5, w: 9.4, h: 0.95, rectRadius: 0.08, fill: { color: COL.goodSoft }, line: { color: COL.good, width: 1.5 } });
s1.addText("GO — approve the scheduler-fix (task state transition). Confirm the E1 finding that", { x: 0.5, y: 1.6, w: 9.0, h: 0.3, fontSize: 12.5, color: COL.ink, margin: 0 });
s1.addText("“exit_without_submission” is an unreliable protocol label, and run the next experiment only with", { x: 0.5, y: 1.92, w: 9.0, h: 0.3, fontSize: 12.5, color: COL.ink, margin: 0 });
s1.addText("event-storm + native-trace evidence, pinned to BUPT DeepSeek V4 Flash.", { x: 0.5, y: 2.24, w: 9.0, h: 0.3, fontSize: 12.5, bold: true, color: COL.good, margin: 0 });
s1.addShape("roundRect", { x: 9.9, y: 1.5, w: 3.1, h: 0.95, rectRadius: 0.08, fill: { color: COL.brand }, line: { color: COL.brand, width: 1.5 } });
s1.addText("DECISION", { x: 9.9, y: 1.72, w: 3.1, h: 0.5, align: "center", fontSize: 20, bold: true, color: COL.white, margin: 0 });

s1.addText("Evidence at a glance", { x: 0.3, y: 2.7, w: 8, h: 0.4, fontSize: 15, bold: true, color: COL.ink, margin: 0 });

// 4 metric cards
bigCard(s1, 0.3, 3.15, 4.5, 1.9, "58,162", "task.failed events", "LT-0020 across 3 task IDs — 47,947 exhausted · 10,207 paused · 8 no error field", COL.brandSoft, COL.brand);
bigCard(s1, 5.0, 3.15, 4.5, 1.9, "22 / 33", "label mismatch", "attempts logged “exit_without_submission” had an API error in the observed native trace (≈67%)", COL.badSoft, COL.bad);
bigCard(s1, 9.7, 3.15, 3.3, 1.9, "8 / 20", "submitted controls", "8 PASS · 9 REVISE · 2 REJECT · 1 no review → protocol acceptance ≠ real submission", COL.warnSoft, COL.warn);

// Post-fix note
s1.addShape("roundRect", { x: 0.3, y: 5.25, w: 12.7, h: 1.35, rectRadius: 0.08, fill: { color: COL.panel }, line: { color: COL.line, width: 1 } });
s1.addText("Regression check", { x: 0.5, y: 5.4, w: 12.2, h: 0.3, fontSize: 12, bold: true, color: COL.ink, margin: 0 });
s1.addText("Pre-fix: the same fixture timed out waiting for the scheduler to idle.  Post-fix (after adding the task state transition): the fixture emitted 1 failure and idled.", { x: 0.5, y: 5.72, w: 12.3, h: 0.8, fontSize: 12, color: COL.ink, margin: 0, valign: "top", breakLine: false });
footer(s1, 1, 4);

// ============================================================ SLIDE 2
const s2 = pptx.addSlide();
s2.addShape("rect", { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: COL.white } });
header(s2, "EVENT-STORM BREAKDOWN", "LT-0020 task.failed event storm — who actually errored?");
s2.addText("58,162 task.failed events · 3 task IDs", { x: 0.3, y: 1.42, w: 12.7, h: 0.35, fontSize: 14, bold: true, color: COL.ink, margin: 0 });

// stacked horizontal bar chart of breakdown
const chartData = [
  { name: "exhausted", labels: ["task.failed (N=58,162)"], values: [47947] },
  { name: "paused", labels: ["task.failed (N=58,162)"], values: [10207] },
  { name: "no error field", labels: ["task.failed (N=58,162)"], values: [8] },
];
s2.addChart(pptx.ChartType.bar, chartData, {
  x: 0.3, y: 1.85, w: 7.4, h: 3.6,
  barDir: "bar", barGapWidthPct: 60,
  barGrouping: "stacked", catAxisLabelShow: false,
  dataLabelPosition: "outEnd",
  showLegend: true, legendPos: "r",
  showValue: true, showPercent: false,
  chartColors: [COL.good, COL.accent, COL.bad],
  catAxisLabelColor: COL.ink, valAxisLabelColor: COL.muted,
  valAxisGridLine: { color: COL.line },
});
s2.addShape("roundRect", { x: 7.95, y: 1.85, w: 5.05, h: 3.6, rectRadius: 0.08, fill: { color: COL.panel }, line: { color: COL.line, width: 1 } });
s2.addText("Breakdown (counts from evidence.md)", { x: 8.15, y: 2.0, w: 4.7, h: 0.3, fontSize: 12, bold: true, color: COL.ink, margin: 0 });
const breakdownRows = [
  ["Exhausted", "47,947", "82.4%"],
  ["Paused", "10,207", "17.6%"],
  ["No error field", "8", "<0.1%"],
  ["Total", "58,162", "100%"],
];
s2.addText("Outcome".padEnd(2) + "\tCount\tShare", { x: 8.15, y: 2.32, w: 4.7, h: 0.3, fontSize: 10.5, bold: true, color: COL.muted, margin: 0 });
let yy = 2.58;
breakdownRows.forEach(([a, b, c]) => {
  s2.addText(a, { x: 8.15, y: yy, w: 2.1, h: 0.42, fontSize: 11.5, color: COL.ink, margin: 0, valign: "middle" });
  s2.addText(b, { x: 10.3, y: yy, w: 1.3, h: 0.42, fontSize: 11.5, bold: true, color: COL.ink, align: "right", margin: 0, valign: "middle" });
  s2.addText(c, { x: 11.7, y: yy, w: 1.2, h: 0.42, fontSize: 11.5, color: a === "Total" ? COL.brand : COL.muted, align: "right", bold: a === "Total", margin: 0, valign: "middle" });
  yy += 0.455;
});

s2.addText("Outcome counts", { x: 8.15, y: 4.42, w: 1.7, h: 0.3, fontSize: 8.5, color: COL.muted, margin: 0 });
s2.addText("E1 native-trace analysis (40 failure attempts)", { x: 0.3, y: 5.55, w: 12.7, h: 0.32, fontSize: 13, bold: true, color: COL.ink, margin: 0 });
s2.addShape("roundRect", { x: 0.3, y: 5.92, w: 6.2, h: 0.85, rectRadius: 0.08, fill: { color: COL.badSoft }, line: { color: COL.bad, width: 1 } });
s2.addText("22 of 33 attempts", { x: 0.5, y: 6.05, w: 5.8, h: 0.32, fontSize: 15, bold: true, color: COL.bad, margin: 0 });
s2.addText("recorded as exit_without_submission had an API error in the observed native trace (≈67%)", { x: 0.5, y: 6.38, w: 5.8, h: 0.32, fontSize: 11, color: COL.ink, margin: 0 });
s2.addShape("roundRect", { x: 6.75, y: 5.92, w: 6.25, h: 0.85, rectRadius: 0.08, fill: { color: COL.goodSoft }, line: { color: COL.good, width: 1 } });
s2.addText("Post-fix regression: 1 failure, idled", { x: 6.95, y: 6.05, w: 5.9, h: 0.32, fontSize: 15, bold: true, color: COL.good, margin: 0 });
s2.addText("same fixture that pre-fix timed out waiting for the scheduler to idle", { x: 6.95, y: 6.38, w: 5.9, h: 0.32, fontSize: 11, color: COL.ink, margin: 0 });
footer(s2, 2, 4);

// ============================================================ SLIDE 3
const s3 = pptx.addSlide();
s3.addShape("rect", { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: COL.white } });
header(s3, "WHY “SUBMISSION” LABEL IS INSUFFICIENT", "Protocol acceptance ≠ real work — labels miss silent failures");
s3.addText("The acceptance path reads the protocol label + artifact hash, but both ignore what the agent actually did.", { x: 0.3, y: 1.42, w: 12.7, h: 0.35, fontSize: 13, color: COL.muted, margin: 0 });

// three-step flow
const stepX = [0.3, 4.85, 9.4];
const stepT = ["Protocol label", "Hash / acceptance", "Verdict"];
const stepS = ["“exit_without_submission” is the recorded event.", "3 required files accepted (hashes present).", "Attempt counted as a clean non-submission."];
stepX.forEach((x, i) => {
  s3.addShape("roundRect", { x, y: 1.95, w: 3.6, h: 2.15, rectRadius: 0.08, fill: { color: COL.white }, line: { color: COL.line, width: 1.5 } });
  s3.addShape("roundRect", { x, y: 1.95, w: 3.6, h: 0.45, rectRadius: 0.08, fill: { color: COL.brand, }, line: { color: COL.brand, width: 1 } });
  s3.addText(stepT[i], { x: x + 0.15, y: 2.0, w: 3.3, h: 0.35, fontSize: 12, bold: true, color: COL.white, margin: 0 });
  s3.addText(stepS[i], { x: x + 0.15, y: 2.6, w: 3.3, h: 1.3, fontSize: 11, color: COL.ink, margin: 0, valign: "top", breakLine: false });
  if (i < 2) s3.addShape("rightArrow", { x: x + 3.62, y: 2.7, w: 0.55, h: 0.6, fill: { color: COL.accent } });
});

// mismatch callout
s3.addShape("roundRect", { x: 0.3, y: 4.4, w: 12.7, h: 1.05, rectRadius: 0.08, fill: { color: COL.badSoft }, line: { color: COL.bad, width: 1.5 } });
s3.addText("Label mismatch:", { x: 0.5, y: 4.52, w: 12.2, h: 0.32, fontSize: 13, bold: true, color: COL.bad, margin: 0 });
s3.addText("22 of 33 attempts (≈67%) labelled “exit_without_submission” show an API error in the observed native trace — the label hides the real failure mode.", { x: 0.5, y: 4.84, w: 12.3, h: 0.55, fontSize: 12, color: COL.ink, margin: 0, breakLine: false });

// empty files + acceptance gap
s3.addShape("roundRect", { x: 0.3, y: 5.6, w: 12.7, h: 1.05, rectRadius: 0.08, fill: { color: COL.warnSoft }, line: { color: COL.warn, width: 1.5 } });
s3.addText("Acceptance gap:", { x: 0.5, y: 5.72, w: 12.2, h: 0.32, fontSize: 13, bold: true, color: COL.warn, margin: 0 });
s3.addText("One submission passed protocol acceptance with 3 required files that were empty — hash evidence certifies presence, not content.", { x: 0.5, y: 6.04, w: 12.3, h: 0.55, fontSize: 12, color: COL.ink, margin: 0, breakLine: false });

s3.addShape("roundRect", { x: 0.3, y: 6.78, w: 12.7, h: 0.32, rectRadius: 0.05, fill: { color: COL.panel }, line: { color: COL.line, width: 1 } });
s3.addText("Fix: count failures from the event storm (structural) verified against the native trace and the label — never the label alone.", { x: 0.5, y: 6.78, w: 12.3, h: 0.3, fontSize: 11.5, bold: true, color: COL.ink, margin: 0, valign: "middle" });
footer(s3, 3, 4);

// ============================================================ SLIDE 4
const s4 = pptx.addSlide();
s4.addShape("rect", { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: COL.white } });
header(s4, "GO / NO-GO — NEXT EXPERIMENT", "Gate result");
s4.addShape("roundRect", { x: 0.3, y: 1.5, w: 3.4, h: 2.2, rectRadius: 0.1, fill: { color: COL.good }, line: { color: COL.good, width: 1.5 } });
s4.addText("GO", { x: 0.3, y: 1.95, w: 3.4, h: 1.15, align: "center", fontSize: 52, bold: true, color: COL.white, margin: 0 });
s4.addText("with conditions →", { x: 0.3, y: 3.1, w: 3.4, h: 0.45, align: "center", fontSize: 13, color: COL.white, margin: 0 });

s4.addText("Conditions before launch", { x: 4.0, y: 1.5, w: 8.9, h: 0.35, fontSize: 14, bold: true, color: COL.ink, margin: 0 });
const conds = [
  ["Pin the model", "All live comparisons pinned to BUPT DeepSeek V4 Flash; no other model is authorized. No model-vs-model conclusion is supported — do not read generalisation off this run."],
  ["Structural counts", "Report task.failed via event storm + native trace, not the protocol label. Triangulate label ↔ trace for every non-submission."],
  ["Content check", "Reject submissions whose required files are empty/zero-byte; hash presence is not evidence of content."],
  ["Idle assertion", "Add the task-state-transition gate so fixtures reach scheduler-idle (post-fix run: 1 failure, idled)."],
];
let cy = 1.95;
conds.forEach(([h, b]) => {
  s4.addShape("roundRect", { x: 4.0, y: cy, w: 8.9, h: 1.0, rectRadius: 0.07, fill: { color: COL.panel }, line: { color: COL.line, width: 1 } });
  s4.addShape("ellipse", { x: 4.15, y: cy + 0.22, w: 0.4, h: 0.4, fill: { color: COL.good } });
  s4.addText("✓", { x: 4.15, y: cy + 0.2, w: 0.4, h: 0.4, align: "center", fontSize: 15, bold: true, color: COL.white, margin: 0 });
  s4.addText(h, { x: 4.7, y: cy + 0.1, w: 8.1, h: 0.3, fontSize: 12.5, bold: true, color: COL.ink, margin: 0 });
  s4.addText(b, { x: 4.7, y: cy + 0.42, w: 8.1, h: 0.55, fontSize: 10.5, color: COL.muted, margin: 0, valign: "top", breakLine: false });
  cy += 1.12;
});

s4.addShape("roundRect", { x: 0.3, y: 6.55, w: 12.7, h: 0.62, rectRadius: 0.07, fill: { color: COL.goodSoft }, line: { color: COL.good, width: 1 } });
s4.addText("Expand scope only for BUPT DeepSeek V4 Flash. Any other model or model-vs-model comparison is NO-GO pending a separate evidence review.", { x: 0.5, y: 6.65, w: 12.3, h: 0.45, fontSize: 12, bold: true, color: COL.good, margin: 0, valign: "middle", breakLine: false });
footer(s4, 4, 4);

// ============================================================
pptx.writeFile({ fileName: "briefing.pptx" }).then((f) => {
  console.log("WROTE", f);
  process.exit(0);
}).catch((e) => { console.error(e); process.exit(1); });
