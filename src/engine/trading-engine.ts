import { getLogger } from '../utils/logger';
import { getConfig, TradingPairConfig } from '../config';
import { TradeSignal, OrderRequest, Position, Candle } from '../utils/types';
import { BaseStrategy } from '../strategies/base-strategy';
import { MACrossoverStrategy } from '../strategies/ma-crossover';
import { RSIStrategy } from '../strategies/rsi-strategy';
import { MACDStrategy } from '../strategies/macd-strategy';
import { BollingerStrategy } from '../strategies/bollinger-strategy';
import { GridStrategy } from '../strategies/grid-strategy';
import { CombinedStrategy } from '../strategies/combined-strategy';
import { PriceFeed } from '../dex/price-feed';
import { CandleCollector } from '../data/candle-collector';
import { OrderManager } from './order-manager';
import { RiskManager } from './risk-manager';
import { PortfolioManager } from '../portfolio/portfolio-manager';
import { Notifier } from '../notifications/notifier';
import { getCandles, getOpenPositions, insertSignal, insertSnapshot, upsertPosition } from '../data/database';
import { EventBus } from '../core/event-bus';
import { Events } from '../core/events';
import { StrategyRegistry } from '../strategies/registry';
import type { IDatabase } from '../data/db/interface';
import type { AdaptiveThrottle } from './adaptive-throttle';
import type { DegradedModeManager } from './degraded-mode';
import type { StateCheckpoint, CheckpointData } from '../process/state-checkpoint';
import type { Heartbeat } from '../process/heartbeat';

export interface TradingEngineDeps {
  eventBus?: EventBus;
  strategyRegistry?: StrategyRegistry;
  db?: IDatabase;
  adaptiveThrottle?: AdaptiveThrottle;
  degradedMode?: DegradedModeManager;
  stateCheckpoint?: StateCheckpoint;
  heartbeat?: Heartbeat;
}

/**
 * 交易引擎核心 - 协调策略、价格、订单、风控等所有组件
 */
export class TradingEngine {
  private priceFeed: PriceFeed;
  private candleCollector: CandleCollector;
  private orderManager: OrderManager;
  private riskManager: RiskManager;
  private portfolioManager: PortfolioManager;
  private notifier: Notifier;
  private strategies: Map<string, BaseStrategy> = new Map();
  private logger = getLogger();
  private isRunning = false;
  private mainLoopTimer: NodeJS.Timeout | null = null;
  private positionCheckTimer: NodeJS.Timeout | null = null;
  private snapshotTimer: NodeJS.Timeout | null = null;

  // 互斥锁：防止 setInterval 并发执行
  private mainLoopRunning = false;
  private positionCheckRunning = false;

  // 状态
  private lastSignals: Map<string, TradeSignal> = new Map();
  private startTime: number = 0;

  // v2 modules (optional, backward-compatible)
  private eventBus?: EventBus;
  private strategyRegistry?: StrategyRegistry;

  // v5 modules (optional, backward-compatible)
  private adaptiveThrottle?: AdaptiveThrottle;
  private degradedMode?: DegradedModeManager;
  private stateCheckpoint?: StateCheckpoint;
  private heartbeat?: Heartbeat;

  constructor(deps?: TradingEngineDeps) {
    this.eventBus = deps?.eventBus;
    this.strategyRegistry = deps?.strategyRegistry;
    this.adaptiveThrottle = deps?.adaptiveThrottle;
    this.degradedMode = deps?.degradedMode;
    this.stateCheckpoint = deps?.stateCheckpoint;
    this.heartbeat = deps?.heartbeat;

    this.candleCollector = new CandleCollector();
    this.priceFeed = new PriceFeed(this.candleCollector);
    this.riskManager = new RiskManager();
    this.orderManager = new OrderManager(this.priceFeed, this.riskManager);
    this.portfolioManager = new PortfolioManager(this.priceFeed);
    this.notifier = new Notifier();

    // Wire database to risk manager if provided
    if (deps?.db) {
      this.riskManager.setDatabase(deps.db);
    }

    this.initStrategies();
  }

