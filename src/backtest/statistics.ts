export class StatisticsUtils {
  static mean(values: number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((s, v) => s + v, 0) / values.length;
  }

  static variance(values: number[], populationVariance: boolean = false): number {
    if (values.length < 2) return 0;
    const m = StatisticsUtils.mean(values);
    const sumSq = values.reduce((s, v) => s + (v - m) ** 2, 0);
    return sumSq / (populationVariance ? values.length : values.length - 1);
  }

  static stddev(values: number[], populationStdDev: boolean = false): number {
    return Math.sqrt(StatisticsUtils.variance(values, populationStdDev));
  }

  static percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    if (p <= 0) return sorted[0];
    if (p >= 1) return sorted[sorted.length - 1];
    const index = p * (sorted.length - 1);
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    if (lower === upper) return sorted[lower];
    const fraction = index - lower;
    return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
  }

  static median(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return StatisticsUtils.percentile(sorted, 0.5);
  }

  static skewness(values: number[]): number {
    const n = values.length;
    if (n < 3) return 0;
    const m = StatisticsUtils.mean(values);
    const s = StatisticsUtils.stddev(values);
    if (s === 0) return 0;
    const sum = values.reduce((acc, v) => acc + ((v - m) / s) ** 3, 0);
    return (n / ((n - 1) * (n - 2))) * sum;
  }

  static kurtosis(values: number[]): number {
    const n = values.length;
    if (n < 4) return 0;
    const m = StatisticsUtils.mean(values);
    const s = StatisticsUtils.stddev(values);
    if (s === 0) return 0;
    const sum = values.reduce((acc, v) => acc + ((v - m) / s) ** 4, 0);
    // Excess kurtosis (normal distribution = 0)
    const raw = (n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3)) * sum;
    const correction = (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
    return raw - correction;
  }

  static confidenceInterval(values: number[], level: number): { lower: number; upper: number } {
    if (values.length === 0) return { lower: 0, upper: 0 };
    const sorted = [...values].sort((a, b) => a - b);
    const alpha = (1 - level) / 2;
    return {
      lower: StatisticsUtils.percentile(sorted, alpha),
      upper: StatisticsUtils.percentile(sorted, 1 - alpha),
    };
  }

  static bootstrapResample<T>(data: T[], blockSize: number, resultLength: number, seed?: number): T[] {
    if (data.length === 0) return [];

    // Simple seeded PRNG (LCG)
    let s = seed ?? Date.now();
    const random = () => { s = (s * 1664525 + 1013904223) & 0xFFFFFFFF; return (s >>> 0) / 0xFFFFFFFF; };

    const result: T[] = [];
    while (result.length < resultLength) {
      const startIdx = Math.floor(random() * (data.length - blockSize + 1));
      const block = data.slice(startIdx, startIdx + blockSize);
      result.push(...block);
    }
    return result.slice(0, resultLength);
  }

  static covariance(x: number[], y: number[]): number {
    const n = Math.min(x.length, y.length);
    if (n < 2) return 0;
    const mx = StatisticsUtils.mean(x.slice(0, n));
    const my = StatisticsUtils.mean(y.slice(0, n));
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += (x[i] - mx) * (y[i] - my);
    }
    return sum / (n - 1);
  }

  static correlation(x: number[], y: number[]): number {
    const sx = StatisticsUtils.stddev(x);
    const sy = StatisticsUtils.stddev(y);
    if (sx === 0 || sy === 0) return 0;
    return StatisticsUtils.covariance(x, y) / (sx * sy);
  }
}
