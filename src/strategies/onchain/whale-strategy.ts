import axios from 'axios';
import { BaseStrategy } from '../base-strategy';
import { Candle, TradeSignal } from '../../utils/types';
import { sma, atr, obv, lastValid } from '../../data/indicators';
import { getLogger } from '../../utils/logger';

/**
 * Etherscan large-transfer response shape (simplified).
 */
interface EtherscanTransfer {
  from: string;
  to: string;
  value: string;
  timeStamp: string;
  hash: string;
}

interface EtherscanResponse {
  status: string;
  result: EtherscanTransfer[] | string;
}

/**
 * Cached whale activity data
 */
interface WhaleActivityCache {
  largeTransferCount: number;
  netFlow: number; // positive = inflow to exchanges, negative = outflow
  fetchedAt: number;
}

/** Cache TTL: 10 minutes */
const CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Whale Tracker Strategy
 *
 * Detects potential whale activity through two approaches:
 *
 * 1. On-chain (when Etherscan API key is available):
 *    Query large ERC-20 transfers and detect abnormal patterns.
 *
 * 2. Price/Volume proxy (always available, primary fallback):
 *    - Unusual volume spikes (volume > 3x SMA of volume)
 *    - Large price moves (> 2 ATR in one candle)
 *    - OBV divergence (price and OBV moving in different directions)
 *
 * These proxy indicators often coincide with large participant activity.
 */
export class WhaleStrategy extends BaseStrategy {
  name = 'whale_tracker';

  private logger = getLogger();

  /** Etherscan API key (read from environment) */
  private etherscanApiKey: string | undefined;

  /** Cached on-chain data */
  private whaleCache: WhaleActivityCache | null = null;

  /** Known exchange addresses (simplified set for heuristic classification) */
  private readonly knownExchangeAddresses = new Set([
    '0x28c6c06298d514db089934071355e5743bf21d60', // Binance 14
    '0x21a31ee1afc51d94c2efccaa2092ad1028285549', // Binance 15
    '0xdfd5293d8e347dfe59e90efd55b2956a1343963d', // Binance 16
    '0x56eddb7aa87536c09ccc2793473599fd21a8b17f', // Binance 17
    '0x2faf487a4414fe77e2327f0bf4ae2a264a776ad2', // FTX (historical)
    '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43', // Coinbase 10
    '0x503828976d22510aad0201ac7ec88293211d23da', // Coinbase 2
    '0x71660c4005ba85c37ccec55d0c4493e66fe775d3', // Coinbase 3
  ]);

  constructor() {
    super();
    this.etherscanApiKey = process.env.ETHERSCAN_API_KEY;
    if (this.etherscanApiKey) {
      this.logger.info('WhaleStrategy: Etherscan API key configured, on-chain analysis enabled');
    } else {
      this.logger.info('WhaleStrategy: no Etherscan API key, using price/volume proxy analysis');
    }
  }

  getMinCandlesRequired(): number {
    return 50;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    try {
      if (candles.length < this.getMinCandlesRequired()) {
        return this.createSignal('HOLD', 0, pair, currentPrice,
          'Whale: insufficient candle data');
      }

      // Always compute the price/volume proxy score
      const proxyResult = this.analyzeVolumeAndPrice(candles);

      // Attempt on-chain analysis if API key available
      let onchainScore = 0;
      let onchainAvailable = false;
      if (this.etherscanApiKey) {
        const cached = this.getCachedWhaleActivity();
        if (cached) {
          onchainScore = this.scoreWhaleActivity(cached);
          onchainAvailable = true;
        }
        // Trigger background refresh regardless
        this.fetchWhaleActivity();
      }

      // Combine scores
      let finalScore: number;
      if (onchainAvailable) {
        finalScore = proxyResult.score * 0.6 + onchainScore * 0.4;
      } else {
        finalScore = proxyResult.score;
      }

      const strength = Math.min(1, Math.abs(finalScore));

      this.logger.debug('Whale analysis', {
        pair,
        proxyScore: proxyResult.score.toFixed(3),
        onchainScore: onchainScore.toFixed(3),
        onchainAvailable,
        finalScore: finalScore.toFixed(3),
        volumeSpike: proxyResult.volumeSpike,
        priceSpike: proxyResult.priceSpike,
      });

      // Signal thresholds
      const THRESHOLD = 0.25;

      if (finalScore > THRESHOLD && strength > 0.15) {
        return this.createSignal('BUY', strength, pair, currentPrice,
          `Whale BUY: score=${finalScore.toFixed(3)}, ${proxyResult.reason}`,
          {
            finalScore,
            proxyScore: proxyResult.score,
            onchainScore,
            onchainAvailable,
            volumeSpike: proxyResult.volumeSpike,
            priceSpike: proxyResult.priceSpike,
            obvDivergence: proxyResult.obvDivergence,
          },
        );
      }

      if (finalScore < -THRESHOLD && strength > 0.15) {
        return this.createSignal('SELL', strength, pair, currentPrice,
          `Whale SELL: score=${finalScore.toFixed(3)}, ${proxyResult.reason}`,
          {
            finalScore,
            proxyScore: proxyResult.score,
            onchainScore,
            onchainAvailable,
            volumeSpike: proxyResult.volumeSpike,
            priceSpike: proxyResult.priceSpike,
            obvDivergence: proxyResult.obvDivergence,
          },
        );
      }

      return this.createSignal('HOLD', 0, pair, currentPrice,
        `Whale HOLD: score=${finalScore.toFixed(3)}, no significant whale activity detected`,
        { finalScore, proxyScore: proxyResult.score, onchainScore, onchainAvailable },
      );
    } catch (error) {
      this.logger.error('WhaleStrategy.analyze error', { error: (error as Error).message, pair });
      return this.createSignal('HOLD', 0, pair, currentPrice,
        `Whale: analysis error - ${(error as Error).message}`);
    }
  }

