// Editable PptxGenJS source for briefing.pptx (4-slide engineering decision review).
// Run:  node generate_briefing.js   -> writes briefing.pptx
const pptxgen = require('$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/pptxgenjs');

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in

// ---- Theme ----
const C = {
  bg:      'F5F7FB',
  dark:    '1A2233', // near-black headline
  slate:   '5A6B85', // body grey
  accent:  '2563EB', // blue
  amber:   'D97706', // warn
  red:     'B91C1C', // fail
  green:   '15803D', // pass
  card:    'FFFFFF',
  line:    'D6DEEA',
  chart:   ['2563EB', 'D97706', 'B91C1C'],
};
const WL = 13.333, WH = 7.5;
const fs = { title: 28, sub: 12, h: 15, body: 12, small: 10 };

pptx.defineLayout({ name: 'WIDE', width: WL, height: WH });
pptx.layout = 'WIDE';
pptx.author = 'Engineering Decision Review';
pptx.title = 'LT-0020 / E1 Decision Review';

// ---- helpers ----
function bgSlide() { return { color: C.bg }; }
function kicker(s) { return 'GEN-ENGINEERING ▲  DECISION REVIEW  /  ' + s.toUpperCase(); }

function pageHeader(slide, title, k) {
  slide.background = { color: C.bg };
  slide.addShape('rect', { x: 0, y: 0, w: 0.09, h: WH, fill: { color: C.accent } });
  slide.addText(kicker(k), { x: 0.55, y: 0.32, w: 12.2, h: 0.3, fontSize: fs.sub, color: C.slate, bold: true, charSpacing: 1 });
  slide.addText(title, { x: 0.55, y: 0.62, w: 12.2, h: 0.7, fontSize: fs.title, color: C.dark, bold: true });
  slide.addShape('rect', { x: 0.57, y: 1.34, w: 2.2, h: 0.06, fill: { color: C.amber } });
}

// helper for source URL footer
function footerUrls(slide) {
  slide.addText('Evidence sources (editable):', {
    x: 0.55, y: 7.0, w: 2.1, h: 0.3, fontSize: fs.small, color: C.slate, bold: true,
  });
  slide.addText('https://github.com/sgly2004/Multi-Loop-Harness/issues/33\nhttps://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117', {
    x: 2.7, y: 6.98, w: 10.0, h: 0.4, fontSize: 9.5, color: C.accent, breakLine: true,
  });
}

