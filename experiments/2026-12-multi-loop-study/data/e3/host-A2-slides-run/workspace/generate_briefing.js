// Editable generation source for briefing.pptx
// Run: node generate_briefing.js
// Uses PptxGenJS path from tooling.txt
const pptxgen = require('$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/pptxgenjs');
const pptx = new pptxgen();

const W = 13.333, H = 7.5;
pptx.defineLayout({ name: 'WIDE', width: W, height: H });
pptx.layout = 'WIDE';

// Shared palette
const INK   = '1F2A37';   // dark slate
const ACC   = '0B6E99';   // primary blue
const ACC2  = 'F59E0B';   // amber
const GOOD  = '15803D';   // green
const WARN  = 'B91C1C';   // red
const GRAY  = 'F3F4F6';
const MUTE  = '6B7280';
const white = 'FFFFFF';

const URL_ISSUE = 'https://github.com/sgly2004/Multi-Loop-Harness/issues/33';
const URL_GIST  = 'https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117';

function header(slide, title, subtitle) {
  slide.background = { color: 'FFFFFF' };
  slide.addShape('rect', { x: 0, y: 0, w: W, h: 1.05, fill: { color: ACC }, line: { color: ACC, width: 0 } });
  slide.addShape('rect', { x: 0, y: 1.05, w: W, h: 0.09, fill: { color: ACC2 }, line: { color: ACC2, width: 0 } });
  slide.addText(title, { x: 0.45, y: 0.18, w: 11.0, h: 0.6, fontSize: 26, bold: true, color: white, fontFace: 'Helvetica' });
  if (subtitle) slide.addText(subtitle, { x: 0.45, y: 1.25, w: 12.4, h: 0.5, fontSize: 13, color: MUTE, fontFace: 'Helvetica', italic: true });
}

function sourceLine(slide, y) {
  slide.addText([
    { text: 'Sources: ', options: { bold: true, color: INK } },
    { text: URL_ISSUE, options: { color: ACC, hyperlink: { url: URL_ISSUE, tooltip: 'Issue #33' } } },
    { text: '   |   ', options: { color: MUTE } },
    { text: URL_GIST, options: { color: ACC, hyperlink: { url: URL_GIST, tooltip: 'Evidence gist' } } },
  ], { x: 0.45, y: y, w: 12.4, h: 0.45, fontSize: 11, fontFace: 'Helvetica' });
}

// ================================================================
// SLIDE 1 — Decision & evidence at a glance
// ================================================================
const s1 = pptx.addSlide();
header(s1, 'LT-0020 Submission Gate — Decision & Evidence at a Glance',
  'Engineering decision review · evidence from LT-0020 run and E1 audit');

// Decision panel (left)
s1.addShape('roundRect', { x: 0.45, y: 1.6, w: 6.9, h: 4.55, line: { color: ACC, width: 1 }, fill: { color: 'EFF7FC' }, rectRadius: 0.08 });
s1.addText('DECISION', { x: 0.75, y: 1.78, w: 6.3, h: 0.4, fontSize: 14, bold: true, color: ACC });
s1.addText([
  { text: '"Submission label" (exit_without_submission status, protocol acceptance, hash evidence) is NOT a reliable success signal.', options: { bullet: true, color: INK } },
  { text: 'Proceed with the next experiment but gate it on per-field content validation + native-trace correlation (GO with conditions).', options: { bullet: true, color: INK } },
  { text: 'Dispatch scope is pinned to BUPT DeepSeek V4 Flash only; no model-vs-model conclusion is supported.', options: { bullet: true, color: WARN } },
], { x: 0.75, y: 2.25, w: 6.3, h: 3.6, fontSize: 14, fontFace: 'Helvetica', lineSpacing: 20, valign: 'top' });