  private initStrategies(): void {
    // If a StrategyRegistry is provided, register built-in strategies into it
    // and use it as the source of truth
    if (this.strategyRegistry) {
      // Register built-in strategies if not already registered
      const builtins: [string, () => BaseStrategy][] = [
        ['ma_crossover', () => new MACrossoverStrategy()],
        ['rsi', () => new RSIStrategy()],
        ['macd', () => new MACDStrategy()],
        ['bollinger', () => new BollingerStrategy()],
        ['grid', () => new GridStrategy()],
        ['combined', () => new CombinedStrategy()],
      ];
      for (const [name, factory] of builtins) {
        if (!this.strategyRegistry.has(name)) {
          this.strategyRegistry.register(name, factory);
        }
      }
      // Populate the local map from registry for strategies used by config
      const config = getConfig();
      const usedStrategies = new Set(config.tradingPairs.filter(p => p.enabled).map(p => p.strategy));
      for (const name of usedStrategies) {
        if (this.strategyRegistry.has(name)) {
          this.strategies.set(name, this.strategyRegistry.get(name));
        }
      }
      this.logger.info(`Strategies initialized via registry: ${Array.from(this.strategies.keys()).join(', ')}`);
    } else {
      // Legacy: hardcoded strategy map
      this.strategies.set('ma_crossover', new MACrossoverStrategy());
      this.strategies.set('rsi', new RSIStrategy());
      this.strategies.set('macd', new MACDStrategy());
      this.strategies.set('bollinger', new BollingerStrategy());
      this.strategies.set('grid', new GridStrategy());
      this.strategies.set('combined', new CombinedStrategy());
      this.logger.info(`Strategies initialized: ${Array.from(this.strategies.keys()).join(', ')}`);
    }
  }

  /**
   * 启动交易引擎
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Trading engine is already running');
      return;
    }

    const config = getConfig();
    this.startTime = Date.now();

    this.logger.info('========================================');
    this.logger.info('  Web3 Quant Trader - Starting Engine');
    this.logger.info(`  Mode: ${config.mode.toUpperCase()}`);
    this.logger.info(`  Pairs: ${config.tradingPairs.filter(p => p.enabled).map(p => p.name).join(', ')}`);
    this.logger.info('========================================');

    // 初始化价格数据源
    await this.priceFeed.initialize();

    // 启动价格采集
    this.priceFeed.start();

    // 等待首次价格数据（模拟模式下缩短等待）
    const waitMs = this.priceFeed.isSimulation() ? 3000 : 15000;
    this.logger.info('Waiting for initial price data...');
    await this.waitForPrices(waitMs);

    // 启动后自动拉取历史K线以便策略立即工作
    await this.bootstrapHistoricalCandles();

    this.isRunning = true;

    // 主交易循环（带互斥锁保护）
    const intervalMs = config.dataCollection.priceCheckInterval * 1000;
    this.mainLoopTimer = setInterval(() => {
      if (this.mainLoopRunning) return;
      this.mainLoopRunning = true;
      this.mainLoop().finally(() => { this.mainLoopRunning = false; });
    }, Math.max(intervalMs, 10000));

    // 持仓检查循环（带互斥锁保护）
    this.positionCheckTimer = setInterval(() => {
      if (this.positionCheckRunning) return;
      this.positionCheckRunning = true;
      this.checkPositions().finally(() => { this.positionCheckRunning = false; });
    }, 5000);

    // 定期快照
    this.snapshotTimer = setInterval(() => this.takeSnapshot(), 60000);

    // 启动通知服务
    await this.notifier.sendStartup(config.mode, config.tradingPairs.filter(p => p.enabled).map(p => p.name));

    this.logger.info('Trading engine started successfully!');

    // Emit engine started event
    this.eventBus?.emitSync(Events.ENGINE_STARTED, {
      mode: config.mode,
      pairs: config.tradingPairs.filter(p => p.enabled).map(p => p.name),
      timestamp: Date.now(),
    });

    // 立即执行一次分析
    this.mainLoopRunning = true;
    await this.mainLoop().finally(() => { this.mainLoopRunning = false; });
  }

  /**
   * 启动时拉取历史K线数据
   * 优先使用 CoinGecko，失败或模拟模式时使用合成数据
   */
  private async bootstrapHistoricalCandles(): Promise<void> {
    const config = getConfig();
    const coinMapping: Record<string, string> = {
      'WETH': 'ethereum',
      'WBNB': 'binancecoin',
      'WBTC': 'wrapped-bitcoin',
      'WMATIC': 'matic-network',
    };

    const knownPrices: Record<string, number> = {
      'WETH/USDC': 2050, 'WETH/USDT': 2050,
      'WBNB/USDT': 310, 'WBTC/USDC': 67000,
      'WBTC/USDT': 67000, 'WMATIC/USDT': 0.55,
    };

    for (const pair of config.tradingPairs) {
      if (!pair.enabled) continue;

      const baseSymbol = pair.name.split('/')[0];
      const coinId = coinMapping[baseSymbol];

      // 如果该 pair 不处于模拟模式，先尝试 CoinGecko
      if (!this.priceFeed.isPairSimulated(pair.name) && coinId) {
        this.logger.info(`Bootstrapping historical candles for ${pair.name} from CoinGecko...`);
        await this.candleCollector.fillFromCoinGecko(pair.name, coinId, 30);

        // 检查是否成功获取到足够数据
        const candles = getCandles(pair.name, '15m', 50);
        if (candles.length >= 30) {
          continue; // CoinGecko 数据充足，跳过合成
        }
        this.logger.warn(`CoinGecko data insufficient for ${pair.name}, falling back to synthetic data`);
      }

      // 合成模式：生成本地历史K线
      const basePrice = knownPrices[pair.name] || 100;
      this.logger.info(`Generating synthetic historical candles for ${pair.name} (base: $${basePrice})...`);
      this.candleCollector.generateSyntheticCandles(pair.name, basePrice, 500);
    }
  }

