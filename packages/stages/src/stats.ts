/**
 * Pure zero-dependency statistical helpers for @bcas/stages:
 * descriptive moments, OLS slopes, Frisch-Waugh-Lovell multi-covariate residualization,
 * Student's t-distribution regularized incomplete beta p-values, Welch's t-test, and paired t-test.
 */

export interface DescriptiveStats {
  readonly n: number;
  readonly mean: number;
  readonly sd: number;
  readonly variance: number;
  readonly median: number;
  readonly min: number;
  readonly max: number;
}

export interface AssociationStats {
  readonly n: number;
  readonly df: number;
  readonly meanX: number;
  readonly sdX: number;
  readonly meanY: number;
  readonly sdY: number;
  readonly rUnadjusted: number | null;
  readonly r: number | null;
  readonly r2: number | null;
  readonly slope: number | null;
  readonly intercept: number | null;
  readonly pValue: number | null;
}

export interface WelchTTestResult {
  readonly valid: boolean;
  readonly nTreated: number;
  readonly nControl: number;
  readonly meanTreated: number;
  readonly sdTreated: number;
  readonly meanControl: number;
  readonly sdControl: number;
  readonly meanDiff: number;
  readonly seDiff: number;
  readonly tStat: number | null;
  readonly df: number | null;
  readonly pValue: number | null;
  readonly cohensD: number | null;
  readonly hedgesG: number | null;
  readonly pctSlowingVsControl: number | null;
}

export interface PairedTTestResult {
  readonly valid: boolean;
  readonly n: number;
  readonly meanDiff: number;
  readonly sdDiff: number;
  readonly seDiff: number;
  readonly tStat: number | null;
  readonly df: number | null;
  readonly pValue: number | null;
}

/** Compute finite-only descriptive moments (`mean`, sample `sd`, `median`, `min`, `max`). */
export function computeDescriptiveStats(
  values: readonly number[] | Float32Array | Float64Array,
): DescriptiveStats {
  const finite: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== undefined && Number.isFinite(v)) {
      finite.push(v);
    }
  }
  const n = finite.length;
  if (n === 0) {
    return {
      n: 0,
      mean: Number.NaN,
      sd: Number.NaN,
      variance: Number.NaN,
      median: Number.NaN,
      min: Number.NaN,
      max: Number.NaN,
    };
  }

  let sum = 0;
  let min = finite[0] ?? 0;
  let max = finite[0] ?? 0;
  for (let i = 0; i < n; i++) {
    const v = finite[i] ?? 0;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;

  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = (finite[i] ?? 0) - mean;
    ss += d * d;
  }
  const variance = n >= 2 ? ss / (n - 1) : 0;
  const sd = Math.sqrt(variance);

  finite.sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const median =
    n % 2 === 1 ? (finite[mid] ?? 0) : ((finite[mid - 1] ?? 0) + (finite[mid] ?? 0)) * 0.5;

  return { n, mean, sd, variance, median, min, max };
}

/**
 * Ordinary Least Squares slope `dy / dt` across `>= 2` finite `(t, y)` pairs.
 * Returns `NaN` when fewer than 2 finite pairs exist or time variance is zero.
 */
export function computeOlsSlope(times: readonly number[], values: readonly number[]): number {
  const len = Math.min(times.length, values.length);
  let n = 0;
  let sumT = 0;
  let sumY = 0;
  for (let i = 0; i < len; i++) {
    const t = times[i];
    const y = values[i];
    if (t !== undefined && y !== undefined && Number.isFinite(t) && Number.isFinite(y)) {
      n++;
      sumT += t;
      sumY += y;
    }
  }
  if (n < 2) return Number.NaN;
  const meanT = sumT / n;
  const meanY = sumY / n;

  let sTT = 0;
  let sTY = 0;
  for (let i = 0; i < len; i++) {
    const t = times[i];
    const y = values[i];
    if (t !== undefined && y !== undefined && Number.isFinite(t) && Number.isFinite(y)) {
      const dt = t - meanT;
      sTT += dt * dt;
      sTY += dt * (y - meanY);
    }
  }
  if (sTT <= 1e-15) return Number.NaN;
  return sTY / sTT;
}

/** Standard Lanczos log-gamma function `ln(Gamma(z))` for `z > 0`. */
function logGamma(z: number): number {
  const cof = [
    76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155,
    0.001208650973866179, -0.000005395239384953,
  ];
  const x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < cof.length; j++) {
    y += 1;
    ser += (cof[j] ?? 0) / y;
  }
  return -tmp + Math.log((2.5066282746310007 * ser) / x);
}

/** Continued fraction evaluation for regularized incomplete beta `I_x(a, b)`. */
function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-14;
  const fpMin = 1e-30;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

