import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { getConfig, TradingPairConfig } from '../config';
import { IDexAdapter, ERC20_ABI } from './dex-interface';
import { UniswapV2Adapter } from './uniswap-v2';
import { UniswapV3Adapter } from './uniswap-v3';
import { CandleCollector } from '../data/candle-collector';
import { WsPriceStream } from './ws-price-stream';
import { createBinanceWsStream } from './binance-ws-stream';

// Known token approximate prices (for offline simulation mode)
const KNOWN_PRICES: Record<string, number> = {
  'WETH/USDC': 2050,
  'WETH/USDT': 2050,
  'WBNB/USDT': 310,
  'WBTC/USDC': 67000,
  'WBTC/USDT': 67000,
  'WMATIC/USDT': 0.55,
};

// Maximum polling backoff delay on consecutive failures (5 minutes)
const MAX_BACKOFF_DELAY = 300000;
// Base polling backoff delay (10 seconds)
const BASE_BACKOFF_DELAY = 10000;

// CEX/Binance dex identifiers that should use WebSocket streams
const BINANCE_DEX_NAMES = new Set(['binance', 'binance_spot']);

export interface PairFeedStatus {
  source: 'ws' | 'polling' | 'simulation';
  connected: boolean;
  lastUpdate: number;
}

/**
 * Price data service - manages real-time prices for all trading pairs.
 * Supports WebSocket streams for CEX pairs (e.g., Binance) and polling for DEX pairs.
 * When RPC is unavailable, falls back to simulation mode (global or per-pair).
 * Fetch failures use temporary exponential backoff, never permanently degrade.
 */
export class PriceFeed {
  private adapters: Map<string, IDexAdapter> = new Map();
  private providers: Map<string, ethers.Provider> = new Map();
  private prices: Map<string, number> = new Map();
  private candleCollector: CandleCollector;
  private priceIntervals: Map<string, NodeJS.Timeout> = new Map();
  private logger = getLogger();
  private isRunning = false;
  private simulationMode = false;
  // Per-pair simulation tracking: pairs that start in simulation due to missing provider
  private pairSimulation: Set<string> = new Set();
  // Per-pair fetch failure count for exponential backoff
  private fetchFailures: Map<string, number> = new Map();
  // Per-pair current polling delay (ms), increases on failure, resets on success
  private pairPollingDelay: Map<string, number> = new Map();
  // Per-pair last update timestamp
  private pairLastUpdate: Map<string, number> = new Map();
  // WebSocket streams for pairs that use WS (e.g., Binance CEX)
  private wsStreams: Map<string, WsPriceStream> = new Map();
  // Track which pairs use WS
  private wsPairs: Set<string> = new Set();

  constructor(candleCollector: CandleCollector) {
    this.candleCollector = candleCollector;
  }

  async initialize(): Promise<void> {
    const config = getConfig();
    const privateKey = process.env.PRIVATE_KEY;
    let connectedNetworks = 0;

    for (const [name, netConfig] of Object.entries(config.networks)) {
      if (!netConfig.enabled) continue;

      if (!netConfig.rpcUrl) {
        this.logger.warn(`Network ${name} is enabled but has no RPC URL configured. Skipping.`);
        continue;
      }

      let provider: ethers.JsonRpcProvider | null = null;
      try {
        const network = ethers.Network.from(netConfig.chainId);
        provider = new ethers.JsonRpcProvider(netConfig.rpcUrl, network, {
          staticNetwork: network,
        });
        // 5s timeout connection test
        const blockPromise = provider.getBlockNumber();
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('RPC connection timeout (5s)')), 5000)
        );
        const blockNumber = await Promise.race([blockPromise, timeoutPromise]);

