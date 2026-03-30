import { ethers } from 'ethers';
import { getLogger } from '../utils/logger';
import { getConfig, TradingPairConfig } from '../config';
import { IDexAdapter, ERC20_ABI } from './dex-interface';
import { UniswapV2Adapter } from './uniswap-v2';
import { UniswapV3Adapter } from './uniswap-v3';
import { CandleCollector } from '../data/candle-collector';

// 已知代币的近似价格（用于离线模拟模式）
const KNOWN_PRICES: Record<string, number> = {
  'WETH/USDC': 2050,
  'WETH/USDT': 2050,
  'WBNB/USDT': 310,
  'WBTC/USDC': 67000,
  'WBTC/USDT': 67000,
  'WMATIC/USDT': 0.55,
};

// 连续获取失败多少次后自动切换到模拟模式
const MAX_FETCH_FAILURES = 3;

/**
 * 价格数据服务 - 管理所有交易对的实时价格
 * 当 RPC 不可用时自动切换为模拟价格模式（支持全局和逐对切换）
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
  // 逐对模拟追踪：某个 pair 的 DEX 报价连续失败后自动降级为模拟
  private pairSimulation: Set<string> = new Set();
  private fetchFailures: Map<string, number> = new Map();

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
        // 使用明确的 chainId 构造 Network，完全跳过 detectNetwork
        const network = ethers.Network.from(netConfig.chainId);
        provider = new ethers.JsonRpcProvider(netConfig.rpcUrl, network, {
          staticNetwork: network,
        });
        // 5 秒超时测试连接：获取 block + eth_call 以确认真正可用
        const blockPromise = provider.getBlockNumber();
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('RPC connection timeout (5s)')), 5000)
        );
        const blockNumber = await Promise.race([blockPromise, timeoutPromise]);

        // 二次验证：真正发送一个 eth_call 确认数据可达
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
        // 销毁失败的 provider，阻止 ethers.js 内部重试循环
        if (provider) {
          try { provider.destroy(); } catch { /* ignore */ }
        }
      }
    }

    // 如果没有任何 RPC 连接成功，且不是 live 模式，启用全局模拟
    if (connectedNetworks === 0 && config.mode !== 'live') {
      this.simulationMode = true;
      this.logger.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      this.logger.warn('  No RPC connections available. Entering SIMULATION mode.');
      this.logger.warn('  Prices will be generated locally for demonstration.');
      this.logger.warn('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    } else if (config.mode !== 'live') {
      // 尝试初始化 DEX 适配器；无 provider 的 pair 直接降级为模拟
      for (const pair of config.tradingPairs) {
        if (!pair.enabled) continue;
        const provider = this.providers.get(pair.network);
        if (!provider) {
          this.pairSimulation.add(pair.name);
          this.logger.warn(`No provider for network ${pair.network}, ${pair.name} will use SIMULATION`);
          continue;
        }
        await this.initPairAdapter(pair);
      }
    } else {
      // Live 模式：正常初始化
      for (const pair of config.tradingPairs) {
        if (!pair.enabled) continue;
        await this.initPairAdapter(pair);
      }
    }

    this.logger.info(`PriceFeed initialized: ${this.simulationMode ? 'SIMULATION' : this.adapters.size + ' adapters' + (this.pairSimulation.size > 0 ? `, ${this.pairSimulation.size} simulated pairs` : '')}`);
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
    const interval = config.dataCollection.priceCheckInterval * 1000;

    for (const pair of config.tradingPairs) {
      if (!pair.enabled) continue;

      const timer = setInterval(async () => {
        if (this.shouldSimulate(pair.name)) {
          this.generateSimulatedPrice(pair);
        } else {
          await this.fetchPrice(pair);
        }
      }, interval);

      this.priceIntervals.set(pair.name, timer);

      // 立即获取/生成首个价格
      if (this.shouldSimulate(pair.name)) {
        this.generateSimulatedPrice(pair);
      } else {
        this.fetchPrice(pair).catch(() => {});
      }
    }

    this.logger.info(`Price feed started, checking every ${config.dataCollection.priceCheckInterval}s${this.simulationMode ? ' (simulation)' : ''}`);
  }

  /** 判断某个交易对是否应使用模拟模式 */
  private shouldSimulate(pairName: string): boolean {
    return this.simulationMode || this.pairSimulation.has(pairName);
  }

  stop(): void {
    this.isRunning = false;
    for (const [, timer] of this.priceIntervals) {
      clearInterval(timer);
    }
    this.priceIntervals.clear();
    this.candleCollector.flushAll();
    this.logger.info('Price feed stopped');
  }

  /**
   * 从 DEX 获取真实价格，连续失败N次后自动降级为模拟
   */
  private async fetchPrice(pair: TradingPairConfig): Promise<void> {
    const adapter = this.adapters.get(pair.name);
    if (!adapter) {
      this.degradeToSimulation(pair);
      return;
    }

    try {
      const pricePromise = adapter.getPrice(pair.tokenA, pair.tokenB, pair.decimalsA, pair.decimalsB);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Price fetch timeout (10s)')), 10000)
      );
      const price = await Promise.race([pricePromise, timeoutPromise]);

      this.prices.set(pair.name, price);
      this.candleCollector.onPrice(pair.name, price);
      this.fetchFailures.set(pair.name, 0); // 成功则重置计数
      this.logger.debug(`${pair.name}: $${price.toFixed(6)}`);
    } catch (err) {
      const failures = (this.fetchFailures.get(pair.name) || 0) + 1;
      this.fetchFailures.set(pair.name, failures);

      if (failures >= MAX_FETCH_FAILURES) {
        this.degradeToSimulation(pair);
      } else {
        this.logger.warn(`Price fetch failed for ${pair.name} (${failures}/${MAX_FETCH_FAILURES}): ${(err as Error).message}`);
      }
    }
  }

  /** 将某个 pair 降级为模拟模式，清理相关适配器 */
  private degradeToSimulation(pair: TradingPairConfig): void {
    if (this.pairSimulation.has(pair.name)) return;
    this.pairSimulation.add(pair.name);
    this.adapters.delete(pair.name); // 移除适配器防止后续 RPC 调用
    this.logger.warn(`${pair.name} degraded to SIMULATION mode after repeated fetch failures`);

    // 检查该网络是否还有活跃的非模拟 pair，如果没有则销毁 provider
    const config = getConfig();
    const hasActivePair = config.tradingPairs.some(
      p => p.enabled && p.network === pair.network && !this.pairSimulation.has(p.name)
    );
    if (!hasActivePair && this.providers.has(pair.network)) {
      try {
        (this.providers.get(pair.network) as any)?.destroy?.();
      } catch { /* ignore */ }
      this.providers.delete(pair.network);
      this.logger.info(`Provider for ${pair.network} destroyed (no active pairs)`);
    }

    // 立即生成一个模拟价格
    this.generateSimulatedPrice(pair);
  }

  /**
   * 模拟价格生成（基于随机游走 + 均值回归）
   */
  private generateSimulatedPrice(pair: TradingPairConfig): void {
    const basePrice = KNOWN_PRICES[pair.name] || 100;
    const current = this.prices.get(pair.name) || basePrice;

    // 随机游走: ±0.3% 范围波动，带微弱均值回归
    const volatility = 0.003;
    const meanReversion = 0.001;
    const random = (Math.random() - 0.5) * 2 * volatility;
    const reversion = (basePrice - current) / basePrice * meanReversion;
    const change = random + reversion;

    const newPrice = current * (1 + change);
    this.prices.set(pair.name, newPrice);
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

  /** 某个 pair 是否处于模拟模式 */
  isPairSimulated(pair: string): boolean {
    return this.shouldSimulate(pair);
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
