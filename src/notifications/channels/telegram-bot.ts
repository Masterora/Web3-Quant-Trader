/**
 * Interactive Telegram Bot using long-polling via Telegram Bot API.
 *
 * This class handles command registration, authorization, and message processing.
 * Actual HTTP transport (sendMessage / getUpdates) is NOT embedded in this class;
 * the polling loop and sending are expected to be wired externally so that the
 * core logic remains fully testable without network calls.
 */

export interface TelegramBotConfig {
  botToken: string;
  authorizedChatIds: string[];
  pollingIntervalMs?: number;
}

export interface BotCommand {
  command: string;
  description: string;
  handler: (chatId: string, args: string) => Promise<string>;
}

export class TelegramBot {
  private config: Required<TelegramBotConfig>;
  private commands: Map<string, BotCommand> = new Map();
  private running: boolean = false;
  private lastUpdateId: number = 0;

  constructor(config: TelegramBotConfig) {
    this.config = {
      botToken: config.botToken,
      authorizedChatIds: config.authorizedChatIds,
      pollingIntervalMs: config.pollingIntervalMs ?? 3000,
    };

    this.registerBuiltinCommands();
  }

  /* ------------------------------------------------------------------ */
  /*  Built-in commands                                                  */
  /* ------------------------------------------------------------------ */

  private registerBuiltinCommands(): void {
    this.registerCommand({
      command: 'help',
      description: 'List available commands',
      handler: async () => {
        const cmds = Array.from(this.commands.values())
          .map((c) => `/${c.command} - ${c.description}`)
          .join('\n');
        return `Available commands:\n${cmds}`;
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Command management                                                 */
  /* ------------------------------------------------------------------ */

  registerCommand(cmd: BotCommand): void {
    this.commands.set(cmd.command, cmd);
  }

  removeCommand(command: string): boolean {
    return this.commands.delete(command);
  }

  getCommands(): BotCommand[] {
    return Array.from(this.commands.values());
  }

  /* ------------------------------------------------------------------ */
  /*  Authorization                                                      */
  /* ------------------------------------------------------------------ */

  isAuthorized(chatId: string): boolean {
    return this.config.authorizedChatIds.includes(chatId);
  }

  /* ------------------------------------------------------------------ */
  /*  Message processing                                                 */
  /* ------------------------------------------------------------------ */

  async processMessage(chatId: string, text: string): Promise<string | null> {
    if (!this.isAuthorized(chatId)) {
      return 'Unauthorized. Your chat ID is not in the allowed list.';
    }

    const match = text.match(/^\/(\w+)\s*(.*)?$/);
    if (!match) {
      return 'Unknown input. Send /help for available commands.';
    }

    const [, command, args] = match;
    const cmd = this.commands.get(command);
    if (!cmd) {
      return `Unknown command: /${command}. Send /help for available commands.`;
    }

    try {
      return await cmd.handler(chatId, (args || '').trim());
    } catch (err: any) {
      return `Error: ${err.message || 'Unknown error'}`;
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Lifecycle                                                          */
  /* ------------------------------------------------------------------ */

  isRunning(): boolean {
    return this.running;
  }

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  /* ------------------------------------------------------------------ */
  /*  Polling state                                                      */
  /* ------------------------------------------------------------------ */

  getLastUpdateId(): number {
    return this.lastUpdateId;
  }

  setLastUpdateId(id: number): void {
    this.lastUpdateId = id;
  }

  getConfig(): Readonly<Required<TelegramBotConfig>> {
    return this.config;
  }

  /* ------------------------------------------------------------------ */
  /*  Trading-specific command registration                              */
  /* ------------------------------------------------------------------ */

  registerTradingCommands(handlers: {
    getStatus?: () => Promise<string>;
    getPositions?: () => Promise<string>;
    closePosition?: (pair: string) => Promise<string>;
    pause?: () => Promise<string>;
    resume?: () => Promise<string>;
    getReport?: () => Promise<string>;
    setStopLoss?: (pair: string, price: number) => Promise<string>;
  }): void {
    if (handlers.getStatus) {
      this.registerCommand({
        command: 'status',
        description: 'Show current status',
        handler: async () => handlers.getStatus!(),
      });
    }

    if (handlers.getPositions) {
      this.registerCommand({
        command: 'positions',
        description: 'List open positions',
        handler: async () => handlers.getPositions!(),
      });
    }

    if (handlers.closePosition) {
      this.registerCommand({
        command: 'close',
        description: 'Close position: /close <pair>',
        handler: async (_: string, args: string) => {
          if (!args) return 'Usage: /close <pair> (e.g., /close WETH/USDC)';
          return handlers.closePosition!(args);
        },
      });
    }

    if (handlers.pause) {
      this.registerCommand({
        command: 'pause',
        description: 'Pause trading',
        handler: async () => handlers.pause!(),
      });
    }

    if (handlers.resume) {
      this.registerCommand({
        command: 'resume',
        description: 'Resume trading',
        handler: async () => handlers.resume!(),
      });
    }

    if (handlers.getReport) {
      this.registerCommand({
        command: 'report',
        description: 'Get daily report',
        handler: async () => handlers.getReport!(),
      });
    }

    if (handlers.setStopLoss) {
      this.registerCommand({
        command: 'set',
        description: 'Set parameter: /set stoploss <pair> <price>',
        handler: async (_: string, args: string) => {
          const parts = args.split(/\s+/);
          if (parts.length < 3 || parts[0] !== 'stoploss') {
            return 'Usage: /set stoploss <pair> <price>';
          }
          const pair = parts[1];
          const price = parseFloat(parts[2]);
          if (isNaN(price)) return 'Invalid price';
          return handlers.setStopLoss!(pair, price);
        },
      });
    }
  }
}
