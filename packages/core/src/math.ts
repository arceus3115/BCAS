/**
 * Shared numerical and probability distribution helpers for @bcas/core.
 * Strictly zero runtime dependencies.
 */

const INV_SQRT_TWO_PI = 1 / Math.sqrt(2 * Math.PI);

/** Clamp a numeric value to the closed interval `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Standard normal probability density function `phi(x)`. */
export function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) * INV_SQRT_TWO_PI;
}

/**
 * Inverse standard normal CDF (`Phi^-1(p)`) via Acklam's rational approximation,
 * clamped to `[1e-9, 1 - 1e-9]` to match v104 `nInv(q)`.
 */
export function invNormalCdf(probability: number): number {
  const q = clamp(probability, 1e-9, 1 - 1e-9);
  if (q < 0.02425) {
    const t = Math.sqrt(-2 * Math.log(q));
    return (
      (((((-0.007784894002430293 * t - 0.3223964580411365) * t - 2.400758277161838) * t -
        2.549732539343734) *
        t +
        4.374664141464968) *
        t +
        2.938163982698783) /
      ((((0.007784695709041462 * t + 0.3224671290700398) * t + 2.445134137142996) * t +
        3.754408661907416) *
        t +
        1)
    );
  }
  if (q > 1 - 0.02425) {
    return -invNormalCdf(1 - q);
  }
  const u = q - 0.5;
  const r = u * u;
  return (
    ((((((-39.69683028665376 * r + 220.9460984245205) * r - 275.9285104469687) * r +
      138.357751867269) *
      r -
      30.66479806614716) *
      r +
      2.506628277459239) *
      u) /
    (((((-54.47609879822406 * r + 161.5858368580409) * r - 155.6989798598866) * r +
      66.80131188771972) *
      r -
      13.28068155288572) *
      r +
      1)
  );
}

/**
 * Mean-1 log-normal / hazard-ratio multiplier: `exp(coeff * z - 0.5 * coeff^2)`
 * where `z ~ N(0, 1)`.
 */
export function meanOneLogNormal(coeff: number, z: number): number {
  return coeff === 0 ? 1 : Math.exp(coeff * z - 0.5 * coeff * coeff);
}
