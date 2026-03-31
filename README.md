# Web3 Quant Trader v5.0.0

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

## v5.0.0 新增功能

### 全模块运行时接线（零死代码）

- **真正的 DI 容器接线** — 所有 v4 模块（GracefulShutdown、Heartbeat、StateCheckpoint、AdaptiveThrottle、DegradedMode、AlertEscalation、AuthManager、ApiKeyManager、AccountManager、VaR/CVaR、Reports、TelegramBot）全部在 `index.ts` 中启动，**零死代码**
- **Alpha 策略集成** — AlphaStrategy 包装 SignalAggregator，注册为 `alpha_composite` 可执行策略
- **Auth 中间件** — JWT Bearer + API Key + 旧密码兼容，/health /metrics 免认证
- **新 API 端点** — /api/auth/login, /api/accounts, /api/risk/var, /api/risk/analytics, /api/alpha/factors, /api/api-keys 等 ~30 个端点
- **VaR 分析服务** — 定期计算 VaR/CVaR + Portfolio Analytics，EventBus 广播 + API 暴露

### DeFi 高级功能

- **MEV 防护 DEX 包装器** — 滑点估算 + 三明治攻击检测 + Flashbots 私有交易池
- **闪电贷套利** — 跨 DEX 价差检测 + Aave V3 闪电贷编码 + 盈利性计算（含 gas + 手续费）
- **多 DEX 聚合器** — 并行报价 + gas 调整最优路由 + 拆单优化（greedy split）
- **LP 做市策略** — Uniswap V3 集中流动性：ATR 自动区间、偏离再平衡、无常损失计算、手续费收割

### 量化深度（Bonus）

- **蒙特卡洛模拟** — Bootstrap + GBM 路径、置信区间、破产概率、可复现种子
- **风险预算管理** — equal_risk / inverse_vol / manual 三种分配法、日度风险追踪
- **相关性矩阵** — Pearson NxN + PCA 特征分解 + 市场 regime 检测
- **协整分析** — Engle-Granger 检验 + ADF 统计 + 半衰期 + 配对排名
- **滑点引擎** — √impact 模型 + 自适应容忍度 + 历史填充追踪

### v4.0.0 功能（全部保留并已接线）

- **优雅停机** — 按优先级执行 shutdown handlers，30s 超时强制退出
- **心跳 + 看门狗** — 主循环卡死检测，超时自动告警
- **断点续跑** — 每轮 mainLoop 写 checkpoint，崩溃后从中断处继续
- **自适应限仓降频** — 胜率下降自动缩仓降频：>60% 正常、40-60% 缩 30%、<40% 缩 70%、<20% 暂停
- **降级模式** — 价格源/交易所/数据库故障独立降级，自动从只平仓→暂停→恢复
- **结构化日志** — JSON 格式，自动脱敏 apiKey/secret/password/token
- **告警升级** — Level 1 Telegram/Discord → Level 2 钉钉 → Level 3 邮件，5 分钟去重
- **多因子 Alpha 框架** — 5 个内置因子：动量、均值回归、波动率、成交量、资金费率
- **信号聚合器** — 多因子加权聚合 + 信号衰减 + 冲突检测（强分歧→HOLD）
- **Funding Rate 套利** — 正 funding 做空合约+做多现货，负 funding 反向，delta neutral
- **自适应参数** — 每 N 笔交易后 Nelder-Mead 微调参数，浮动不超过 ±30%
- **Tick 级高频框架** — 基于 WS tick 数据，订单簿 imbalance 检测 + 成交流分析
- **策略模板引擎** — JSON 定义节点（指标/条件/信号）+ 边（数据流）→ 可执行策略
- **多账户管理** — 每账户独立风控 + 全局风控叠加，支持 enable/disable
- **组合级 VaR/CVaR** — 历史模拟法 + 参数法 VaR (95%/99%)、条件 VaR (Expected Shortfall)
- **JWT 认证** — SHA-256 密码哈希、HMAC-SHA256 Token 签发/刷新、admin/viewer 角色
- **API Key 管理** — `wqt_` 前缀密钥生成/撤销、IP 白名单、读/交易/管理权限
- **交互式 Telegram Bot** — /status /positions /close /pause /resume /report /set stoploss
- **日/周/月报生成** — Markdown 格式，含 P&L、胜率、盈亏比、基准对比、Top 交易
- **钉钉通知** — 钉钉机器人 Webhook
- **邮件通知** — 内置 SMTP 客户端