        // Secondary validation: send an eth_call to confirm data is reachable
        const balancePromise = provider.getBalance('0x0000000000000000000000000000000000000001');
        const balanceTimeout = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('RPC validation timeout (5s)')), 5000)
        );
        await Promise.race([balancePromise, balanceTimeout]);

        this.providers.set(name, provider);
        connectedNetworks++;
        this.logger.info(`Connected to ${name} (chainId: ${netConfig.chainId}, block: ${blockNumber})`);

        if (privateKey && config.mode === 'live') {
          const signer = new ethers.Wallet(privateKey, provider);
          const address = await signer.getAddress();
          const balance = await provider.getBalance(address);
          this.logger.info(`Wallet ${address} on ${name}: ${ethers.formatEther(balance)} ${netConfig.nativeCurrency}`);
        }
      } catch (err) {
        this.logger.warn(`Failed to connect to ${name}: ${(err as Error).message}`);
        if (provider) {
          try { provider.destroy(); } catch { /* ignore */ }
        }
      }
    }

    // If no RPC connections and not live mode, enable global simulation
    if (connectedNetworks === 0 && config.mode !== 'live') {
      this.simulationMode = true;
      this.logger.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      this.logger.warn('  No RPC connections available. Entering SIMULATION mode.');
      this.logger.warn('  Prices will be generated locally for demonstration.');
      this.logger.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    } else if (config.mode !== 'live') {
      for (const pair of config.tradingPairs) {
        if (!pair.enabled) continue;

        // Check if this pair should use WebSocket (Binance CEX)
        if (BINANCE_DEX_NAMES.has(pair.dex)) {
          this.initWsStream(pair);
          continue;
        }

        const provider = this.providers.get(pair.network);
        if (!provider) {
          this.pairSimulation.add(pair.name);
          this.logger.warn(`No provider for network ${pair.network}, ${pair.name} will use SIMULATION`);
          continue;
        }
        await this.initPairAdapter(pair);
      }
    } else {
      // Live mode: normal initialization
      for (const pair of config.tradingPairs) {
        if (!pair.enabled) continue;

        // Check if this pair should use WebSocket (Binance CEX)
        if (BINANCE_DEX_NAMES.has(pair.dex)) {
          this.initWsStream(pair);
          continue;
        }

        await this.initPairAdapter(pair);
      }
    }

    const wsCount = this.wsPairs.size;
    this.logger.info(
      `PriceFeed initialized: ${this.simulationMode ? 'SIMULATION' : this.adapters.size + ' adapters'
      }${wsCount > 0 ? `, ${wsCount} WS streams` : ''
      }${this.pairSimulation.size > 0 ? `, ${this.pairSimulation.size} simulated pairs` : ''}`
    );
  }

  /**
   * Initialize a WebSocket stream for a Binance CEX pair.
   */
  private initWsStream(pair: TradingPairConfig): void {
    // Group pairs by exchange for a single WS connection.
    // For simplicity, each pair gets its own stream (Binance supports multi-stream URLs anyway).
    const stream = createBinanceWsStream([pair.name]);
    this.wsStreams.set(pair.name, stream);
    this.wsPairs.add(pair.name);

    stream.on('price', (data: { pair: string; price: number; volume?: number; timestamp: number }) => {
      this.prices.set(data.pair, data.price);
      this.pairLastUpdate.set(data.pair, Date.now());
      this.candleCollector.onPrice(data.pair, data.price, data.volume ?? 0);
      this.logger.debug(`[WS] ${data.pair}: $${data.price.toFixed(6)}`);
    });

    stream.on('connected', () => {
      this.logger.info(`WebSocket connected for ${pair.name}`);
    });

    stream.on('disconnected', () => {
      this.logger.warn(`WebSocket disconnected for ${pair.name}, will reconnect`);
    });

    stream.on('error', (err: Error) => {
      this.logger.warn(`WebSocket error for ${pair.name}: ${err.message}`);
    });

    this.logger.info(`WebSocket stream initialized for ${pair.name} via ${pair.dex}`);
  }

  private async initPairAdapter(pair: TradingPairConfig): Promise<void> {
    const provider = this.providers.get(pair.network);
    if (!provider) {
      this.logger.warn(`No provider for network ${pair.network}, skipping ${pair.name}`);
      return;
    }

    const privateKey = process.env.PRIVATE_KEY;
    let signer: ethers.Wallet;
    if (privateKey) {
      signer = new ethers.Wallet(privateKey, provider);
    } else {
      signer = ethers.Wallet.createRandom().connect(provider) as unknown as ethers.Wallet;
    }

    try {
      let adapter: IDexAdapter;
      if (pair.dex === 'uniswap_v3') {
        adapter = new UniswapV3Adapter(pair.network, provider, signer, undefined, undefined, pair.poolFee || 3000);
      } else {
        adapter = new UniswapV2Adapter(pair.network, provider, signer, pair.routerAddress, pair.dex);
      }
      this.adapters.set(pair.name, adapter);
      this.logger.info(`DEX adapter created for ${pair.name} via ${pair.dex}`);
    } catch (err) {
      this.logger.error(`Failed to create adapter for ${pair.name}: ${err}`);
    }
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    const config = getConfig();
    const baseInterval = config.dataCollection.priceCheckInterval * 1000;

    // Start WebSocket streams
    for (const [pairName, stream] of this.wsStreams) {
      stream.connect();
      this.logger.info(`WebSocket stream started for ${pairName}`);
    }

    // Start polling for non-WS pairs
    for (const pair of config.tradingPairs) {
      if (!pair.enabled) continue;

      // Skip WS pairs - they are handled by the stream above
      if (this.wsPairs.has(pair.name)) continue;

      this.pairPollingDelay.set(pair.name, baseInterval);
      this.startPollingPair(pair, baseInterval);

      // Immediately fetch/generate the first price
      if (this.shouldSimulate(pair.name)) {
        this.generateSimulatedPrice(pair);
      } else {
        this.fetchPrice(pair).catch(() => {});
      }
    }

    this.logger.info(`Price feed started, polling every ${config.dataCollection.priceCheckInterval}s${this.simulationMode ? ' (simulation)' : ''}, ${this.wsPairs.size} WS streams`);
  }

  /**
   * Start polling for a single pair with dynamic interval support.
   * On failure, the interval increases via exponential backoff.
   * On success, it resets to the base interval.
   */
  private startPollingPair(pair: TradingPairConfig, interval: number): void {
    // Clear any existing timer for this pair
    const existingTimer = this.priceIntervals.get(pair.name);
    if (existingTimer) {
      clearInterval(existingTimer);
    }

    const timer = setInterval(async () => {
      if (this.shouldSimulate(pair.name)) {
        this.generateSimulatedPrice(pair);
      } else {
        await this.fetchPrice(pair);
      }
    }, interval);

    this.priceIntervals.set(pair.name, timer);
  }

  /** Check if a trading pair should use simulation mode */
  private shouldSimulate(pairName: string): boolean {
    return this.simulationMode || this.pairSimulation.has(pairName);
  }

  stop(): void {
    this.isRunning = false;

    // Stop polling timers
    for (const [, timer] of this.priceIntervals) {
      clearInterval(timer);
    }
    this.priceIntervals.clear();

    // Disconnect WebSocket streams
    for (const [pairName, stream] of this.wsStreams) {
      stream.disconnect();
      this.logger.info(`WebSocket stream stopped for ${pairName}`);
    }

    this.candleCollector.flushAll();
    this.logger.info('Price feed stopped');
  }

  /**
   * Fetch real price from DEX. On failure, apply temporary exponential backoff.
   * Never permanently degrades to simulation - always keeps retrying.
   */
  private async fetchPrice(pair: TradingPairConfig): Promise<void> {
    const adapter = this.adapters.get(pair.name);
    if (!adapter) {
      // No adapter available - use simulation for this tick but don't permanently degrade
      this.generateSimulatedPrice(pair);
      return;
    }

    try {
      const pricePromise = adapter.getPrice(pair.tokenA, pair.tokenB, pair.decimalsA, pair.decimalsB);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Price fetch timeout (10s)')), 10000)
      );
      const price = await Promise.race([pricePromise, timeoutPromise]);

      this.prices.set(pair.name, price);
      this.pairLastUpdate.set(pair.name, Date.now());
      this.candleCollector.onPrice(pair.name, price);
      this.fetchFailures.set(pair.name, 0);
      this.logger.debug(`${pair.name}: $${price.toFixed(6)}`);

      // On success, reset polling delay back to normal
      const config = getConfig();
      const baseInterval = config.dataCollection.priceCheckInterval * 1000;
      const currentDelay = this.pairPollingDelay.get(pair.name) || baseInterval;
      if (currentDelay !== baseInterval) {
        this.pairPollingDelay.set(pair.name, baseInterval);
        this.startPollingPair(pair, baseInterval);
        this.logger.info(`${pair.name}: polling delay reset to ${baseInterval}ms after successful fetch`);
      }
    } catch (err) {
      const failures = (this.fetchFailures.get(pair.name) || 0) + 1;
      this.fetchFailures.set(pair.name, failures);

      // Exponential backoff: 10s, 20s, 40s, 80s, 160s, max 300s (5 min)
      const newDelay = Math.min(BASE_BACKOFF_DELAY * Math.pow(2, failures - 1), MAX_BACKOFF_DELAY);
      const currentDelay = this.pairPollingDelay.get(pair.name) || 0;

      this.logger.warn(
        `Price fetch failed for ${pair.name} (failures: ${failures}): ${(err as Error).message}`
      );

      if (newDelay !== currentDelay && this.isRunning) {
        this.pairPollingDelay.set(pair.name, newDelay);
        this.startPollingPair(pair, newDelay);
        this.logger.info(`${pair.name}: polling delay increased to ${newDelay}ms due to failures`);
      }
    }
  }

  /**
   * Simulated price generation (random walk + mean reversion)
   */
  private generateSimulatedPrice(pair: TradingPairConfig): void {
    const basePrice = KNOWN_PRICES[pair.name] || 100;
    const current = this.prices.get(pair.name) || basePrice;

    const volatility = 0.003;
    const meanReversion = 0.001;
    const random = (Math.random() - 0.5) * 2 * volatility;
    const reversion = (basePrice - current) / basePrice * meanReversion;
    const change = random + reversion;

    const newPrice = current * (1 + change);
    this.prices.set(pair.name, newPrice);
    this.pairLastUpdate.set(pair.name, Date.now());
    this.candleCollector.onPrice(pair.name, newPrice, Math.random() * 100);

    this.logger.debug(`[SIM] ${pair.name}: $${newPrice.toFixed(4)}`);
  }

  getPrice(pair: string): number | null {
    return this.prices.get(pair) ?? null;
  }

  getAllPrices(): Map<string, number> {
    return new Map(this.prices);
  }

  getAdapter(pair: string): IDexAdapter | null {
    return this.adapters.get(pair) ?? null;
  }

  getProvider(network: string): ethers.Provider | null {
    return this.providers.get(network) ?? null;
  }

  isSimulation(): boolean {
    return this.simulationMode;
  }

  /** Check if a specific pair is in simulation mode */
  isPairSimulated(pair: string): boolean {
    return this.shouldSimulate(pair);
  }

  /**
   * Get per-pair connection status for monitoring and diagnostics.
   */
  getPriceFeedStatus(): Map<string, PairFeedStatus> {
    const result = new Map<string, PairFeedStatus>();
    const config = getConfig();

    for (const pair of config.tradingPairs) {
      if (!pair.enabled) continue;

      if (this.wsPairs.has(pair.name)) {
        const stream = this.wsStreams.get(pair.name);
        const status = stream?.getStatus();
        result.set(pair.name, {
          source: 'ws',
          connected: status?.connected ?? false,
          lastUpdate: this.pairLastUpdate.get(pair.name) || 0,
        });
      } else if (this.shouldSimulate(pair.name)) {
        result.set(pair.name, {
          source: 'simulation',
          connected: true,
          lastUpdate: this.pairLastUpdate.get(pair.name) || 0,
        });
      } else {
        result.set(pair.name, {
          source: 'polling',
          connected: this.adapters.has(pair.name),
          lastUpdate: this.pairLastUpdate.get(pair.name) || 0,
        });
      }
    }

    return result;
  }

  async getBalances(network: string): Promise<Map<string, { balance: bigint; decimals: number; symbol: string }>> {
    const result = new Map();
    const provider = this.providers.get(network);
    const privateKey = process.env.PRIVATE_KEY;
    if (!provider || !privateKey) return result;

    const wallet = new ethers.Wallet(privateKey, provider);
    const address = await wallet.getAddress();

    const nativeBalance = await provider.getBalance(address);
    const config = getConfig();
    const netConfig = config.networks[network];
    result.set('NATIVE', {
      balance: nativeBalance,
      decimals: 18,
      symbol: netConfig?.nativeCurrency || 'ETH',
    });

    for (const pair of config.tradingPairs) {
      if (pair.network !== network || !pair.enabled) continue;
      for (const [token, decimals] of [[pair.tokenA, pair.decimalsA], [pair.tokenB, pair.decimalsB]] as [string, number][]) {
        if (result.has(token)) continue;
        try {
          const contract = new ethers.Contract(token, ERC20_ABI, provider);
          const [balance, symbol] = await Promise.all([contract.balanceOf(address), contract.symbol()]);
          result.set(token, { balance, decimals, symbol });
        } catch { /* ignore */ }
      }
    }

    return result;
  }

  simulateSwapPrice(pair: string, side: 'BUY' | 'SELL', _amount: number): number | null {
    const price = this.prices.get(pair);
    if (!price) return null;

    const slippage = (0.001 + Math.random() * 0.004);
    return side === 'BUY' ? price * (1 + slippage) : price * (1 - slippage);
  }
}
