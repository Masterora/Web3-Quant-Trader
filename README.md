# Web3 Quant Trader v3.0.0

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

## v3.0.0 新增功能

### 生产可靠性
- **原子数据库写入** — 写 `.tmp` 再 rename，杜绝断电写坏文件（Windows 自动 fallback copy）
- **数据库事务** — BEGIN/COMMIT/ROLLBACK 保证批量操作一致性
- **订单状态机** — CREATED → SUBMITTED → PARTIAL → FILLED/FAILED/EXPIRED/CANCELLED，带指数退避重试
- **订单对账器** — 定期同步交易所订单状态，修复本地与远端不一致
- **配置热重载** — 修改 config.yaml 自动生效，无需重启，Zod 校验不通过则保持旧配置

### CEX 交易深度
- **Binance 合约 (USDT-M)** — 做多做空、杠杆、止损止盈
- **OKX 适配器** — OKX v5 API 现货+合约，HMAC-SHA256 + passphrase 签名
- **统一交易所接口** — `IUnifiedExchangeAdapter`，所有交易所一套 API
- **Token Bucket 限速** — 每交易所独立令牌桶，防止触发 API 限频

### 策略深度
- **异步策略** — `analyze()` 返回 `Promise<TradeSignal>`，支持异步数据源
- **多时间周期** — 策略可同时分析 5m/1h/4h/1d K 线
- **ONNX 推理** — 可选加载 ONNX 模型替代统计集成（需安装 onnxruntime-node）
- **特征管道** — 可配置特征子集 + 归一化统计
- **Walk-Forward 回测** — 滚动 train/test 窗口评估策略泛化能力
- **参数优化器** — 网格搜索最优参数组合 + 并行回测

### 用户体验
- **TradingView K 线图** — lightweight-charts 蜡烛图、权益曲线、PnL 曲线
- **交易标记** — 图表上绿色 ▲ 买入、红色 ▼ 卖出
- **React Router** — 正式路由：Overview / Backtest / Strategies / Pair Detail
- **回测对比** — 多策略权益曲线叠加对比
- **WebSocket 增量推送** — 粒度化事件（价格/交易/信号/风控），不再全量广播
- **健康检查 `/health`** — 数据库、价格源、交易所连通性
- **Prometheus 指标 `/metrics`** — trades_total、portfolio_value、drawdown、order_latency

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
| **ML Ensemble** | 三模型统计学习集成 + 可选 ONNX 推理 | `ml_ensemble` | 复杂行情 |
| **Sentiment** | Fear & Greed 指数，逆向 + 动量确认 | `sentiment` | 极端情绪 |
| **Whale Tracker** | 大额转账监控 / 异常放量检测 | `whale_tracker` | 跟随聪明钱 |
| **Cross-Chain Arb** | 跨交易所价差 + Z-score 统计套利 | `cross_chain_arb` | 套利机会 |

### 做多做空

双向交易支持：
- **做多 (LONG)** — 策略发出 BUY 信号时买入
- **做空 (SHORT)** — 策略发出 SELL 信号且无持仓时自动开空仓
- **合约做空** — 通过 Binance Futures / OKX 合约开空，支持杠杆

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
| **Binance 现货** | CEX | v2 新增 |
| **Binance 合约 (USDT-M)** | CEX | v3 新增 |
| **OKX 现货+合约** | CEX | v3 新增 |
| Solana (Jupiter) | DEX | 报价可用 |

### Dashboard