  // ----------------------------------------------------------------
  // Price/Volume Proxy Analysis
  // ----------------------------------------------------------------

  private analyzeVolumeAndPrice(candles: Candle[]): {
    score: number;
    volumeSpike: boolean;
    priceSpike: boolean;
    obvDivergence: string | null;
    reason: string;
  } {
    const len = candles.length;
    const closes = candles.map(c => c.close);
    const volumes = candles.map(c => c.volume);
    const latestCandle = candles[len - 1];

    // --- Volume spike detection ---
    const volumeSma20 = sma(volumes, 20);
    const latestVolSma = lastValid(volumeSma20);
    const currentVolume = latestCandle.volume;
    const volumeRatio = (latestVolSma > 0) ? currentVolume / latestVolSma : 1;
    const volumeSpike = volumeRatio > 3.0;

    // --- Price spike detection (> 2 ATR) ---
    const atrValues = atr(candles, 14);
    const latestATR = lastValid(atrValues);
    const candleRange = Math.abs(latestCandle.close - latestCandle.open);
    const priceSpike = (latestATR > 0) ? candleRange > 2 * latestATR : false;

    // --- OBV divergence ---
    const obvValues = obv(candles);
    const obvDivergence = this.detectOBVDivergence(closes, obvValues);

    // --- Direction from the spike ---
    const priceDirection = latestCandle.close >= latestCandle.open ? 1 : -1;

    // Score construction
    let score = 0;
    const reasons: string[] = [];

    if (volumeSpike) {
      // Volume spike: direction determined by candle color
      const volScore = Math.min(1, (volumeRatio - 3) / 5 + 0.3) * priceDirection;
      score += volScore * 0.45;
      reasons.push(`volume spike ${volumeRatio.toFixed(1)}x SMA`);
    }

    if (priceSpike) {
      // Large candle: strong directional move
      const atrMultiple = latestATR > 0 ? candleRange / latestATR : 0;
      const priceScore = Math.min(1, (atrMultiple - 2) / 3 + 0.3) * priceDirection;
      score += priceScore * 0.35;
      reasons.push(`price spike ${atrMultiple.toFixed(1)}x ATR`);
    }

    if (obvDivergence) {
      // OBV divergence adds a confirming or contradicting signal
      const divScore = obvDivergence === 'bullish' ? 0.3 : -0.3;
      score += divScore * 0.20;
      reasons.push(`OBV ${obvDivergence} divergence`);
    }

    // If neither spike is present, check for accumulation/distribution patterns
    if (!volumeSpike && !priceSpike) {
      const accumScore = this.detectAccumulation(candles);
      score += accumScore * 0.3;
      if (Math.abs(accumScore) > 0.1) {
        reasons.push(accumScore > 0 ? 'accumulation pattern' : 'distribution pattern');
      }
    }

    return {
      score: Math.max(-1, Math.min(1, score)),
      volumeSpike,
      priceSpike,
      obvDivergence,
      reason: reasons.length > 0 ? reasons.join(', ') : 'no notable activity',
    };
  }

  /**
   * Detect OBV divergence: price making new highs/lows while OBV does not.
   */
  private detectOBVDivergence(closes: number[], obvValues: number[]): string | null {
    const lookback = 20;
    if (closes.length < lookback || obvValues.length < lookback) return null;

    const recentCloses = closes.slice(-lookback);
    const recentOBV = obvValues.slice(-lookback);
    const halfLen = Math.floor(lookback / 2);

    const firstHalfMaxPrice = Math.max(...recentCloses.slice(0, halfLen));
    const secondHalfMaxPrice = Math.max(...recentCloses.slice(halfLen));
    const firstHalfMaxOBV = Math.max(...recentOBV.slice(0, halfLen));
    const secondHalfMaxOBV = Math.max(...recentOBV.slice(halfLen));

    // Bearish: price higher highs, OBV lower highs
    if (secondHalfMaxPrice > firstHalfMaxPrice && secondHalfMaxOBV < firstHalfMaxOBV) {
      return 'bearish';
    }

    const firstHalfMinPrice = Math.min(...recentCloses.slice(0, halfLen));
    const secondHalfMinPrice = Math.min(...recentCloses.slice(halfLen));
    const firstHalfMinOBV = Math.min(...recentOBV.slice(0, halfLen));
    const secondHalfMinOBV = Math.min(...recentOBV.slice(halfLen));

    // Bullish: price lower lows, OBV higher lows
    if (secondHalfMinPrice < firstHalfMinPrice && secondHalfMinOBV > firstHalfMinOBV) {
      return 'bullish';
    }

    return null;
  }