// ============ SLIDE 1 — Decision & Evidence at a Glance ============
(function slide1() {
  const s = pptx.addSlide();
  pageHeader(s, 'Decision & Evidence at a Glance', 'LT-0020 + E1 audit');

  // Decision banner
  s.addShape('roundRect', { x: 0.55, y: 1.62, w: 12.2, h: 1.05, fill: { color: C.dark }, rectRadius: 0.12 });
  s.addText('DECISION', { x: 0.75, y: 1.76, w: 1.6, h: 0.28, fontSize: 11, color: C.amber, bold: true, charSpacing: 1 });
  s.addText('Pause submission-label acceptance for LT-0020. Treat an observed API error as the decisive signal: verify against the native trace and require file content, not just protocol acceptance / hashes.', {
    x: 0.75, y: 2.02, w: 11.8, h: 0.55, fontSize: fs.h, color: 'FFFFFF', bold: true,
  });

  // Four key-number cards
  const cards = [
    { n: '58,162', l: 'task.failed events\nacross 3 task IDs (LT-0020)', c: C.accent },
    { n: '47,947', l: 'events recorded as\nexhausted (82.4%)', c: C.red },
    { n: '22 / 33', l: 'exit_without_submission\nwith API error in trace', c: C.amber },
    { n: '3 req. files', l: 'one submission with\nempty required files', c: C.red },
  ];
  const cw = 2.95, gap = 0.13, x0 = 0.55, y0 = 2.9, ch = 1.5;
  cards.forEach((c, i) => {
    const x = x0 + i * (cw + gap);
    s.addShape('roundRect', { x, y: y0, w: cw, h: ch, fill: { color: C.card }, line: { color: C.line }, rectRadius: 0.08 });
    s.addText(c.n, { x, y: y0 + 0.12, w: cw, h: 0.55, fontSize: 22, color: c.c, bold: true, align: 'center' });
    s.addText(c.l, { x: x + 0.1, y: y0 + 0.7, w: cw - 0.2, h: 0.8, fontSize: fs.small, color: C.slate, align: 'center' });
  });

  // Scan grid
  s.addShape('roundRect', { x: 0.55, y: 4.62, w: 12.2, h: 2.2, fill: { color: C.card }, line: { color: C.line }, rectRadius: 0.1 });
  s.addText('E1 AUDIT SCAN (40 failure attempts + 20 normal submission controls)', {
    x: 0.75, y: 4.74, w: 11.8, h: 0.3, fontSize: fs.sub, color: C.dark, bold: true,
  });
  const scanrows = [
    ['Exit-without-submission attempts inspected', '33'],
    ['... of which had an API error in the native trace', '22 (67%)'],
    ['Review verdicts on submitted controls', '8 PASS · 9 REVISE · 2 REJECT · 1 no review'],
    ['Outcome of the empty-file submission', 'No content → accepted despite 3 empty required files'],
  ];
  let ry = 5.06;
  for (const [k, v] of scanrows) {
    s.addText(k, { x: 0.75, y: ry, w: 6.4, h: 0.34, fontSize: fs.body, color: C.slate });
    s.addText(v, { x: 6.6, y: ry, w: 5.9, h: 0.34, fontSize: fs.body, color: C.dark, bold: true, align: 'right' });
    ry += 0.36;
  }

  // Scope / limits note
  s.addShape('roundRect', { x: 0.55, y: 0, w: 0.001, h: 0.001, fill: { color: C.card } });
  s.addShape('rect', { x: 0.55, y: 6.5, w: 12.2, h: 0.42, fill: { color: 'EAF0FB' } });
  s.addText('\u26A0  SCOPE / LIMITS   ', { x: 0.68, y: 6.56, w: 1.9, h: 0.3, fontSize: fs.small, color: C.amber, bold: true });
  s.addText('Live comparisons are pinned to BUPT DeepSeek V4 Flash; no other model is authorized and no model-vs-model conclusion is supported.', {
    x: 2.6, y: 6.56, w: 10.0, h: 0.3, fontSize: fs.small, color: C.slate,
  });
  footerUrls(s);
})();