**内嵌面板** (http://localhost:3088)：
- 投资组合总值、盈亏、收益率
- 实时价格与交易信号
- 持仓详情与未实现盈亏
- 交易记录与信号日志
- WebSocket 增量推送（价格/交易/信号/风控事件）
- 健康检查 `/health`
- Prometheus 指标 `/metrics`

**React Dashboard**：
```bash
cd dashboard && npm install
npm run dashboard:dev    # http://localhost:5173
npm run dashboard:build  # 构建到 dist/dashboard/
```
功能：
- **TradingView K 线图** — 蜡烛图 + 买卖标记 + 指标叠加
- **权益曲线** — 绿色/红色走势
- **P&L 曲线** — 累计盈亏面积图
- **交易对详情页** — `/pair/:pair` 查看单币种图表和交易
- **回测** — 选择策略/交易对/天数，一键回测
- **Walk-Forward 分析** — 滚动窗口评估泛化能力
- **参数优化** — 网格搜索最优参数
- **回测对比** — 2-4 个策略权益曲线叠加比较
- **策略管理** — 查看所有已注册策略、交易对配置、风控参数

### 回测引擎

```bash
# API 回测
curl -X POST http://localhost:3088/api/backtest \
  -H "Content-Type: application/json" \
  -d '{"pair":"WETH/USDC","strategy":"ma_crossover","days":30}'
```

回测指标：总收益、年化收益、Sharpe/Sortino 比率、最大回撤、胜率、盈亏比、权益曲线。

**Walk-Forward 分析**：滚动 train/test 窗口（默认 60/20/10 天），检验策略在样本外的表现。输出一致性比率和拼接权益曲线。

**参数优化**：指定参数范围和步长，网格搜索所有组合，按 Sharpe 排序返回 Top N。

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
- **原子写入** — `.tmp` + rename，Windows 自动 fallback copy
- **数据库事务** — 批量操作一致性
- **数据库迁移** — 自动升级 schema
- 自动保存（每 30 秒 + 关闭时同步写入）
- K线、交易、持仓、快照、信号、每日统计、风控状态、网格订单、统一订单

## 配置

### 环境变量 (.env)

```env
# RPC 节点（模拟模式可留空）
ETH_RPC_URL=https://eth.llamarpc.com
BSC_RPC_URL=https://bsc-dataseed1.binance.org

# 钱包私钥（仅实盘模式需要）
PRIVATE_KEY=

# Binance（可选）
BINANCE_API_KEY=
BINANCE_SECRET=

# Binance 合约（可选，v3 新增）
BINANCE_FUTURES_API_KEY=
BINANCE_FUTURES_SECRET=

# OKX（可选，v3 新增）
OKX_API_KEY=
OKX_SECRET=
OKX_PASSPHRASE=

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
    strategy: combined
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
    threshold: 0.6
  ml:
    modelPath: models/my_model.onnx  # 可选，ONNX 模型路径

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
├── config/
│   ├── schema.ts                # Zod 运行时校验
│   ├── index.ts                 # 配置加载（YAML + 环境变量）
│   └── hot-reload.ts            # 配置热重载（fs.watch + SIGHUP）
├── core/
│   ├── container.ts             # DI 依赖注入容器
│   ├── tokens.ts                # 服务 Token
│   ├── event-bus.ts             # 事件总线
│   └── events.ts                # 事件类型定义
├── shared/
│   └── types.ts                 # 前后端共享的 WsEvent 类型
├── strategies/
│   ├── base-strategy.ts         # 策略基类（async analyze）
│   ├── registry.ts              # 策略注册中心
│   ├── ma-crossover.ts          # MA 均线交叉
│   ├── rsi-strategy.ts          # RSI 策略
│   ├── macd-strategy.ts         # MACD 策略
│   ├── bollinger-strategy.ts    # 布林带策略
│   ├── grid-strategy.ts         # 网格交易
│   ├── combined-strategy.ts     # 组合策略
│   ├── cross-chain-arb.ts       # 跨链套利
│   ├── ml/
│   │   ├── ml-strategy.ts       # ML 集成（统计 + ONNX）
│   │   ├── feature-pipeline.ts  # 特征管道 + 归一化
│   │   └── onnx-inference.ts    # ONNX 推理（可选）
│   ├── sentiment/               # 情绪分析策略
│   └── onchain/                 # 链上巨鲸追踪策略
├── engine/
│   ├── trading-engine.ts        # 核心引擎（EventBus + 策略注册）
│   ├── order-manager.ts         # 订单管理（做多 + 做空）
│   ├── order-state-machine.ts   # 订单状态机 FSM
│   ├── order-reconciler.ts      # 订单对账器
│   ├── risk-manager.ts          # 统一风控（含 ATR/相关性/熔断）
│   └── enhanced-risk-manager.ts # 兼容重导出
├── exchanges/
│   ├── interfaces.ts            # IUnifiedExchangeAdapter 统一接口
│   ├── registry.ts              # 交易所注册中心
│   ├── rate-limiter.ts          # Token Bucket 限速器
│   ├── binance-adapter.ts       # Binance 现货
│   ├── binance-futures-adapter.ts # Binance USDT-M 合约
│   ├── okx-adapter.ts           # OKX 现货+合约
│   └── solana-adapter.ts        # Solana/Jupiter
├── dex/
│   ├── dex-interface.ts         # DEX 适配器接口 + ABI
│   ├── uniswap-v2.ts            # Uniswap V2 / PancakeSwap
│   ├── uniswap-v3.ts            # Uniswap V3
│   ├── price-feed.ts            # 价格服务（REST + WS）
│   ├── ws-price-stream.ts       # WebSocket 流（指数退避重连）
│   └── binance-ws-stream.ts     # Binance K线/成交 WS 适配
├── data/
│   ├── database.ts              # 兼容层（委托到 IDatabase）
│   ├── candle-collector.ts      # K 线采集（REST + WS）
│   ├── indicators.ts            # 技术指标计算
│   └── db/
│       ├── interface.ts         # IDatabase 接口
│       ├── sqlite-adapter.ts    # SQLite 适配器（原子写入）
│       ├── migration-runner.ts  # 数据库迁移
│       └── migrations/          # 迁移脚本
├── backtest/
│   ├── backtest-engine.ts       # 回测引擎 + 指标计算
│   ├── walk-forward.ts          # Walk-Forward 分析引擎
│   ├── parameter-optimizer.ts   # 网格搜索参数优化
│   └── index.ts                 # 导出
├── portfolio/
│   └── portfolio-manager.ts     # 投资组合管理
├── notifications/
│   ├── notification-interface.ts# 通知通道接口
│   ├── notification-registry.ts # 通知注册中心
│   └── channels/                # Telegram/Discord/Slack/Webhook
├── web/
│   ├── dashboard.ts             # Web Dashboard + API + SPA 路由
│   ├── health.ts                # /health + /metrics 端点
│   ├── metrics-collector.ts     # Prometheus 指标收集器
│   └── notification-channel-ws.ts # WebSocket 通知通道
└── utils/
    ├── logger.ts                # 日志（Winston）
    └── types.ts                 # 类型定义

dashboard/                       # React Dashboard
├── src/
│   ├── App.tsx                  # React Router 路由
│   ├── main.tsx                 # 入口（BrowserRouter）
│   ├── components/
│   │   ├── CandlestickChart.tsx # TradingView K 线图
│   │   ├── EquityCurve.tsx      # 权益曲线
│   │   └── PnLChart.tsx         # P&L 面积图
│   ├── pages/
│   │   ├── Overview.tsx         # 总览页
│   │   ├── Backtest.tsx         # 回测 + Walk-Forward + 优化
│   │   ├── BacktestCompare.tsx  # 多策略对比
│   │   ├── Strategies.tsx       # 策略管理
│   │   └── PairDetail.tsx       # 交易对详情图表
│   └── hooks/
│       ├── useWebSocket.ts      # 粒度化 WS 事件
│       └── useApi.ts            # API 请求封装
├── vite.config.ts
└── package.json
```

## 实盘交易

> **警告**: 实盘交易使用真实资金，存在亏损风险。请确保充分了解风险后再使用。

1. 在 `.env` 中填写 `PRIVATE_KEY` 和可靠的 RPC 节点
2. 在 `config.yaml` 中确认交易对和风控参数
3. 运行 `npm run trade`
4. 启动前会有 **10 秒倒计时**，按 Ctrl+C 可取消

## 监控

```bash
# 健康检查
curl http://localhost:3088/health
# {"status":"ok","uptime":12345,"checks":{"database":true,"priceFeed":true,"exchange":true}}

# Prometheus 指标
curl http://localhost:3088/metrics
```

## 开发

```bash
npm test              # 运行 420 个测试（24 个测试文件）
npm run test:watch    # 监听模式
npm run test:coverage # 覆盖率报告
npm run lint          # ESLint 检查
npm run format        # Prettier 格式化
```

## 技术栈

- **语言**: TypeScript / Node.js
- **区块链**: ethers.js v6
- **数据库**: sql.js (SQLite, 纯 JS, 原子写入)
- **配置校验**: Zod v4
- **Web**: Express + WebSocket
- **Dashboard**: React 18 + Vite + lightweight-charts + react-router-dom
- **测试**: Vitest（420 tests）
- **日志**: Winston
- **配置**: YAML + dotenv + 热重载
- **部署**: Docker
- **ML**: ONNX Runtime（可选）

## License

MIT
