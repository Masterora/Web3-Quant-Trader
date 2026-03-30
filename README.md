# Web3 Quant Trader v2.0.0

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

### Docker 部署

```bash
docker-compose up -d
```

## 功能

### 交易策略（10种）

| 策略 | 原理 | config.yaml `strategy:` | 适用场景 |
|------|------|------------------------|----------|
| **MA Crossover** | EMA 短期/长期均线交叉 | `ma_crossover` | 趋势行情 |
| **RSI** | 相对强弱指标超买超卖 + 背离检测 | `rsi` | 震荡/反转行情 |
| **MACD** | MACD/Signal 交叉 + 柱状图动量 | `macd` | 趋势确认 |
| **Bollinger Bands** | 布林带突破 + 挤压检测 + %B 分析 | `bollinger` | 波动率行情 |
| **Grid Trading** | 自动网格区间买卖 | `grid` | 震荡行情 |
| **Combined** | 多策略加权综合信号 | `combined` | 所有行情 |
| **ML Ensemble** | 三模型统计学习集成，15 维特征自动提取 | `ml_ensemble` | 复杂行情 |
| **Sentiment** | Fear & Greed 指数，逆向 + 动量确认 | `sentiment` | 极端情绪 |
| **Whale Tracker** | 大额转账监控 / 异常放量检测 | `whale_tracker` | 跟随聪明钱 |
| **Cross-Chain Arb** | 跨交易所价差 + Z-score 统计套利 | `cross_chain_arb` | 套利机会 |

### 做多做空

v2 支持双向交易：
- **做多 (LONG)** — 策略发出 BUY 信号时买入
- **做空 (SHORT)** — 策略发出 SELL 信号且无持仓时自动开空仓，带独立止损止盈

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
- **ATR 动态仓位** — 波动大时自动缩小仓位
- **相关性限制** — 同类资产总敞口受限
- **熔断器** — 连续失败或短期连续亏损自动暂停交易

### 多链 + 多交易所

| 平台 | 类型 | 状态 |
|------|------|------|
| Ethereum (Uniswap V2/V3) | DEX | 已启用 |
| BSC (PancakeSwap) | DEX | 已启用 |
| Arbitrum (Uniswap V3) | DEX | 可配置 |
| Polygon (QuickSwap) | DEX | 可配置 |
| Base (Uniswap V3) | DEX | 可配置 |
| **Binance** | CEX | 现货交易 |
| **Solana (Jupiter)** | DEX | 报价可用 |

### Dashboard