  /**
   * Detect accumulation or distribution by looking at the relationship
   * between volume and price movement over recent candles.
   * Accumulation: prices stable/slightly down but volume increasing (buying pressure).
   * Distribution: prices stable/slightly up but volume increasing (selling pressure).
   */
  private detectAccumulation(candles: Candle[]): number {
    const lookback = 10;
    if (candles.length < lookback) return 0;

    const recent = candles.slice(-lookback);
    let upVol = 0;
    let downVol = 0;

    for (const c of recent) {
      if (c.close >= c.open) {
        upVol += c.volume;
      } else {
        downVol += c.volume;
      }
    }

    const totalVol = upVol + downVol;
    if (totalVol === 0) return 0;

    // Returns [-1, 1]: positive = accumulation (more buying volume), negative = distribution
    return (upVol - downVol) / totalVol;
  }

  // ----------------------------------------------------------------
  // On-Chain (Etherscan) Analysis
  // ----------------------------------------------------------------

  /**
   * Return cached whale activity if still fresh.
   */
  private getCachedWhaleActivity(): WhaleActivityCache | null {
    if (this.whaleCache && (Date.now() - this.whaleCache.fetchedAt) < CACHE_TTL_MS) {
      return this.whaleCache;
    }
    return null;
  }

  /**
   * Fire-and-forget fetch of recent large ETH transfers via Etherscan.
   */
  private fetchWhaleActivity(): void {
    if (!this.etherscanApiKey) return;

    const url = 'https://api.etherscan.io/api';
    const params = {
      module: 'account',
      action: 'txlist',
      // Query a known high-activity address (Binance hot wallet) as a proxy
      address: '0x28c6c06298d514db089934071355e5743bf21d60',
      startblock: 0,
      endblock: 99999999,
      page: 1,
      offset: 50, // last 50 transactions
      sort: 'desc',
      apikey: this.etherscanApiKey,
    };

    axios
      .get<EtherscanResponse>(url, { params, timeout: 8000 })
      .then(response => {
        if (response.data.status === '1' && Array.isArray(response.data.result)) {
          const transfers = response.data.result as EtherscanTransfer[];
          const analysis = this.analyzeTransfers(transfers);

          this.whaleCache = {
            ...analysis,
            fetchedAt: Date.now(),
          };

          this.logger.info('Whale: on-chain data updated', {
            transfers: transfers.length,
            largeCount: analysis.largeTransferCount,
            netFlow: analysis.netFlow.toFixed(4),
          });
        }
      })
      .catch(err => {
        this.logger.warn('Whale: Etherscan API request failed', {
          error: (err as Error).message,
        });
      });
  }

  /**
   * Analyze Etherscan transfers for whale patterns.
   */
  private analyzeTransfers(transfers: EtherscanTransfer[]): {
    largeTransferCount: number;
    netFlow: number;
  } {
    const LARGE_THRESHOLD = 100e18; // 100 ETH in wei
    let largeCount = 0;
    let netFlow = 0; // positive = into exchanges, negative = out of exchanges

    for (const tx of transfers) {
      const value = parseFloat(tx.value);
      if (isNaN(value)) continue;

      const isLarge = value >= LARGE_THRESHOLD;
      if (isLarge) largeCount++;

      const fromIsExchange = this.knownExchangeAddresses.has(tx.from.toLowerCase());
      const toIsExchange = this.knownExchangeAddresses.has(tx.to.toLowerCase());

      if (toIsExchange && !fromIsExchange) {
        // Deposit to exchange -> potential selling pressure
        netFlow += value / 1e18;
      } else if (fromIsExchange && !toIsExchange) {
        // Withdrawal from exchange -> potential accumulation
        netFlow -= value / 1e18;
      }
    }

    return { largeTransferCount: largeCount, netFlow };
  }

  /**
   * Convert whale activity cache into a directional score.
   * Positive = bullish (whales withdrawing = accumulating).
   * Negative = bearish (whales depositing = preparing to sell).
   */
  private scoreWhaleActivity(activity: WhaleActivityCache): number {
    let score = 0;

    // Net flow: negative = outflow from exchanges = bullish
    if (activity.netFlow !== 0) {
      score = -Math.tanh(activity.netFlow / 500) * 0.7;
    }

    // Large transfer count: more activity = stronger signal
    const activityMultiplier = Math.min(1, activity.largeTransferCount / 10);
    score *= (0.5 + activityMultiplier * 0.5);

    return Math.max(-1, Math.min(1, score));
  }
}