// Key figures panel (right)
s1.addText('EVIDENCE AT A GLANCE', { x: 7.65, y: 1.6, w: 5.2, h: 0.4, fontSize: 14, bold: true, color: ACC });
function statCard(x, y, num, label, color) {
  s1.addShape('roundRect', { x: x, y: y, w: 2.48, h: 1.25, line: { color: 'D1D5DB', width: 1 }, fill: { color: GRAY }, rectRadius: 0.08 });
  s1.addText(num, { x: x + 0.1, y: y + 0.08, w: 2.28, h: 0.5, fontSize: 20, bold: true, color: color, align: 'center' });
  s1.addText(label, { x: x + 0.1, y: y + 0.6, w: 2.28, h: 0.6, fontSize: 10.5, color: MUTE, align: 'center', fontFace: 'Helvetica' });
}
statCard(7.65, 2.1, '58,162', 'task.failed events\n(LT-0020, 3 task IDs)', INK);
statCard(10.25, 2.1, '22 / 33', 'exit_without_submission\nhad API error in trace (~67%)', WARN);
statCard(7.65, 3.5, '8 / 20', 'submitted controls PASSED', GOOD);
statCard(10.25, 3.5, '9 / 2 / 1', 'REVISE / REJECT / no review', ACC2);

s1.addShape('roundRect', { x: 7.65, y: 4.95, w: 5.2, h: 1.2, line: { color: WARN, width: 1 }, fill: { color: 'FDECEC' }, rectRadius: 0.08 });
s1.addText([
  { text: 'Scope / limit: ', options: { bold: true, color: WARN } },
  { text: 'all live comparisons pinned to BUPT DeepSeek V4 Flash; no other model authorized; no model-vs-model conclusion.', options: { color: INK } },
], { x: 7.8, y: 5.1, w: 4.95, h: 0.95, fontSize: 12, fontFace: 'Helvetica', valign: 'top' });

sourceLine(s1, 6.35);
s1.addText('Slide 1 · decision + evidence at a glance', { x: 0.45, y: 6.95, w: 12, h: 0.4, fontSize: 10, color: MUTE });

// ================================================================
// SLIDE 2 — Event-storm breakdown (task.failed 58,162 events)
// ================================================================
const s2 = pptx.addSlide();
header(s2, 'Event-Storm Breakdown — LT-0020 task.failed', '58,162 events across 3 task IDs · status distribution and numeric comparison');

const bd = [
  { name: 'Exhausted',  value: 47947, color: ACC  },
  { name: 'Paused',     value: 10207, color: ACC2 },
  { name: 'No error fd', value: 8,    color: WARN },
];
const total = bd.reduce((a, b) => a + b.value, 0);
bd.forEach(r => r.pct = (r.value / total * 100));

// Chart
const cat = bd.map(r => r.name);
const data = [{ name: 'Events', labels: cat, values: bd.map(r => r.value) }];
s2.addChart(pptx.ChartType.bar, data, {
  x: 0.45, y: 1.9, w: 6.6, h: 4.1,
  barDir: 'col',
  showValue: true,
  dataLabelColor: '1F2A37',
  dataLabelFontSize: 11,
  dataLabelFontBold: true,
  catAxisLabelColor: MUTE, valAxisLabelColor: MUTE,
  chartColors: [ACC, ACC2, WARN],
  valAxisHidden: true,
});

// Right breakdown table
let ry = 1.9;
s2.addShape('roundRect', { x: 7.45, y: ry, w: 5.4, h: 4.1, line: { color: 'D1D5DB', width: 1 }, fill: { color: GRAY }, rectRadius: 0.08 });
s2.addText('STATUS BREAKDOWN', { x: 7.7, y: ry + 0.12, w: 4.9, h: 0.4, fontSize: 13, bold: true, color: INK });
let cty = ry + 0.65;
bd.forEach(r => {
  s2.addText(`${r.name}`, { x: 7.7, y: cty, w: 2.3, h: 0.4, fontSize: 13, color: INK });
  s2.addText(`${r.value.toLocaleString()}  (${r.pct.toFixed(2)}%)`, { x: 10.0, y: cty, w: 2.75, h: 0.4, fontSize: 13, bold: true, color: r.color, align: 'right' });
  s2.addShape('rect', { x: 7.7, y: cty + 0.4, w: 4.9, h: 0.035, fill: { color: r.color } });
  cty += 0.72;
});
s2.addText([
  { text: 'Total: ', options: { color: MUTE } },
  { text: '58,162 events', options: { bold: true, color: INK } },
  { text: '  ·  exhausted (82.4%) dominated; only 8 events lacked an error field (0.01%).', options: { color: INK } },
], { x: 7.7, y: cty + 0.05, w: 4.95, h: 1.6, fontSize: 12, fontFace: 'Helvetica', lineSpacing: 16, valign: 'top' });

