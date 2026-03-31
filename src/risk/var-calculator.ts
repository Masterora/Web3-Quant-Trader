export interface VaRResult {
  historicalVaR95: number;    // Historical simulation 95% VaR (positive = loss)
  historicalVaR99: number;    // Historical simulation 99% VaR
  parametricVaR95: number;    // Parametric (normal) 95% VaR
  parametricVaR99: number;    // Parametric (normal) 99% VaR
  cVaR95: number;             // Conditional VaR (Expected Shortfall) 95%
  cVaR99: number;             // Conditional VaR (Expected Shortfall) 99%
  portfolioValue: number;
  timestamp: number;
}

export interface PositionForVaR {
  pair: string;
  valueUSD: number;
  returns: number[];          // array of historical daily returns (e.g., 30-day)
}

export class VaRCalculator {
  // Historical simulation VaR
  calculateHistoricalVaR(positions: PositionForVaR[], confidenceLevel: number): number {
    // 1. Compute portfolio returns: weighted sum of position returns
    // 2. Sort returns ascending
    // 3. VaR = negative of the return at percentile (1 - confidenceLevel)
    // 4. Convert to dollar amount using total portfolio value

    if (positions.length === 0) return 0;

    // Find minimum common length of returns
    const minLength = Math.min(...positions.map(p => p.returns.length));
    if (minLength === 0) return 0;

    const totalValue = positions.reduce((s, p) => s + p.valueUSD, 0);
    if (totalValue === 0) return 0;

    // Calculate portfolio returns for each period
    const portfolioReturns: number[] = [];
    for (let i = 0; i < minLength; i++) {
      let portfolioReturn = 0;
      for (const pos of positions) {
        const weight = pos.valueUSD / totalValue;
        portfolioReturn += weight * pos.returns[i];
      }
      portfolioReturns.push(portfolioReturn);
    }

    // Sort ascending
    const sorted = [...portfolioReturns].sort((a, b) => a - b);

    // VaR at confidence level
    const index = Math.floor(sorted.length * (1 - confidenceLevel));
    const varReturn = -sorted[Math.max(0, index)];

    return (varReturn * totalValue) || 0;
  }

  // Parametric VaR (assuming normal distribution)
  calculateParametricVaR(positions: PositionForVaR[], confidenceLevel: number): number {
    if (positions.length === 0) return 0;

    const minLength = Math.min(...positions.map(p => p.returns.length));
    if (minLength === 0) return 0;

    const totalValue = positions.reduce((s, p) => s + p.valueUSD, 0);
    if (totalValue === 0) return 0;

    // Calculate portfolio returns
    const portfolioReturns: number[] = [];
    for (let i = 0; i < minLength; i++) {
      let portfolioReturn = 0;
      for (const pos of positions) {
        const weight = pos.valueUSD / totalValue;
        portfolioReturn += weight * pos.returns[i];
      }
      portfolioReturns.push(portfolioReturn);
    }

    const mean = portfolioReturns.reduce((s, r) => s + r, 0) / portfolioReturns.length;
    const variance = portfolioReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / portfolioReturns.length;
    const stdDev = Math.sqrt(variance);

    // Z-score for confidence level
    const zScore = confidenceLevel === 0.99 ? 2.326 : confidenceLevel === 0.95 ? 1.645 : 1.645;

    return zScore * stdDev * totalValue;
  }

  // Conditional VaR (Expected Shortfall)
  calculateCVaR(positions: PositionForVaR[], confidenceLevel: number): number {
    if (positions.length === 0) return 0;

    const minLength = Math.min(...positions.map(p => p.returns.length));
    if (minLength === 0) return 0;

    const totalValue = positions.reduce((s, p) => s + p.valueUSD, 0);
    if (totalValue === 0) return 0;

    // Calculate portfolio returns
    const portfolioReturns: number[] = [];
    for (let i = 0; i < minLength; i++) {
      let portfolioReturn = 0;
      for (const pos of positions) {
        const weight = pos.valueUSD / totalValue;
        portfolioReturn += weight * pos.returns[i];
      }
      portfolioReturns.push(portfolioReturn);
    }

    const sorted = [...portfolioReturns].sort((a, b) => a - b);
    const cutoff = Math.floor(sorted.length * (1 - confidenceLevel));

    if (cutoff === 0) return (-sorted[0] * totalValue) || 0;

    // CVaR = average of the worst (1-confidence) returns
    const tailReturns = sorted.slice(0, Math.max(1, cutoff));
    const avgTailReturn = tailReturns.reduce((s, r) => s + r, 0) / tailReturns.length;

    return (-avgTailReturn * totalValue) || 0;
  }

  // Full calculation
  calculate(positions: PositionForVaR[]): VaRResult {
    const totalValue = positions.reduce((s, p) => s + p.valueUSD, 0);

    return {
      historicalVaR95: this.calculateHistoricalVaR(positions, 0.95),
      historicalVaR99: this.calculateHistoricalVaR(positions, 0.99),
      parametricVaR95: this.calculateParametricVaR(positions, 0.95),
      parametricVaR99: this.calculateParametricVaR(positions, 0.99),
      cVaR95: this.calculateCVaR(positions, 0.95),
      cVaR99: this.calculateCVaR(positions, 0.99),
      portfolioValue: totalValue,
      timestamp: Date.now(),
    };
  }
}