## 功能

### 交易策略（15 种）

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
| **Funding Rate Arb** | Funding Rate delta neutral 套利 | `funding_rate_arb` | v4 新增 |
| **Template** | JSON 模板自定义策略 | `template:golden_cross` | v4 新增 |
| **Alpha Composite** | 多因子 Alpha 框架聚合策略 | `alpha_composite` | v5 新增 |
| **Flash Loan Arb** | 跨 DEX 闪电贷原子套利 | `flash_loan_arb` | v5 新增 |
| **LP Market Making** | Uniswap V3 集中流动性做市 | `lp_market_making` | v5 新增 |

### 多因子 Alpha 框架

| 因子 | 类别 | 信号范围 |
|------|------|----------|
| Momentum | 动量 | RSI + MACD 复合 → -1~+1 |
| Mean Reversion | 均值回归 | Bollinger %B + Z-score → -1~+1 |
| Volatility | 波动率 | ATR 比率 → 高波负值、低波正值 |
| Volume | 成交量 | OBV 斜率 + VWAP 偏离 → -1~+1 |
| Funding Rate | 基本面 | 资金费率偏离 → -1~+1 |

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
- **自适应限仓** — 胜率/连亏阶梯式缩仓降频 (v4)
- **降级模式** — 故障独立降级，自动恢复 (v4)
- **组合 VaR/CVaR** — 历史模拟 + 参数法风险度量 (v4)
- **风险预算管理** — equal_risk/inverse_vol/manual 分配 + 日度追踪 (v5)
- **蒙特卡洛模拟** — Bootstrap + GBM 路径生成、置信区间、破产概率 (v5)
- **相关性矩阵** — Pearson NxN + PCA 特征分解 + regime 检测 (v5)
- **协整分析** — Engle-Granger 检验 + ADF + 半衰期 (v5)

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

### 通知（6 个渠道）

在 `.env` 中配置即自动启用：