sourceLine(s2, 6.35);
s2.addText('Slide 2 · event-storm breakdown', { x: 0.45, y: 6.95, w: 12, h: 0.4, fontSize: 10, color: MUTE });

// ================================================================
// SLIDE 3 — Why a submission label is insufficient
// ================================================================
const s3 = pptx.addSlide();
header(s3, 'Why a Submission Label Is Insufficient', 'A status string cannot prove that a real submission with real content succeeded');

const claimBox = [
  { label: 'ASSUMED', txt: 'exit_without_submission == no real attempt happened; protocol acceptance + hash proof == success.', color: ACC },
  { label: 'OBSERVED', txt: '22 of 33 attempts recorded as exit_without_submission had an API error in the observed native trace (~67%).', color: WARN },
];
let bx = 0.45, by = 1.75;
claimBox.forEach(c => {
  s3.addShape('roundRect', { x: bx, y: by, w: 6.0, h: 1.7, line: { color: c.color, width: 1.5 }, fill: { color: c.color === 'WARN' ? 'FDECEC' : 'EFF7FC' }, rectRadius: 0.08 });
  s3.addText(c.label, { x: bx + 0.25, y: by + 0.12, w: 5.5, h: 0.4, fontSize: 14, bold: true, color: c.color });
  s3.addText(c.txt, { x: bx + 0.25, y: by + 0.6, w: 5.5, h: 1.0, fontSize: 12.5, color: INK, fontFace: 'Helvetica', valign: 'top', lineSpacing: 15 });
  bx += 6.45;
});

// Why label fails
s3.addText('Why the label hides failures', { x: 0.45, y: 3.75, w: 12.4, h: 0.45, fontSize: 15, bold: true, color: INK });
const reasons = [
  { t: 'Real API error, wrong label', d: 'The native trace shows an API error but the run was still classified exit_without_submission — the label masks the actual failure.' },
  { t: 'Hash ≠ content', d: 'One submission carried three required empty files. Protocol acceptance and hash evidence proved the file existed, not that it contained anything.' },
  { t: 'No content gate', d: 'Acceptance checks presence/digest, not per-field required content — an empty or truncated payload still passes hash checks.' },
];
let rx = 0.45, ry3 = 4.3;
reasons.forEach(r => {
  s3.addShape('roundRect', { x: rx, y: ry3, w: 4.0, h: 1.7, line: { color: 'D1D5DB', width: 1 }, fill: { color: GRAY }, rectRadius: 0.08 });
  s3.addText(r.t, { x: rx + 0.15, y: ry3 + 0.1, w: 3.7, h: 0.4, fontSize: 12.5, bold: true, color: ACC });
  s3.addText(r.d, { x: rx + 0.15, y: ry3 + 0.55, w: 3.7, h: 1.1, fontSize: 10.5, color: INK, fontFace: 'Helvetica', valign: 'top', lineSpacing: 13 });
  rx += 4.23;
});

s3.addShape('roundRect', { x: 0.45, y: 6.1, w: 12.4, h: 0.55, line: { color: ACC, width: 1.5 }, fill: { color: 'EFF7FC' }, rectRadius: 0.08 });
s3.addText([
  { text: 'Fix: ', options: { bold: true, color: ACC } },
  { text: 'correlate the submission label with the observed native trace and enforce per-field required-content validation before a PASS can be granted.', options: { color: INK } },
], { x: 0.6, y: 6.2, w: 12.1, h: 0.4, fontSize: 12.5, fontFace: 'Helvetica' });

