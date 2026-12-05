const CORNER_R = 9;

function roundedElbow(
  fx: number,
  fy: number,
  tx: number,
  ty: number,
  railY: number,
  bendRight: boolean,
): string {
  const r = Math.min(
    CORNER_R,
    Math.abs(tx - fx) / 2 - 0.5,
    Math.abs(railY - fy) / 2 - 0.5,
    Math.abs(ty - railY) / 2 - 0.5,
  );
  if (r < 2 || Math.abs(tx - fx) < 1) {
    const midY = fy + (ty - fy) * 0.5;
    return `M ${fx} ${fy} C ${fx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
  }

  if (bendRight) {
    return [
      `M ${fx} ${fy}`,
      `L ${fx} ${railY - r}`,
      `Q ${fx} ${railY} ${fx + r} ${railY}`,
      `L ${tx - r} ${railY}`,
      `Q ${tx} ${railY} ${tx} ${railY + r}`,
      `L ${tx} ${ty}`,
    ].join(" ");
  }

  return [
    `M ${fx} ${fy}`,
    `L ${fx} ${railY - r}`,
    `Q ${fx} ${railY} ${fx - r} ${railY}`,
    `L ${tx + r} ${railY}`,
    `Q ${tx} ${railY} ${tx} ${railY + r}`,
    `L ${tx} ${ty}`,
  ].join(" ");
}

/** Git-graph wires with rounded elbows (demo-style curves on short spans). */
export function wirePathD(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const { x: fx, y: fy } = a;
  const { x: tx, y: ty } = b;
  const dy = ty - fy;

  if (Math.abs(fx - tx) < 0.75) {
    return `M ${fx} ${fy} L ${tx} ${ty}`;
  }

  if (dy <= 0) return `M ${fx} ${fy} L ${tx} ${ty}`;

  const stub = Math.min(20, Math.max(12, dy * 0.14));

  if (fx > tx) {
    const joinY = ty - stub;
    if (fy < joinY - 8) {
      return roundedElbow(fx, fy, tx, ty, joinY, false);
    }
  }

  const forkY = fy + stub;
  if (ty > forkY + 8) {
    return roundedElbow(fx, fy, tx, ty, forkY, tx > fx);
  }

  const midY = fy + dy * 0.5;
  return `M ${fx} ${fy} C ${fx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
}
