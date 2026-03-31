import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal, GridLevel } from '../utils/types';
import { getConfig } from '../config';
import { getLogger } from '../utils/logger';

/**
 * 网格交易策略 (Grid Trading)
 *
 * 原理: 在价格区间内设置多个买卖网格，低买高卖赚取价差
 * 适用场景: 横盘震荡行情
 */
export class GridStrategy extends BaseStrategy {
  name = 'grid';
  private gridCount: number;
  private autoRange: boolean;
  private autoRangePercent: number;
  private grids: Map<string, GridLevel[]> = new Map();
  private logger = getLogger();

  constructor() {
    super();
    const cfg = getConfig().strategies.grid;
    this.gridCount = cfg.gridCount;
    this.autoRange = cfg.autoRange;
    this.autoRangePercent = cfg.autoRangePercent;
  }

  getMinCandlesRequired(): number {
    return 50;
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    // 初始化或更新网格
    let gridLevels = this.grids.get(pair);
    if (!gridLevels || gridLevels.length === 0) {
      gridLevels = this.initializeGrid(candles, pair, currentPrice);
      this.grids.set(pair, gridLevels);
      this.logger.info(`Grid initialized for ${pair}: ${gridLevels.length} levels, range: $${gridLevels[0].price.toFixed(2)} - $${gridLevels[gridLevels.length - 1].price.toFixed(2)}`);
    }

    // 检查是否需要重新初始化网格（价格超出网格范围）
    const lowestGrid = gridLevels[0].price;
    const highestGrid = gridLevels[gridLevels.length - 1].price;
    if (currentPrice < lowestGrid * 0.95 || currentPrice > highestGrid * 1.05) {
      this.logger.info(`Price $${currentPrice.toFixed(2)} out of grid range, reinitializing for ${pair}`);
      gridLevels = this.initializeGrid(candles, pair, currentPrice);
      this.grids.set(pair, gridLevels);
    }

    // 找到最近的未填充买入网格和卖出网格
    let nearestBuy: GridLevel | null = null;
    let nearestSell: GridLevel | null = null;

    for (const grid of gridLevels) {
      if (grid.filled) continue;

      if (grid.side === 'BUY' && currentPrice <= grid.price) {
        if (!nearestBuy || Math.abs(currentPrice - grid.price) < Math.abs(currentPrice - nearestBuy.price)) {
          nearestBuy = grid;
        }
      }
      if (grid.side === 'SELL' && currentPrice >= grid.price) {
        if (!nearestSell || Math.abs(currentPrice - grid.price) < Math.abs(currentPrice - nearestSell.price)) {
          nearestSell = grid;
        }
      }
    }

    // 触发买入网格
    if (nearestBuy && currentPrice <= nearestBuy.price * 1.001) {
      nearestBuy.filled = true;
      // 同时激活对应的卖出网格
      this.activateSellGrid(gridLevels, nearestBuy.price);

      const gridSpacing = (highestGrid - lowestGrid) / this.gridCount;
      const strength = Math.min(1, gridSpacing / currentPrice * 10);

      return this.createSignal('BUY', strength, pair, currentPrice,
        `网格买入触发: 价格 $${currentPrice.toFixed(2)} 触及网格 $${nearestBuy.price.toFixed(2)}`,
        {
          gridPrice: nearestBuy.price,
          gridAmount: nearestBuy.amount,
          activeGrids: gridLevels.filter(g => !g.filled).length,
          totalGrids: gridLevels.length,
        }
      );
    }

    // 触发卖出网格
    if (nearestSell && currentPrice >= nearestSell.price * 0.999) {
      nearestSell.filled = true;
      // 激活对应的买入网格
      this.activateBuyGrid(gridLevels, nearestSell.price);

      const gridSpacing = (highestGrid - lowestGrid) / this.gridCount;
      const strength = Math.min(1, gridSpacing / currentPrice * 10);

      return this.createSignal('SELL', strength, pair, currentPrice,
        `网格卖出触发: 价格 $${currentPrice.toFixed(2)} 触及网格 $${nearestSell.price.toFixed(2)}`,
        {
          gridPrice: nearestSell.price,
          gridAmount: nearestSell.amount,
          activeGrids: gridLevels.filter(g => !g.filled).length,
          totalGrids: gridLevels.length,
        }
      );
    }

    // 没有触发任何网格
    const activeGrids = gridLevels.filter(g => !g.filled).length;
    return this.createSignal('HOLD', 0, pair, currentPrice,
      `网格等待中: 活跃网格 ${activeGrids}/${gridLevels.length}, 价格 $${currentPrice.toFixed(2)}`,
      { activeGrids, totalGrids: gridLevels.length, range: [lowestGrid, highestGrid] }
    );
  }

  private initializeGrid(candles: Candle[], pair: string, currentPrice: number): GridLevel[] {
    const cfg = getConfig().strategies.grid;
    let upperPrice: number;
    let lowerPrice: number;

    if (this.autoRange || cfg.upperPrice === 0 || cfg.lowerPrice === 0) {
      // 自动计算网格范围
      const rangePercent = this.autoRangePercent / 100;
      upperPrice = currentPrice * (1 + rangePercent);
      lowerPrice = currentPrice * (1 - rangePercent);

      // 也参考历史高低点
      const recentCandles = candles.slice(-100);
      const recentHigh = Math.max(...recentCandles.map(c => c.high));
      const recentLow = Math.min(...recentCandles.map(c => c.low));

      // 取更宽的范围
      upperPrice = Math.max(upperPrice, recentHigh * 1.02);
      lowerPrice = Math.min(lowerPrice, recentLow * 0.98);
    } else {
      upperPrice = cfg.upperPrice;
      lowerPrice = cfg.lowerPrice;
    }

    const gridSpacing = (upperPrice - lowerPrice) / this.gridCount;
    const levels: GridLevel[] = [];

    for (let i = 0; i <= this.gridCount; i++) {
      const price = lowerPrice + gridSpacing * i;
      const side = price < currentPrice ? 'BUY' : 'SELL';
      levels.push({
        price,
        side,
        amount: 1.0 / this.gridCount, // 均分仓位
        filled: false,
      });
    }

    return levels;
  }

  private activateSellGrid(grids: GridLevel[], buyPrice: number): void {
    // 在买入价上方找到最近的卖出网格并激活
    const spacing = grids.length > 1 ? grids[1].price - grids[0].price : 0;
    const targetSellPrice = buyPrice + spacing;

    for (const grid of grids) {
      if (grid.side === 'SELL' && grid.filled && Math.abs(grid.price - targetSellPrice) < spacing * 0.5) {
        grid.filled = false;
        break;
      }
    }
  }

  private activateBuyGrid(grids: GridLevel[], sellPrice: number): void {
    const spacing = grids.length > 1 ? grids[1].price - grids[0].price : 0;
    const targetBuyPrice = sellPrice - spacing;

    for (const grid of grids) {
      if (grid.side === 'BUY' && grid.filled && Math.abs(grid.price - targetBuyPrice) < spacing * 0.5) {
        grid.filled = false;
        break;
      }
    }
  }

  /**
   * 获取当前网格状态
   */
  getGridStatus(pair: string): GridLevel[] | null {
    return this.grids.get(pair) ?? null;
  }

  /**
   * 重置网格
   */
  resetGrid(pair: string): void {
    this.grids.delete(pair);
  }
}