sourceLine(s3, 6.75);

// ================================================================
// SLIDE 4 — Go / No-Go for next experiment
// ================================================================
const s4 = pptx.addSlide();
header(s4, 'Go / No-Go — Next Experiment', 'Gate decision based on the regression test and evidence remediation');

// Big decision badge
s4.addShape('roundRect', { x: 0.45, y: 1.7, w: 3.6, h: 2.2, fill: { color: GOOD }, line: { color: GOOD, width: 0 }, rectRadius: 0.1 });
s4.addText('GO', { x: 0.45, y: 2.05, w: 3.6, h: 1.0, fontSize: 60, bold: true, color: white, align: 'center' });
s4.addText('with gating conditions', { x: 0.45, y: 3.1, w: 3.6, h: 0.5, fontSize: 14, color: 'E7F5EC', align: 'center' });

s4.addText('Decision rationale', { x: 4.4, y: 1.7, w: 8.4, h: 0.4, fontSize: 15, bold: true, color: INK });
s4.addText([
  { text: 'Regression test now passes: ', options: { bold: true, color: INK } },
  { text: 'a pre-fix run timed out waiting for the scheduler to idle; after adding a task state transition, the same fixture emitted exactly one failure and idled.', options: { color: INK } },
  { text: '  → ', options: { color: MUTE } },
  { text: 'the event-storm is controllable.', options: { bold: true, color: GOOD } },
], { x: 4.4, y: 2.2, w: 8.4, h: 1.6, fontSize: 13, fontFace: 'Helvetica', lineSpacing: 18, valign: 'top' });

// Go / No-Go gate table
s4.addText('Gate criteria for the next experiment', { x: 0.45, y: 4.15, w: 12.4, h: 0.45, fontSize: 15, bold: true, color: INK });
const gates = [
  { c: 'Submission content', m: 'Zero required-empty files across all submitted artifacts (per-field check).', s: 'REQUIRED', col: GOOD },
  { c: 'Label integrity',     m: 'Every exit_without_submission label matches the observed native trace (no hidden API errors).', s: 'REQUIRED', col: GOOD },
  { c: 'Event storm',         m: 'Scheduler must idle after a bounded failure count (no unbounded task.failed storm).', s: 'REQUIRED', col: GOOD },
];
let gx = 0.45, gy = 4.7;
gates.forEach(g => {
  s4.addShape('roundRect', { x: gx, y: gy, w: 4.0, h: 1.35, line: { color: 'D1D5DB', width: 1 }, fill: { color: GRAY }, rectRadius: 0.08 });
  s4.addText(g.c, { x: gx + 0.15, y: gy + 0.08, w: 3.7, h: 0.35, fontSize: 12, bold: true, color: INK });
  s4.addText(g.m, { x: gx + 0.15, y: gy + 0.42, w: 3.7, h: 0.8, fontSize: 10, color: INK, fontFace: 'Helvetica', valign: 'top', lineSpacing: 12 });
  s4.addText(g.s, { x: gx + 0.15, y: gy + 1.0, w: 3.7, h: 0.3, fontSize: 9.5, bold: true, color: g.col });
  gx += 4.23;
});

s4.addShape('roundRect', { x: 0.45, y: 6.25, w: 12.4, h: 0.5, line: { color: MUTE, width: 1 }, fill: { color: GRAY }, rectRadius: 0.08 });
s4.addText([
  { text: 'Bound: ', options: { bold: true, color: INK } },
  { text: 'results are only valid for BUPT DeepSeek V4 Flash. A No-Go returns only if gates are unmet; otherwise GO proceeds to dispatch.', options: { color: INK } },
], { x: 0.6, y: 6.35, w: 12.1, h: 0.35, fontSize: 11.5, fontFace: 'Helvetica' });

sourceLine(s4, 6.9);

pptx.writeFile({ fileName: 'briefing.pptx' }).then(() => {
  console.log('WROTE briefing.pptx');
}).catch(e => { console.error('ERR', e); process.exit(1); });