**内嵌面板** (http://localhost:3088)：
- 投资组合总值、盈亏、收益率
- 实时价格与交易信号
- 持仓详情与未实现盈亏
- 交易记录与信号日志
- WebSocket 实时推送

**React Dashboard** (可选)：
```bash
cd dashboard && npm install
npm run dashboard:dev    # http://localhost:5173
npm run dashboard:build  # 构建到 dist/dashboard/
```
额外功能：
- 回测界面 — 选择策略/交易对/天数，一键回测，显示权益曲线
- 策略管理 — 查看所有已注册策略、交易对配置、风控参数

### 回测引擎

通过命令行、API 或 Dashboard UI 运行回测：

```bash
# API
curl -X POST http://localhost:3088/api/backtest \
  -H "Content-Type: application/json" \
  -d '{"pair":"WETH/USDC","strategy":"ma_crossover","days":30}'
```

回测指标：总收益、年化收益、Sharpe/Sortino 比率、最大回撤、胜率、盈亏比、权益曲线。

### 通知（4 个渠道）

在 `.env` 中配置即自动启用：

| 渠道 | 环境变量 |
|------|----------|
| Telegram | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` |
| Discord | `DISCORD_WEBHOOK_URL` |
| Slack | `SLACK_WEBHOOK_URL` |
| 自定义 Webhook | `NOTIFICATION_WEBHOOK_URL` |

交易执行、风控警报会自动推送到所有已配置的渠道。

### 数据存储

- SQLite (sql.js)，纯 JS 实现，无需编译
- **数据库迁移系统** — 自动升级 schema
- 自动保存（每 30 秒 + 关闭时同步写入）
- K线、交易、持仓、快照、信号、每日统计、风控状态、网格订单

## 配置

### 环境变量 (.env)

```env
# RPC 节点（模拟模式可留空）
ETH_RPC_URL=https://eth.llamarpc.com
BSC_RPC_URL=https://bsc-dataseed1.binance.org

# 钱包私钥（仅实盘模式需要）
PRIVATE_KEY=

# Binance CEX（可选）
BINANCE_API_KEY=
BINANCE_SECRET=

# Dashboard
DASHBOARD_PORT=3088
DASHBOARD_PASSWORD=

# 通知（可选，配置即启用）
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
DISCORD_WEBHOOK_URL=
SLACK_WEBHOOK_URL=
NOTIFICATION_WEBHOOK_URL=

# Etherscan API（巨鲸追踪策略需要）
ETHERSCAN_API_KEY=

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
├── index.ts                     # 入口（DI 容器 + 模块注册）
├── config/                      # 配置
│   ├── schema.ts                # Zod 运行时校验
│   └── index.ts                 # 配置加载（YAML + 环境变量）
├── core/                        # 核心架构
│   ├── container.ts             # DI 依赖注入容器
│   ├── tokens.ts                # 服务 Token
│   ├── event-bus.ts             # 事件总线
│   └── events.ts                # 事件类型定义
├── strategies/                  # 交易策略
│   ├── base-strategy.ts         # 策略基类
│   ├── registry.ts              # 策略注册中心（插件化）
│   ├── ma-crossover.ts          # MA 均线交叉
│   ├── rsi-strategy.ts          # RSI 策略
│   ├── macd-strategy.ts         # MACD 策略
│   ├── bollinger-strategy.ts    # 布林带策略
│   ├── grid-strategy.ts         # 网格交易
│   ├── combined-strategy.ts     # 组合策略
│   ├── cross-chain-arb.ts       # 跨链套利
│   ├── ml/                      # ML 集成策略
│   ├── sentiment/               # 情绪分析策略
│   └── onchain/                 # 链上巨鲸追踪策略
├── engine/                      # 交易引擎
│   ├── trading-engine.ts        # 核心引擎（EventBus + 策略注册）
│   ├── order-manager.ts         # 订单管理（做多 + 做空）
│   ├── risk-manager.ts          # 风控管理
│   └── enhanced-risk-manager.ts # 增强风控（ATR/相关性/熔断）
├── exchanges/                   # 交易所适配
│   ├── registry.ts              # 交易所注册中心
│   ├── base-cex-adapter.ts      # CEX 抽象基类
│   ├── binance-adapter.ts       # Binance 适配器
│   └── solana-adapter.ts        # Solana/Jupiter 适配器
├── dex/                         # DEX 集成
│   ├── dex-interface.ts         # 适配器接口 + ABI
│   ├── uniswap-v2.ts            # Uniswap V2 / PancakeSwap
│   ├── uniswap-v3.ts            # Uniswap V3
│   └── price-feed.ts            # 价格服务（实时+模拟）
├── data/                        # 数据层
│   ├── database.ts              # SQLite 数据库
│   ├── candle-collector.ts      # K 线采集
│   ├── indicators.ts            # 技术指标计算
│   └── db/                      # 数据库抽象层
│       ├── interface.ts         # IDatabase 接口
│       ├── sqlite-adapter.ts    # SQLite 适配器
│       └── migration-runner.ts  # 数据库迁移
├── backtest/                    # 回测引擎
│   └── backtest-engine.ts       # 完整回测 + 指标计算
├── portfolio/
│   └── portfolio-manager.ts     # 投资组合管理
├── notifications/               # 通知系统
│   ├── notifier.ts              # 原有通知
│   ├── notification-interface.ts# 通知通道接口
│   ├── notification-registry.ts # 通知注册中心
│   └── channels/                # Telegram/Discord/Slack/Webhook
├── web/
│   └── dashboard.ts             # Web Dashboard + API
└── utils/
    ├── logger.ts                # 日志（Winston）
    └── types.ts                 # 类型定义

dashboard/                       # React Dashboard（可选）
├── src/
│   ├── App.tsx                  # 主应用
│   ├── pages/                   # Overview / Backtest / Strategies
│   └── hooks/                   # useWebSocket / useApi
├── vite.config.ts
└── package.json
```

## 实盘交易

> **警告**: 实盘交易使用真实资金，存在亏损风险。请确保充分了解风险后再使用。

1. 在 `.env` 中填写 `PRIVATE_KEY` 和可靠的 RPC 节点
2. 在 `config.yaml` 中确认交易对和风控参数
3. 运行 `npm run trade`
4. 启动前会有 **10 秒倒计时**，按 Ctrl+C 可取消

## 开发

```bash
npm test              # 运行 75 个测试
npm run test:watch    # 监听模式
npm run test:coverage # 覆盖率报告
npm run lint          # ESLint 检查
npm run format        # Prettier 格式化
```

## 技术栈

- **语言**: TypeScript / Node.js
- **区块链**: ethers.js v6
- **数据库**: sql.js (SQLite, 纯 JS)
- **配置校验**: Zod v4
- **Web**: Express + WebSocket
- **Dashboard**: React 18 + Vite
- **测试**: Vitest
- **日志**: Winston
- **配置**: YAML + dotenv
- **部署**: Docker

## License

MIT