/** Regularized incomplete beta function `I_x(a, b)` for `0 <= x <= 1`, `a, b > 0`. */
function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * Exact two-sided Student's *t*-distribution p-value for test statistic `t` and degrees of
 * freedom `df > 0`, using `I_{df / (df + t^2)}(df / 2, 1 / 2)`.
 */
export function studentTTwoSidedPValue(tStat: number, df: number): number {
  if (!Number.isFinite(tStat) || !Number.isFinite(df) || df <= 0) {
    return Number.NaN;
  }
  if (tStat === 0) return 1;
  const t2 = tStat * tStat;
  const x = df / (df + t2);
  const p = regularizedIncompleteBeta(df * 0.5, 0.5, x);
  return Math.max(0, Math.min(1, p));
}

/** Compute simple Pearson correlation between two equal-length arrays (ignoring non-finite pairs). */
export function computePearsonCorrelation(
  xs: readonly number[] | Float32Array | Float64Array,
  ys: readonly number[] | Float32Array | Float64Array,
): number | null {
  const len = Math.min(xs.length, ys.length);
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < len; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  if (n < 3) return null;
  const num = n * sxy - sx * sy;
  const denX = n * sxx - sx * sx;
  const denY = n * syy - sy * sy;
  if (denX <= 0 || denY <= 0) return null;
  return Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
}

/**
 * Solve linear system `A * beta = b` for small dense symmetric matrix `A` (`k x k`)
 * using Gaussian elimination with partial pivoting and tiny ridge fallback for singular columns.
 */
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const k = rhs.length;
  const a = matrix.map((row, r) => [...row, rhs[r] ?? 0]);

  for (let col = 0; col < k; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(a[col]?.[col] ?? 0);
    for (let r = col + 1; r < k; r++) {
      const cand = Math.abs(a[r]?.[col] ?? 0);
      if (cand > pivotVal) {
        pivotVal = cand;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = a[col];
      const swp = a[pivotRow];
      if (tmp && swp) {
        a[col] = swp;
        a[pivotRow] = tmp;
      }
    }

    const row = a[col];
    if (!row) continue;
    let diag = row[col] ?? 0;
    if (Math.abs(diag) <= 1e-12) {
      diag = 1e-12;
      row[col] = diag;
    }

    for (let r = col + 1; r < k; r++) {
      const target = a[r];
      if (!target) continue;
      const factor = (target[col] ?? 0) / diag;
      if (factor === 0) continue;
      for (let c = col; c <= k; c++) {
        target[c] = (target[c] ?? 0) - factor * (row[c] ?? 0);
      }
    }
  }

  const sol = new Array<number>(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    const row = a[i];
    if (!row) continue;
    let sum = row[k] ?? 0;
    for (let c = i + 1; c < k; c++) {
      sum -= (row[c] ?? 0) * (sol[c] ?? 0);
    }
    const diag = row[i] ?? 1;
    sol[i] = Math.abs(diag) > 1e-12 ? sum / diag : 0;
  }
  return sol;
}

/**
 * Compute association between `x` and `y`, optionally adjusted for `covariates` via
 * Frisch-Waugh-Lovell OLS residualization (regressing both `x` and `y` on `[1, ...covariates]`).
 */