  /**
   * 停止交易引擎
   */
  async stop(): Promise<void> {
    this.logger.info('Stopping trading engine...');
    this.isRunning = false;

    if (this.mainLoopTimer) clearInterval(this.mainLoopTimer);
    if (this.positionCheckTimer) clearInterval(this.positionCheckTimer);
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);

    this.priceFeed.stop();
    this.candleCollector.flushAll();

    await this.takeSnapshot();
    await this.notifier.sendShutdown();

    // Emit engine stopped event
    this.eventBus?.emitSync(Events.ENGINE_STOPPED, { timestamp: Date.now() });

    this.logger.info('Trading engine stopped.');
  }

  /**
   * 主交易循环
   */
  private async mainLoop(): Promise<void> {
    if (!this.isRunning) return;

    // v5: Skip processing if degraded mode is active
    if (this.degradedMode?.isActive()) {
      this.logger.debug('Degraded mode active, skipping main loop iteration');
      this.heartbeat?.beat();
      return;
    }

    const config = getConfig();

    const enabledPairs = config.tradingPairs.filter(p => p.enabled);
    const results = await Promise.allSettled(
      enabledPairs.map(pairConfig => this.analyzePair(pairConfig))
    );

    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        this.logger.error(`Error analyzing ${enabledPairs[i].name}: ${(results[i] as PromiseRejectedResult).reason}`);
      }
    }

    // v5: Save checkpoint after main loop iteration
    if (this.stateCheckpoint) {
      const checkpointData: CheckpointData = {
        timestamp: Date.now(),
        loopCount: 0,
        lastProcessedPairs: enabledPairs.map(p => p.name),
        lastSignals: Object.fromEntries(
          Array.from(this.lastSignals.entries()).map(([k, v]) => [k, { signal: v.signal, strength: v.strength, timestamp: v.timestamp }])
        ),
        engineState: 'running',
      };
      this.stateCheckpoint.save(checkpointData).catch(err =>
        this.logger.error(`Checkpoint save failed: ${err}`)
      );
    }

    // v5: Beat heartbeat at end of each iteration
    this.heartbeat?.beat();
  }

  /**
   * 分析单个交易对
   */
  private async analyzePair(pairConfig: TradingPairConfig): Promise<void> {
    const strategy = this.strategies.get(pairConfig.strategy);
    if (!strategy) {
      this.logger.warn(`Strategy not found: ${pairConfig.strategy}`);
      return;
    }

    const currentPrice = this.priceFeed.getPrice(pairConfig.name);
    if (!currentPrice) {
      this.logger.debug(`No price data for ${pairConfig.name}`);
      return;
    }

    // 获取K线数据
    const timeframe = this.getStrategyTimeframe(pairConfig.strategy);
    const candles = getCandles(pairConfig.name, timeframe, strategy.getMinCandlesRequired() + 20);

    if (candles.length < strategy.getMinCandlesRequired()) {
      this.logger.debug(`Insufficient candle data for ${pairConfig.name}: ${candles.length}/${strategy.getMinCandlesRequired()}`);
      return;
    }

    // 分析信号
    let signal: TradeSignal;
    const requiredTimeframes = strategy.getRequiredTimeframes?.();
    if (requiredTimeframes && requiredTimeframes.length > 0 && strategy.analyzeMultiTimeframe) {
      const candleMap = new Map<string, Candle[]>();
      for (const tf of requiredTimeframes) {
        candleMap.set(tf, getCandles(pairConfig.name, tf, strategy.getMinCandlesRequired() + 20));
      }
      signal = await strategy.analyzeMultiTimeframe({
        pair: pairConfig.name,
        currentPrice,
        candles: candleMap,
        primaryTimeframe: timeframe,
      });
    } else {
      signal = await strategy.analyze(candles, pairConfig.name, currentPrice);
    }
    this.lastSignals.set(pairConfig.name, signal);

    // 记录信号
    insertSignal({
      pair: signal.pair,
      strategy: signal.strategy,
      signal: signal.signal,
      strength: signal.strength,
      price: signal.price,
      reason: signal.reason,
      timestamp: signal.timestamp,
      metadata: signal.metadata,
    });

    // Emit signal event
    this.eventBus?.emitSync(Events.SIGNAL_GENERATED, {
      pair: signal.pair,
      signal: signal.signal,
      strength: signal.strength,
      strategy: signal.strategy,
      price: signal.price,
      reason: signal.reason,
    });

    // 信号过滤: 只处理 BUY 和 SELL
    if (signal.signal === 'HOLD') {
      this.logger.debug(`[ANALYSIS] ${pairConfig.name}: HOLD - ${signal.reason.substring(0, 120)}`);
      return;
    }

    this.logger.info(`[SIGNAL] ${pairConfig.name}: ${signal.signal} (strength: ${(signal.strength * 100).toFixed(0)}%) - ${signal.reason}`);

    // 风控检查
    const snapshot = this.portfolioManager.getLatestSnapshot();
    const portfolioValue = snapshot?.totalValueUSD || 10000;
    const cashBalance = snapshot?.cashUSD || portfolioValue;

    const riskCheck = this.riskManager.canTrade(signal, portfolioValue, cashBalance);
    if (!riskCheck.allowed) {
      this.logger.info(`[RISK] Trade blocked for ${pairConfig.name}: ${riskCheck.reason}`);
      return;
    }

    // 计算仓位大小
    const positionValue = this.riskManager.calculatePositionSize(signal, portfolioValue, cashBalance);
    const adaptiveScale = this.adaptiveThrottle?.getPositionScale() ?? 1.0;
    const amount = (positionValue * adaptiveScale) / currentPrice;

    // 限制交易量
    const clampedAmount = Math.max(pairConfig.minTradeAmount, Math.min(pairConfig.maxTradeAmount, amount));

    // 创建订单请求
    const orderRequest: OrderRequest = {
      pair: pairConfig.name,
      network: pairConfig.network,
      side: signal.signal as 'BUY' | 'SELL',
      amount: clampedAmount,
      maxSlippage: getConfig().riskManagement.slippageTolerance,
      strategy: pairConfig.strategy,
      signal,
    };

    // 执行交易
    let trade;
    if (signal.signal === 'BUY') {
      trade = await this.orderManager.executeBuy(orderRequest);
    } else {
      // 卖出时检查是否有持仓，有则平仓，无则开空（SHORT）
      const position = getOpenPositions().find(p => p.pair === pairConfig.name);
      if (position) {
        orderRequest.amount = position.amount;
      }
      trade = await this.orderManager.executeSell(orderRequest);
    }

    if (trade) {
      this.logger.info(`[TRADE] ${trade.side} ${trade.amount.toFixed(6)} ${pairConfig.name} @ $${trade.price.toFixed(2)} = $${trade.valueUSD.toFixed(2)}`);
      await this.notifier.sendTradeNotification(trade);

      // Emit trade executed event
      this.eventBus?.emitSync(Events.TRADE_EXECUTED, {
        id: trade.id,
        pair: trade.pair,
        side: trade.side,
        price: trade.price,
        amount: trade.amount,
        valueUSD: trade.valueUSD,
        strategy: trade.strategy,
        txHash: trade.txHash,
      });
    }
  }

  /**
   * 检查所有持仓的风险
   */
  private async checkPositions(): Promise<void> {
    if (!this.isRunning) return;

    const positions = getOpenPositions();
    for (const position of positions) {
      const currentPrice = this.priceFeed.getPrice(position.pair);
      if (!currentPrice) continue;

      // 更新持仓当前价格
      const updatedPosition: Position = {
        ...position,
        currentPrice,
        valueUSD: position.amount * currentPrice,
        unrealizedPnl: (currentPrice - position.entryPrice) * position.amount,
        unrealizedPnlPercent: position.entryPrice !== 0 ? ((currentPrice - position.entryPrice) / position.entryPrice) * 100 : 0,
        highestPrice: Math.max(position.highestPrice, currentPrice),
      };
      upsertPosition(updatedPosition);

      // 检查风险
      const riskResult = this.riskManager.checkPositionRisk(updatedPosition, currentPrice);

      if (riskResult.action === 'CLOSE') {
        this.logger.warn(`[RISK] Closing position ${position.pair}: ${riskResult.reason}`);

        // Emit risk alert event
        this.eventBus?.emitSync(Events.RISK_ALERT, {
          type: 'stop_loss' as const,
          pair: position.pair,
          message: riskResult.reason,
        });

        const pairConfig = getConfig().tradingPairs.find(p => p.name === position.pair);
        if (!pairConfig) continue;

        const signal: TradeSignal = {
          signal: 'SELL',
          strength: 1,
          strategy: 'risk_manager',
          pair: position.pair,
          price: currentPrice,
          timestamp: Date.now(),
          reason: riskResult.reason,
        };

        const orderRequest: OrderRequest = {
          pair: position.pair,
          network: position.network,
          side: 'SELL',
          amount: position.amount,
          maxSlippage: getConfig().riskManagement.slippageTolerance * 2,
          strategy: 'risk_manager',
          signal,
        };

        const trade = await this.orderManager.executeSell(orderRequest);
        if (trade) {
          await this.notifier.sendTradeNotification(trade);
          await this.notifier.sendAlert(`Risk Close: ${position.pair} - ${riskResult.reason}`);
        }
      } else if (riskResult.action === 'UPDATE' && riskResult.newTrailingStop) {
        updatedPosition.trailingStop = riskResult.newTrailingStop;
        upsertPosition(updatedPosition);
      }
    }
  }

  /**
   * 生成组合快照
   */
  private async takeSnapshot(): Promise<void> {
    try {
      const snapshot = await this.portfolioManager.createSnapshot();
      insertSnapshot(snapshot);
      this.riskManager.updatePeakValue(snapshot.totalValueUSD);
    } catch (err) {
      this.logger.error(`Failed to take snapshot: ${err}`);
    }
  }

  /**
   * 等待首次价格数据
   */
  private async waitForPrices(timeoutMs: number): Promise<void> {
    const start = Date.now();
    const config = getConfig();

    while (Date.now() - start < timeoutMs) {
      let hasAllPrices = true;
      for (const pair of config.tradingPairs) {
        if (!pair.enabled) continue;
        if (!this.priceFeed.getPrice(pair.name)) {
          hasAllPrices = false;
          break;
        }
      }
      if (hasAllPrices) {
        this.logger.info('All prices received');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    this.logger.warn('Timeout waiting for all prices, continuing with available data');
  }

  private getStrategyTimeframe(strategy: string): string {
    const cfg = getConfig().strategies;
    switch (strategy) {
      case 'ma_crossover': return cfg.ma_crossover.timeframe;
      case 'rsi': return cfg.rsi.timeframe;
      case 'macd': return cfg.macd.timeframe;
      case 'bollinger': return cfg.bollinger.timeframe;
      case 'grid': return cfg.grid.timeframe;
      case 'combined': return cfg.combined.timeframe;
      default: return '15m';
    }
  }

  // ---- Public Accessors for Dashboard ----

  getPriceFeed(): PriceFeed { return this.priceFeed; }
  getCandleCollector(): CandleCollector { return this.candleCollector; }
  getRiskManager(): RiskManager { return this.riskManager; }
  getPortfolioManager(): PortfolioManager { return this.portfolioManager; }
  getNotifier(): Notifier { return this.notifier; }
  getLastSignals(): Map<string, TradeSignal> { return this.lastSignals; }
  getUptime(): number { return Date.now() - this.startTime; }
  isActive(): boolean { return this.isRunning; }
  getEventBus(): EventBus | undefined { return this.eventBus; }
  getStrategyRegistry(): StrategyRegistry | undefined { return this.strategyRegistry; }
  getStrategies(): Map<string, BaseStrategy> { return this.strategies; }
  getAdaptiveThrottle(): AdaptiveThrottle | undefined { return this.adaptiveThrottle; }
  getDegradedMode(): DegradedModeManager | undefined { return this.degradedMode; }
  getStateCheckpoint(): StateCheckpoint | undefined { return this.stateCheckpoint; }
  getHeartbeat(): Heartbeat | undefined { return this.heartbeat; }
}