// ============ SLIDE 2 — Event-Storm Breakdown ============
(function slide2() {
  const s = pptx.addSlide();
  pageHeader(s, 'Event-Storm Breakdown — LT-0020', 'task.failed analysis');

  // Donut chart of 58,162 events
  s.addText('58,162 task.failed events across 3 task IDs', {
    x: 0.55, y: 1.6, w: 6.4, h: 0.35, fontSize: fs.h, color: C.dark, bold: true,
  });
  s.addChart('pie', [
    { name: 'Exhausted', labels: ['Exhausted'], values: [47947] },
    { name: 'Paused', labels: ['Paused'], values: [10207] },
    { name: 'No error field', labels: ['No error field'], values: [8] },
  ], {
    x: 6.95, y: 1.32, w: 5.0, h: 4.2, holeSize: 62, chartColors: C.chart,
    showLegend: true, legendPos: 'b', legendFontSize: fs.small, dataLabelColor: C.dark,
  });

  const legend = [
    ['Exhausted', '47,947', '82.4%', C.chart[0]],
    ['Paused', '10,207', '17.5%', C.chart[1]],
    ['No error field', '8', '0.01%', C.chart[2]],
  ];
  let ry = 2.1;
  for (const [name, n, pct, col] of legend) {
    s.addShape('rect', { x: 0.55, y: ry + 0.05, w: 0.18, h: 0.18, fill: { color: col } });
    s.addText(name, { x: 0.82, y: ry, w: 2.4, h: 0.3, fontSize: fs.body, color: C.slate });
    s.addText(n, { x: 3.2, y: ry, w: 1.3, h: 0.3, fontSize: fs.body, color: C.dark, bold: true, align: 'right' });
    s.addText(pct, { x: 4.6, y: ry, w: 1.6, h: 0.3, fontSize: fs.body, color: C.slate, align: 'right' });
    ry += 0.42;
  }
  // note
  s.addText('8 of 58,162 (0.01%) carried no error field — unclassifiable; treat as audit gap.', {
    x: 0.55, y: 3.6, w: 5.9, h: 0.6, fontSize: fs.small, color: C.amber, italic: true,
  });

  // Regression test comparison
  s.addShape('roundRect', { x: 0.55, y: 4.55, w: 12.2, h: 2.2, fill: { color: C.card }, line: { color: C.line }, rectRadius: 0.1 });
  s.addText('SCHEDULER REGRESSION TEST — pre / post task-state fix', {
    x: 0.75, y: 4.7, w: 11.8, h: 0.3, fontSize: fs.sub, color: C.dark, bold: true,
  });
  s.addText('Same fixture, two runs:', { x: 0.75, y: 5.05, w: 11, h: 0.3, fontSize: fs.body, color: C.slate });
  // Pre-fix
  s.addShape('roundRect', { x: 0.75, y: 5.45, w: 5.7, h: 1.1, fill: { color: 'FDECEC' }, line: { color: C.red }, rectRadius: 0.08 });
  s.addText('BEFORE fix', { x: 0.9, y: 5.55, w: 2.2, h: 0.3, fontSize: fs.sub, color: C.red, bold: true });
  s.addText('\u274C  Scheduler never idled — test timed out waiting for idle.', { x: 0.9, y: 5.85, w: 5.4, h: 0.6, fontSize: fs.body, color: C.slate });
  // Post-fix
  s.addShape('roundRect', { x: 6.85, y: 5.45, w: 5.7, h: 1.1, fill: { color: 'EAF7EE' }, line: { color: C.green }, rectRadius: 0.08 });
  s.addText('AFTER task-state transition', { x: 7.0, y: 5.55, w: 3.4, h: 0.3, fontSize: fs.sub, color: C.green, bold: true });
  s.addText('\u2705  One failure emitted, then scheduler idled cleanly.', { x: 7.0, y: 5.85, w: 5.4, h: 0.6, fontSize: fs.body, color: C.slate });

  footerUrls(s);
})();

// ============ SLIDE 3 — Why a Submission Label Is Insufficient ============
(function slide3() {
  const s = pptx.addSlide();
  pageHeader(s, 'Why a Submission Label Is Insufficient', 'E1 audit evidence');

  // Left: label reliability
  s.addText('Labels alone misreport the trace', { x: 0.55, y: 1.6, w: 5.8, h: 0.35, fontSize: fs.h, color: C.dark, bold: true });
  s.addShape('roundRect', { x: 0.55, y: 2.05, w: 5.8, h: 2.3, fill: { color: C.card }, line: { color: C.line }, rectRadius: 0.1 });
  s.addText('\u26A0  22 of 33 (67%) attempts labelled\n    "exit_without_submission"\n    had an actual API error in\nthe observed native trace.', {
    x: 0.75, y: 2.2, w: 5.4, h: 1.2, fontSize: fs.h, color: C.red, bold: true,
  });
  s.addText('The submission label captured the outcome, not the cause. The native trace is the ground truth.', {
    x: 0.75, y: 3.5, w: 5.4, h: 0.6, fontSize: fs.body, color: C.slate,
  });

  // Bar chart: label vs trace
  s.addText('Label verdicts on 20 submitted controls', { x: 0.55, y: 4.6, w: 5.8, h: 0.35, fontSize: fs.sub, color: C.dark, bold: true });
  s.addChart('bar', [
    { name: 'Controls', labels: ['PASS', 'REVISE', 'REJECT', 'No review'], values: [8, 9, 2, 1] },
  ], {
    x: 6.65, y: 1.55, w: 5.6, h: 5.0, barDir: 'col', catAxisLabelColor: C.dark,
    valAxisHidden: true, chartColors: ['2563EB'], showLegend: false, dataLabelColor: C.dark,
  });
  s.addText('Review verdict distribution (hidden axis; counts labelled)', {
    x: 6.65, y: 1.55, w: 0.1, h: 0.1, fontSize: 1, color: 'FFFFFF',
  });

  // Empty-file case (across bottom)
  s.addShape('roundRect', { x: 0.55, y: 5.15, w: 5.8, h: 1.55, fill: { color: 'FDF6EA' }, line: { color: C.amber }, rectRadius: 0.1 });
  s.addText('EMPTY-FILE CASE — why acceptance is not proof', { x: 0.72, y: 5.28, w: 5.4, h: 0.3, fontSize: fs.sub, color: C.amber, bold: true });
  s.addText('One submission passed protocol acceptance + hash evidence with THREE required files empty. Content must be inspected.', {
    x: 0.72, y: 5.6, w: 5.4, h: 0.95, fontSize: fs.body, color: C.dark,
  });

  footerUrls(s);
})();