export function computeCovariateAdjustedAssociation(
  xs: readonly number[] | Float32Array | Float64Array,
  ys: readonly number[] | Float32Array | Float64Array,
  covariates: readonly (readonly number[] | Float32Array | Float64Array)[] = [],
): AssociationStats {
  const len = Math.min(xs.length, ys.length);
  const validIdx: number[] = [];
  for (let i = 0; i < len; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }
    let covOk = true;
    for (let c = 0; c < covariates.length; c++) {
      const cv = covariates[c]?.[i];
      if (cv === undefined || !Number.isFinite(cv)) {
        covOk = false;
        break;
      }
    }
    if (covOk) validIdx.push(i);
  }

  const n = validIdx.length;
  if (n === 0) {
    return {
      n: 0,
      df: 0,
      meanX: Number.NaN,
      sdX: Number.NaN,
      meanY: Number.NaN,
      sdY: Number.NaN,
      rUnadjusted: null,
      r: null,
      r2: null,
      slope: null,
      intercept: null,
      pValue: null,
    };
  }

  let sx = 0;
  let sy = 0;
  for (let k = 0; k < n; k++) {
    const idx = validIdx[k] ?? 0;
    sx += xs[idx] ?? 0;
    sy += ys[idx] ?? 0;
  }
  const meanX = sx / n;
  const meanY = sy / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = 0; k < n; k++) {
    const idx = validIdx[k] ?? 0;
    const dx = (xs[idx] ?? 0) - meanX;
    const dy = (ys[idx] ?? 0) - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const sdX = n >= 2 ? Math.sqrt(sxx / (n - 1)) : 0;
  const sdY = n >= 2 ? Math.sqrt(syy / (n - 1)) : 0;
  const rUnadjusted =
    n >= 3 && sxx > 0 && syy > 0 ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : null;

  const pCov = covariates.length;
  const df = n - 2 - pCov;
  if (df < 1) {
    return {
      n,
      df: Math.max(0, df),
      meanX,
      sdX,
      meanY,
      sdY,
      rUnadjusted,
      r: null,
      r2: null,
      slope: null,
      intercept: null,
      pValue: null,
    };
  }

  if (pCov === 0) {
    if (rUnadjusted === null || sxx <= 0) {
      return {
        n,
        df,
        meanX,
        sdX,
        meanY,
        sdY,
        rUnadjusted,
        r: null,
        r2: null,
        slope: null,
        intercept: null,
        pValue: null,
      };
    }
    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    const r2 = rUnadjusted * rUnadjusted;
    const tStat =
      r2 >= 1 - 1e-15 ? Math.sign(rUnadjusted) * 1e9 : rUnadjusted * Math.sqrt(df / (1 - r2));
    return {
      n,
      df,
      meanX,
      sdX,
      meanY,
      sdY,
      rUnadjusted,
      r: rUnadjusted,
      r2,
      slope,
      intercept,
      pValue: studentTTwoSidedPValue(tStat, df),
    };
  }

  // Residualize X and Y against [1, cov_0, ..., cov_{p-1}]
  const cols = pCov + 1;
  const xtx: number[][] = Array.from({ length: cols }, () => new Array<number>(cols).fill(0));
  const xtXvar = new Array<number>(cols).fill(0);
  const xtYvar = new Array<number>(cols).fill(0);
  const rowBuf = new Array<number>(cols).fill(1);

  for (let k = 0; k < n; k++) {
    const idx = validIdx[k] ?? 0;
    rowBuf[0] = 1;
    for (let c = 0; c < pCov; c++) {
      rowBuf[c + 1] = covariates[c]?.[idx] ?? 0;
    }
    const xVal = xs[idx] ?? 0;
    const yVal = ys[idx] ?? 0;

    for (let i = 0; i < cols; i++) {
      const ri = rowBuf[i] ?? 0;
      xtXvar[i] = (xtXvar[i] ?? 0) + ri * xVal;
      xtYvar[i] = (xtYvar[i] ?? 0) + ri * yVal;
      const matRow = xtx[i];
      if (!matRow) continue;
      for (let j = i; j < cols; j++) {
        matRow[j] = (matRow[j] ?? 0) + ri * (rowBuf[j] ?? 0);
      }
    }
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < i; j++) {
      const matRow = xtx[i];
      if (matRow) matRow[j] = xtx[j]?.[i] ?? 0;
    }
  }

  const betaX = solveLinearSystem(xtx, xtXvar);
  const betaY = solveLinearSystem(xtx, xtYvar);

  let srrX = 0;
  let srrY = 0;
  let srrXY = 0;
  for (let k = 0; k < n; k++) {
    const idx = validIdx[k] ?? 0;
    let predX = betaX[0] ?? 0;
    let predY = betaY[0] ?? 0;
    for (let c = 0; c < pCov; c++) {
      const cv = covariates[c]?.[idx] ?? 0;
      predX += (betaX[c + 1] ?? 0) * cv;
      predY += (betaY[c + 1] ?? 0) * cv;
    }
    const rx = (xs[idx] ?? 0) - predX;
    const ry = (ys[idx] ?? 0) - predY;
    srrX += rx * rx;
    srrY += ry * ry;
    srrXY += rx * ry;
  }

  if (srrX <= 1e-15 || srrY <= 1e-15) {
    return {
      n,
      df,
      meanX,
      sdX,
      meanY,
      sdY,
      rUnadjusted,
      r: null,
      r2: null,
      slope: null,
      intercept: null,
      pValue: null,
    };
  }

  const r = Math.max(-1, Math.min(1, srrXY / Math.sqrt(srrX * srrY)));
  const r2 = r * r;
  const slope = srrXY / srrX;
  const intercept = meanY - slope * meanX;
  const tStat = r2 >= 1 - 1e-15 ? Math.sign(r) * 1e9 : r * Math.sqrt(df / (1 - r2));

  return {
    n,
    df,
    meanX,
    sdX,
    meanY,
    sdY,
    rUnadjusted,
    r,
    r2,
    slope,
    intercept,
    pValue: studentTTwoSidedPValue(tStat, df),
  };
}

