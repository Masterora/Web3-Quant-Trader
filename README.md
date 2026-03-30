# Web3 Quant Trader

全自动 Web3 加密货币量化交易机器人。无需手动操作，自动分析市场、生成交易信号、执行买卖。

## 快速开始

```bash
# 安装依赖
npm install

# 启动（模拟交易模式）
npm run dev
```

启动后打开浏览器访问 Dashboard：**http://localhost:3088**

## 运行模式

| 命令 | 模式 | 说明 |
|------|------|------|
| `npm run dev` | Paper | 开发模式，模拟交易 |
| `npm run paper` | Paper | 模拟交易，不使用真实资金 |
| `npm run trade` | Live | **实盘交易，使用真实资金** |
| `npm run backtest` | Backtest | 历史回测 |

> 无需任何配置即可以 Paper 模式运行。如果网络不可用，自动进入离线模拟模式生成演示数据。

## 功能

### 交易策略（6种）

| 策略 | 原理 | 适用场景 |
|------|------|----------|
| **MA Crossover** | EMA 短期/长期均线交叉 | 趋势行情 |
| **RSI** | 相对强弱指标超买超卖 + 背离检测 | 震荡/反转行情 |
| **MACD** | MACD/Signal 交叉 + 柱状图动量 | 趋势确认 |
| **Bollinger Bands** | 布林带突破 + 挤压检测 + %B 分析 | 波动率行情 |
| **Grid Trading** | 自动网格区间买卖 | 震荡行情 |
| **Combined** | 多策略加权综合信号 | 所有行情 |

### 技术指标库

SMA, EMA, RSI, MACD, Bollinger Bands, ATR, Stochastic, VWAP, OBV, Williams %R, ADX

### 风控系统

- 止损 / 止盈 / 追踪止损
- 最大回撤限制
- 每日亏损限制
- 单仓位最大占比控制
- 总敞口上限
- 交易冷却期
- 每小时最大交易次数
- 滑点容忍度
- 紧急止损
- Kelly Criterion 仓位计算

### 多链支持

| 链 | DEX | 状态 |
|----|-----|------|
| Ethereum | Uniswap V2 / V3 | 已启用 |
| BSC | PancakeSwap (V2) | 已启用 |
| Arbitrum | Uniswap V2 / V3 | 可配置 |
| Polygon | QuickSwap / Uniswap | 可配置 |
| Base | Uniswap V2 / V3 | 可配置 |

### Dashboard

内嵌 Web 面板（无需前后端分离），实时显示：

- 投资组合总值、盈亏、收益率
- 实时价格与 K 线图表
- 持仓详情与未实现盈亏
- 交易记录与信号日志
- 策略分析结果
- WebSocket 实时推送

### 通知

- Telegram Bot（交易通知 / 错误告警 / 每日报告）
- Discord Webhook

### 数据存储

- SQLite (sql.js)，纯 JS 实现，无需编译
- 自动保存（每 30 秒 + 关闭时同步写入）
- K线、交易、持仓、快照、信号、每日统计

## 配置

### 环境变量 (.env)

```env
# RPC 节点（模拟模式可留空）
ETH_RPC_URL=https://eth.llamarpc.com
BSC_RPC_URL=https://bsc-dataseed1.binance.org

# 钱包私钥（仅实盘模式需要）
PRIVATE_KEY=

# Dashboard
DASHBOARD_PORT=3088
DASHBOARD_PASSWORD=

# 通知（可选）
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
DISCORD_WEBHOOK_URL=

# 运行模式
TRADING_MODE=paper
```

### 策略与风控 (config.yaml)

```yaml
# 交易对
tradingPairs:
  - name: WETH/USDC
    network: ethereum
    dex: uniswap_v3
    strategy: combined      # 使用组合策略
    enabled: true

# 策略参数
strategies:
  ma_crossover:
    shortPeriod: 7
    longPeriod: 25
    timeframe: 15m
  rsi:
    period: 14
    overbought: 70
    oversold: 30
  combined:
    threshold: 0.6          # 综合信号 >= 60% 才执行

# 风控
riskManagement:
  stopLossPercent: 5
  takeProfitPercent: 10
  trailingStopPercent: 3
  maxDailyLoss: 10
  maxDrawdown: 20
```

完整配置见 [config.yaml](config.yaml)。

## 项目结构

```
src/
├── index.ts                 # 入口
├── config.ts                # 配置加载（YAML + 环境变量）
├── strategies/              # 交易策略
│   ├── base-strategy.ts     # 策略基类
│   ├── ma-crossover.ts      # MA 均线交叉
│   ├── rsi-strategy.ts      # RSI 策略
│   ├── macd-strategy.ts     # MACD 策略
│   ├── bollinger-strategy.ts# 布林带策略
│   ├── grid-strategy.ts     # 网格交易
│   └── combined-strategy.ts # 组合策略
├── engine/                  # 交易引擎
│   ├── trading-engine.ts    # 核心引擎（策略调度）
│   ├── order-manager.ts     # 订单管理（实盘/模拟执行）
│   └── risk-manager.ts      # 风控管理
├── dex/                     # DEX 集成
│   ├── dex-interface.ts     # 适配器接口 + ABI
│   ├── uniswap-v2.ts        # Uniswap V2 / PancakeSwap
│   ├── uniswap-v3.ts        # Uniswap V3
│   └── price-feed.ts        # 价格服务（实时+模拟）
├── data/                    # 数据层
│   ├── database.ts          # SQLite 数据库
│   ├── candle-collector.ts  # K 线采集 + 合成生成
│   └── indicators.ts        # 技术指标计算
├── portfolio/
│   └── portfolio-manager.ts # 投资组合管理
├── notifications/
│   └── notifier.ts          # Telegram / Discord 通知
├── web/
│   └── dashboard.ts         # Web Dashboard（内嵌 HTML）
└── utils/
    ├── logger.ts            # 日志（Winston）
    └── types.ts             # 类型定义
```

## 实盘交易

> **警告**: 实盘交易使用真实资金，存在亏损风险。请确保充分了解风险后再使用。

1. 在 `.env` 中填写 `PRIVATE_KEY` 和可靠的 RPC 节点
2. 在 `config.yaml` 中确认交易对和风控参数
3. 运行 `npm run trade`
4. 启动前会有 **10 秒倒计时**，按 Ctrl+C 可取消

## 技术栈

- **语言**: TypeScript / Node.js
- **区块链**: ethers.js v6
- **数据库**: sql.js (SQLite, 纯 JS)
- **Web**: Express + WebSocket
- **日志**: Winston
- **配置**: YAML + dotenv

## License

MIT