// ============ SLIDE 4 — Go / No-Go for the Next Experiment ============
(function slide4() {
  const s = pptx.addSlide();
  pageHeader(s, 'Go / No-Go — Next Experiment', 'gate & guardrails');

  // Criteria table
  s.addText('Gate criteria for the next live comparison', { x: 0.55, y: 1.6, w: 12.2, h: 0.35, fontSize: fs.h, color: C.dark, bold: true });

  const rows = [
    [
      { text: 'Criterion', options: { bold: true, color: 'FFFFFF', fill: { color: C.dark } } },
      { text: 'Gate', options: { bold: true, color: 'FFFFFF', fill: { color: C.dark } } },
      { text: 'Status', options: { bold: true, color: 'FFFFFF', fill: { color: C.dark } } },
    ],
    [
      { text: 'Scheduler reaches idle after emitting failures' },
      { text: 'Regression test must pass (post fix: 1 failure, idled)' },
      { text: '✓ PASS', options: { color: C.green, bold: true } },
    ],
    [
      { text: 'Model is pinned to BUPT DeepSeek V4 Flash only' },
      { text: 'No other model authorized for live comparison' },
      { text: '✓ CONFIRMED', options: { color: C.green, bold: true } },
    ],
    [
      { text: 'No model-vs-model claim can be made' },
      { text: 'Single-model scope — label outcome, do not rank models' },
      { text: '✓ NOTED', options: { color: C.amber, bold: true } },
    ],
    [
      { text: 'Submission evidence = native trace + file content' },
      { text: 'Drop label-only acceptance; inspect content (3 empty-file case)' },
      { text: '△ REQUIRED', options: { color: C.red, bold: true } },
    ],
  ];
  s.addTable(rows, {
    x: 0.55, y: 2.1, w: 12.2, colW: [4.2, 5.2, 2.8],
    fontSize: 11.5, border: { pt: 0.5, color: C.line }, color: C.dark,
    rowH: 0.72, valign: 'middle',
  });

  // GO / NO-GO verdict box
  s.addShape('roundRect', { x: 0.55, y: 5.15, w: 12.2, h: 1.5, fill: { color: 'EAF7EE' }, line: { color: C.green }, rectRadius: 0.1 });
  s.addText('RECOMMENDATION:  GO (CONDITIONAL)', { x: 0.75, y: 5.3, w: 6.0, h: 0.4, fontSize: 18, color: C.green, bold: true });
  s.addText('Proceed with the next experiment only after the regression gate is green, the model stays pinned to BUPT DeepSeek V4 Flash, and every measured submission is verified against the native trace + file content — not the submission label alone.', {
    x: 0.75, y: 5.75, w: 11.8, h: 0.8, fontSize: fs.body, color: C.dark,
  });

  // Single condemnation note
  s.addShape('roundRect', { x: 0.55, y: 6.75, w: 12.2, h: 0.1, fill: { color: C.card } });
  footerUrls(s);
})();

// ---- write ----
const out = require('path').resolve(__dirname, 'briefing.pptx');
pptx.writeFile({ fileName: out }).then(f => console.log('WROTE', f)).catch(e => { console.error(e); process.exit(1); });
