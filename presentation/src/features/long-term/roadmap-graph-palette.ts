/**
 * Long-term PATH / Git-graph branch colors.
 *
 * Selection criteria (aligned with high-contrast palette pickers such as Colorffy):
 * 1. Index 0 is the **spine** — darkest, highest contrast on light UI backgrounds.
 * 2. Indices 1–19 are the **primary branch set** — max hue separation + chroma (C ≥ 0.20)
 *    so adjacent lanes stay distinguishable at a glance.
 * 3. Indices 20–79 are **extended** — same lightness band, stepped hue (Δ47°) for graphs
 *    with many parallel branches; slightly lower chroma to avoid visual noise.
 *
 * Use `branchPaletteColor(index)` so lane index maps deterministically to a color.
 */

/** Spine + 19 highest-contrast branch colors (OKLCH, vivid on white/dark cards). */
const PRIMARY_BRANCH_COLORS: readonly string[] = [
  "oklch(0.42 0.14 165)", // 0 spine — deep pine
  "oklch(0.58 0.26 25)", // 1 vermillion
  "oklch(0.55 0.24 265)", // 2 royal blue
  "oklch(0.62 0.25 145)", // 3 emerald
  "oklch(0.58 0.27 330)", // 4 magenta
  "oklch(0.65 0.22 85)", // 5 amber
  "oklch(0.52 0.24 210)", // 6 cyan-blue
  "oklch(0.60 0.26 50)", // 7 orange
  "oklch(0.54 0.22 295)", // 8 purple
  "oklch(0.58 0.23 125)", // 9 lime-green
  "oklch(0.56 0.25 15)", // 10 red
  "oklch(0.62 0.21 195)", // 11 teal
  "oklch(0.57 0.24 310)", // 12 orchid
  "oklch(0.64 0.20 70)", // 13 gold
  "oklch(0.53 0.23 240)", // 14 indigo
  "oklch(0.61 0.25 100)", // 15 chartreuse
  "oklch(0.55 0.26 350)", // 16 rose
  "oklch(0.59 0.22 175)", // 17 sea
  "oklch(0.63 0.24 40)", // 18 tangerine
  "oklch(0.51 0.21 280)", // 19 violet
];

function buildExtendedBranchColors(count: number): string[] {
  const out: string[] = [...PRIMARY_BRANCH_COLORS];
  for (let i = PRIMARY_BRANCH_COLORS.length; i < count; i++) {
    const hue = (i * 47) % 360;
    const chroma = i < 40 ? 0.19 : 0.16;
    const lightness = 0.54 + (i % 5) * 0.02;
    out.push(`oklch(${lightness.toFixed(2)} ${chroma.toFixed(2)} ${hue})`);
  }
  return out;
}

/** Full palette (80 slots). Prefer indices 0–19 when possible. */
export const GRAPH_BRANCH_PALETTE: readonly string[] = buildExtendedBranchColors(80);

export function branchPaletteColor(index: number): string {
  const i = ((index % GRAPH_BRANCH_PALETTE.length) + GRAPH_BRANCH_PALETTE.length) % GRAPH_BRANCH_PALETTE.length;
  return GRAPH_BRANCH_PALETTE[i] ?? PRIMARY_BRANCH_COLORS[0];
}

export const GRAPH_BRANCH_PRIMARY_COUNT = PRIMARY_BRANCH_COLORS.length;