/**
 * Two-sided Welch's unequal-variance *t*-test comparing `treated` slopes vs. `control` slopes.
 */
export function welchTTest(
  treated: readonly number[],
  control: readonly number[],
): WelchTTestResult {
  const s1 = computeDescriptiveStats(treated);
  const s0 = computeDescriptiveStats(control);
  const n1 = s1.n;
  const n0 = s0.n;
  const meanDiff = s1.mean - s0.mean;
  const pctSlowingVsControl =
    Number.isFinite(s0.mean) && Math.abs(s0.mean) > 1e-9
      ? (100 * (s1.mean - s0.mean)) / Math.abs(s0.mean)
      : null;

  if (n1 < 2 || n0 < 2) {
    return {
      valid: false,
      nTreated: n1,
      nControl: n0,
      meanTreated: s1.mean,
      sdTreated: s1.sd,
      meanControl: s0.mean,
      sdControl: s0.sd,
      meanDiff,
      seDiff: Number.NaN,
      tStat: null,
      df: null,
      pValue: null,
      cohensD: null,
      hedgesG: null,
      pctSlowingVsControl,
    };
  }

  const v1 = s1.variance;
  const v0 = s0.variance;
  const se1 = v1 / n1;
  const se0 = v0 / n0;
  const seSum = se1 + se0;
  const seDiff = Math.sqrt(seSum);

  const pooledVar = ((n1 - 1) * v1 + (n0 - 1) * v0) / (n1 + n0 - 2);
  const pooledSd = Math.sqrt(pooledVar);
  const cohensD = pooledSd > 0 ? meanDiff / pooledSd : null;
  const jFactor = 1 - 3 / (4 * (n1 + n0) - 9);
  const hedgesG = cohensD !== null ? cohensD * jFactor : null;

  if (seDiff <= 1e-15) {
    const tStat = Math.abs(meanDiff) <= 1e-15 ? 0 : Math.sign(meanDiff) * 1e9;
    const df = n1 + n0 - 2;
    return {
      valid: true,
      nTreated: n1,
      nControl: n0,
      meanTreated: s1.mean,
      sdTreated: s1.sd,
      meanControl: s0.mean,
      sdControl: s0.sd,
      meanDiff,
      seDiff,
      tStat,
      df,
      pValue: tStat === 0 ? 1 : 0,
      cohensD,
      hedgesG,
      pctSlowingVsControl,
    };
  }

  const tStat = meanDiff / seDiff;
  const denom = (se1 * se1) / (n1 - 1) + (se0 * se0) / (n0 - 1);
  const df = denom > 0 ? (seSum * seSum) / denom : n1 + n0 - 2;
  const pValue = studentTTwoSidedPValue(tStat, df);

  return {
    valid: true,
    nTreated: n1,
    nControl: n0,
    meanTreated: s1.mean,
    sdTreated: s1.sd,
    meanControl: s0.mean,
    sdControl: s0.sd,
    meanDiff,
    seDiff,
    tStat,
    df,
    pValue,
    cohensD,
    hedgesG,
    pctSlowingVsControl,
  };
}

/** Two-sided paired *t*-test on `a[i] - b[i]` across finite pairs. */
export function pairedTTest(a: readonly number[], b: readonly number[]): PairedTTestResult {
  const len = Math.min(a.length, b.length);
  const diffs: number[] = [];
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    if (va !== undefined && vb !== undefined && Number.isFinite(va) && Number.isFinite(vb)) {
      diffs.push(va - vb);
    }
  }
  const stats = computeDescriptiveStats(diffs);
  if (stats.n < 2) {
    return {
      valid: false,
      n: stats.n,
      meanDiff: stats.mean,
      sdDiff: stats.sd,
      seDiff: Number.NaN,
      tStat: null,
      df: null,
      pValue: null,
    };
  }
  const df = stats.n - 1;
  const seDiff = stats.sd / Math.sqrt(stats.n);
  if (seDiff <= 1e-15) {
    const tStat = Math.abs(stats.mean) <= 1e-15 ? 0 : Math.sign(stats.mean) * 1e9;
    return {
      valid: true,
      n: stats.n,
      meanDiff: stats.mean,
      sdDiff: stats.sd,
      seDiff,
      tStat,
      df,
      pValue: tStat === 0 ? 1 : 0,
    };
  }
  const tStat = stats.mean / seDiff;
  return {
    valid: true,
    n: stats.n,
    meanDiff: stats.mean,
    sdDiff: stats.sd,
    seDiff,
    tStat,
    df,
    pValue: studentTTwoSidedPValue(tStat, df),
  };
}