| 渠道 | 环境变量 |
|------|----------|
| Telegram | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` |
| Discord | `DISCORD_WEBHOOK_URL` |
| Slack | `SLACK_WEBHOOK_URL` |
| 自定义 Webhook | `NOTIFICATION_WEBHOOK_URL` |
| 钉钉 | `DINGTALK_WEBHOOK_URL` + `DINGTALK_SECRET` |
| 邮件 | `EMAIL_HOST` + `EMAIL_PORT` + `EMAIL_USER` + `EMAIL_PASS` |

交易执行、风控警报会自动推送到所有已配置的渠道。告警升级：info → warning (+钉钉) → critical (+邮件)。

### 数据存储

- SQLite (sql.js)，纯 JS 实现，无需编译
- **原子写入** — `.tmp` + rename，Windows 自动 fallback copy
- **数据库事务** — 批量操作一致性
- **数据库迁移** — 自动升级 schema
- 自动保存（每 30 秒 + 关闭时同步写入）
- K线、交易、持仓、快照、信号、每日统计、风控状态、网格订单、统一订单、检查点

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
DINGTALK_WEBHOOK_URL=
DINGTALK_SECRET=
EMAIL_HOST=
EMAIL_PORT=465
EMAIL_USER=
EMAIL_PASS=
EMAIL_TO=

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
├── index.ts                       # 入口（DI 容器 + 模块注册）
├── config/
│   ├── schema.ts                  # Zod 运行时校验
│   ├── index.ts                   # 配置加载（YAML + 环境变量）
│   └── hot-reload.ts              # 配置热重载（fs.watch + SIGHUP）
├── core/
│   ├── container.ts               # DI 依赖注入容器（resolveAll）
│   ├── tokens.ts                  # 服务 Token
│   ├── event-bus.ts               # 事件总线
│   └── events.ts                  # 事件类型定义
├── shared/
│   └── types.ts                   # 前后端共享 WsEvent 类型
├── alpha/                         # v4: 多因子 Alpha 框架
│   ├── factor.ts                  # IAlphaFactor 接口
│   ├── factor-registry.ts         # 因子注册中心
│   ├── signal-aggregator.ts       # 多因子信号聚合
│   ├── math-utils.ts              # 指标计算工具
│   └── factors/                   # 5 个内置因子
│       ├── momentum-factor.ts
│       ├── mean-reversion-factor.ts
│       ├── volatility-factor.ts
│       ├── volume-factor.ts
│       └── funding-rate-factor.ts
├── strategies/
│   ├── base-strategy.ts           # 策略基类（async analyze）
│   ├── registry.ts                # 策略注册中心
│   ├── template-engine.ts         # v4: JSON 策略模板引擎
│   ├── funding-rate-arb.ts        # v4: Funding Rate 套利
│   ├── adaptive-params.ts         # v4: 自适应参数
│   ├── tick-framework.ts          # v4: Tick 级高频框架
│   ├── templates/                 # v4: 预置策略模板
│   │   ├── golden-cross.json
│   │   ├── rsi-divergence.json
│   │   └── breakout-pullback.json
│   ├── ma-crossover.ts            # MA 均线交叉
│   ├── rsi-strategy.ts            # RSI 策略
│   ├── macd-strategy.ts           # MACD 策略
│   ├── bollinger-strategy.ts      # 布林带策略
│   ├── grid-strategy.ts           # 网格交易
│   ├── combined-strategy.ts       # 组合策略
│   ├── cross-chain-arb.ts         # 跨链套利
│   ├── cointegration.ts           # v5: 协整分析
│   ├── flash-loan-arb.ts          # v5: 闪电贷套利
│   ├── lp-market-making.ts        # v5: LP 做市策略
│   ├── alpha-strategy.ts          # v5: Alpha 因子聚合策略
│   ├── ml/                        # ML 集成
│   ├── sentiment/                 # 情绪分析
│   └── onchain/                   # 链上巨鲸追踪
├── engine/
│   ├── trading-engine.ts          # 核心引擎（EventBus + 策略）
│   ├── order-manager.ts           # 订单管理
│   ├── order-state-machine.ts     # 订单状态机 FSM
│   ├── order-reconciler.ts        # 订单对账器
│   ├── risk-manager.ts            # 统一风控 + DB 持久化
│   ├── adaptive-throttle.ts       # v4: 自适应限仓降频
│   └── degraded-mode.ts           # v4: 降级模式管理
├── exchanges/
│   ├── interfaces.ts              # IUnifiedExchangeAdapter
│   ├── registry.ts                # 交易所注册中心
│   ├── rate-limiter.ts            # Token Bucket 限速
│   ├── binance-adapter.ts         # Binance 现货
│   ├── binance-futures-adapter.ts # Binance USDT-M 合约
│   ├── okx-adapter.ts             # OKX 现货+合约
│   └── solana-adapter.ts          # Solana/Jupiter
├── accounts/                      # v4: 多账户管理
│   ├── account.ts                 # IAccount 接口
│   ├── account-manager.ts         # 多账户管理器
│   └── account-registry.ts        # 从 config 加载账户
├── risk/                          # v4+v5: 组合级风控
│   ├── var-calculator.ts          # VaR/CVaR 计算
│   ├── portfolio-analytics.ts     # Sharpe/Sortino/Calmar
│   ├── funding-monitor.ts         # Funding Rate 监控
│   ├── risk-budget.ts             # v5: 风险预算管理
│   ├── risk-analytics-service.ts  # v5: 定期 VaR + Analytics 服务
│   └── correlation-matrix.ts      # v5: 相关性矩阵 + PCA
├── process/                       # v4: 进程管理
│   ├── lifecycle.ts               # 优雅停机
│   ├── heartbeat.ts               # 心跳 + 看门狗
│   └── state-checkpoint.ts        # 断点续跑
├── reports/                       # v4: 报告系统
│   ├── report-generator.ts        # 日/周/月报生成
│   ├── benchmark.ts               # vs BTC/ETH 基准对比
│   └── scheduler.ts               # 报告调度器
├── dex/
│   ├── dex-interface.ts           # DEX 适配器接口
│   ├── uniswap-v2.ts              # Uniswap V2 / PancakeSwap
│   ├── uniswap-v3.ts              # Uniswap V3
│   ├── uniswap-v3-lp.ts           # v5: Uniswap V3 LP 管理
│   ├── price-feed.ts              # 价格服务（REST + WS）
│   ├── ws-price-stream.ts         # WebSocket 流
│   ├── binance-ws-stream.ts       # Binance WS 适配
│   ├── mev-protection.ts          # v5: MEV 防护（三明治检测 + Flashbots）
│   ├── slippage-engine.ts         # v5: 滑点估算引擎
│   ├── mev-dex-wrapper.ts         # v5: MEV 防护 DEX 包装器
│   ├── flash-loan-executor.ts     # v5: 闪电贷执行器
│   └── aggregator.ts              # v5: 多 DEX 聚合器
├── data/
│   ├── database.ts                # 兼容层
│   ├── candle-collector.ts        # K 线采集
│   ├── indicators.ts              # 技术指标计算
│   └── db/
│       ├── interface.ts           # IDatabase 接口
│       ├── sqlite-adapter.ts      # SQLite 适配器
│       ├── migration-runner.ts    # 数据库迁移
│       └── migrations/            # 迁移脚本
├── backtest/
│   ├── backtest-engine.ts         # 回测引擎
│   ├── walk-forward.ts            # Walk-Forward 分析
│   ├── parameter-optimizer.ts     # 网格搜索优化
│   ├── monte-carlo.ts             # v5: 蒙特卡洛模拟
│   └── index.ts                   # 导出
├── portfolio/
│   └── portfolio-manager.ts       # 投资组合（带缓存）
├── notifications/
│   ├── notification-interface.ts  # 通知通道接口
│   ├── notification-registry.ts   # 通知注册中心
│   ├── notifier.ts                # 通知代理（→ Registry）
│   ├── alert-escalation.ts        # v4: 告警升级
│   └── channels/
│       ├── telegram-channel.ts    # Telegram
│       ├── telegram-bot.ts        # v4: 交互式 Bot
│       ├── discord-channel.ts     # Discord
│       ├── slack-channel.ts       # Slack
│       ├── webhook-channel.ts     # 自定义 Webhook
│       ├── dingtalk-channel.ts    # v4: 钉钉
│       └── email-channel.ts       # v4: SMTP 邮件
├── web/
│   ├── dashboard.ts               # Web Dashboard + API
│   ├── health.ts                  # /health + /metrics
│   ├── metrics-collector.ts       # Prometheus 指标
│   ├── notification-channel-ws.ts # WebSocket 通知
│   ├── auth.ts                    # v4: JWT 认证
│   ├── api-keys.ts                # v4: API Key 管理
│   ├── auth-middleware.ts         # v5: Auth 中间件
│   └── api-routes.ts              # v5: API 路由（~30 端点）
└── utils/
    ├── logger.ts                  # 日志（Winston）
    ├── structured-logger.ts       # v4: JSON 结构化日志
    └── types.ts                   # 类型定义

dashboard/                         # React Dashboard
├── src/
│   ├── App.tsx                    # React Router 路由
│   ├── pages/                     # 5 个页面
│   ├── components/                # TradingView + 图表组件
│   └── hooks/                     # WebSocket + API hooks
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
npm test              # 运行 1567 个测试（59 个测试文件）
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
- **测试**: Vitest（1567 tests, 59 files）
- **日志**: Winston + JSON 结构化日志
- **配置**: YAML + dotenv + 热重载
- **部署**: Docker
- **ML**: ONNX Runtime（可选）
- **认证**: JWT (HMAC-SHA256) + API Key

## License

MIT
