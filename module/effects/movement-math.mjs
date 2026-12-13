// Sword World 2.5 - movement math (Phase 5 enforcement, Task 6).
//
// Pure helpers for the `preMoveToken` movement gate
// (module/effects/movement-restrictions.mjs): the meters→pixels conversion
// through the scene grid, the polyline length of an attempted path, and the
// boundary-inclusive truncation of a path to a pixel budget.
//
// NO Foundry globals: every input arrives as an argument, so the functions run
// headless and stay unit-testable without stubs (pinned by
// scripts/restrictions-movement.test.mjs). Measurement concerns (reading the
// scene grid, sanitizing waypoints) belong to the enforcement module that
// calls these.
//
// Units: a SW2.5 movement payload (`moveLimitMeters`) is METERS; the canvas
// measures PIXELS. The scene grid relates them: `gridDistance` units per grid
// square (Foundry v14 `canvas.grid.distance`) and `gridSizePx` pixels per
// square (`canvas.grid.size`). The conversion is linear:
//   px = meters / gridDistance * gridSizePx
//
// A path is an ordered list of points `[{x, y}, ...]` in canvas pixels — the
// token's current position (the movement origin) FIRST, then the waypoints.
// The verified v14 `preMoveToken` operation already provides exactly that
// split (origin + passed/pending waypoints, none of which include the origin);
// see the movement-restrictions.mjs header for the documented shape finding.

/**
 * Convert a meters budget into canvas pixels through the scene grid. Pure
 * arithmetic: non-finite or degenerate inputs propagate to the caller, which
 * owns the "cannot measure → allow" fallback (the brief's grid degrade).
 * @param {number} meters The movement budget in meters (payload units).
 * @param {number} gridDistance Scene units per grid square (canvas.grid.distance).
 * @param {number} gridSizePx Pixels per grid square (canvas.grid.size).
 * @returns {number} The budget in canvas pixels.
 */
export function sw25MetersToPx(meters, gridDistance, gridSizePx) {
  return meters / gridDistance * gridSizePx;
}

/**
 * The polyline length of a path in pixels: the sum of the Euclidean segment
 * lengths over `[{x, y}, ...]`. An empty or single-point path has length 0.
 * Points are expected numeric (the caller sanitizes); a malformed segment
 * propagates NaN rather than guessing.
 * @param {Array<{x: number, y: number}>} waypoints
 * @returns {number} The total length in pixels.
 */
export function sw25PathLengthPx(waypoints) {
  const points = Array.isArray(waypoints) ? waypoints : [];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    length += Math.hypot(b?.x - a?.x, b?.y - a?.y);
  }
  return length;
}

/**
 * Truncate a path to a pixel budget. Boundary INCLUSIVE: a path whose total
 * length is ≤ `maxPx` is returned unchanged (`truncated: false`). Over budget,
 * the walk consumes whole segments while the budget lasts and stops at the
 * EXACT remaining fraction along the last affordable segment; the result keeps
 * every fully-affordable waypoint so the truncated polyline follows the
 * attempted route.
 *
 * The input array is never mutated. A non-finite `maxPx` is treated as
 * "no measurable budget" → unchanged (`truncated: false`); the enforcement
 * module never calls this with one (its NaN budget short-circuits to "allow").
 * Floating-point note: a path whose length equals the budget only within
 * rounding may fraction the final segment at ≈1 — positionally identical to
 * the destination; the exact-boundary case is decided by the `total <= budget`
 * check below and pinned by the suite.
 *
 * @param {Array<{x: number, y: number}>} waypoints The path
 *   (origin first, then waypoints).
 * @param {number} maxPx The maximum path length in pixels.
 * @returns {{points: Array<{x: number, y: number}>, truncated: boolean}}
 *   The (possibly truncated) path and whether the budget cut it.
 */
export function sw25TruncatePathPx(waypoints, maxPx) {
  const points = Array.isArray(waypoints) ? waypoints : [];
  const total = sw25PathLengthPx(points);
  const budget = typeof maxPx === "number" && Number.isFinite(maxPx) ? Math.max(0, maxPx) : Infinity;
  if (total <= budget) return { points, truncated: false };

  const walked = [points[0]];
  let remaining = budget;
  let truncated = false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segment = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining >= segment) {
      walked.push(b);
      remaining -= segment;
      continue;
    }
    // The budget is spent inside this segment: stop at the exact remaining
    // fraction along it (a zero-length segment degenerates to its start).
    const fraction = segment > 0 ? remaining / segment : 0;
    walked.push({ x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction });
    truncated = true;
    break;
  }
  return { points: walked, truncated };
}
