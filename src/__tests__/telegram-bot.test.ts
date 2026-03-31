import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TelegramBot } from '../notifications/channels/telegram-bot';
import type { TelegramBotConfig, BotCommand } from '../notifications/channels/telegram-bot';

describe('TelegramBot', () => {
  const defaultConfig: TelegramBotConfig = {
    botToken: 'test-token-123',
    authorizedChatIds: ['111', '222'],
  };

  let bot: TelegramBot;

  beforeEach(() => {
    bot = new TelegramBot(defaultConfig);
  });

  /* ------------------------------------------------------------------ */
  /*  Constructor & defaults                                             */
  /* ------------------------------------------------------------------ */

  describe('constructor', () => {
    it('sets default pollingIntervalMs to 3000', () => {
      expect(bot.getConfig().pollingIntervalMs).toBe(3000);
    });

    it('uses provided pollingIntervalMs', () => {
      const custom = new TelegramBot({ ...defaultConfig, pollingIntervalMs: 5000 });
      expect(custom.getConfig().pollingIntervalMs).toBe(5000);
    });

    it('stores botToken and authorizedChatIds', () => {
      const cfg = bot.getConfig();
      expect(cfg.botToken).toBe('test-token-123');
      expect(cfg.authorizedChatIds).toEqual(['111', '222']);
    });

    it('registers /help as a built-in command', () => {
      const cmds = bot.getCommands();
      expect(cmds.some((c) => c.command === 'help')).toBe(true);
    });
  });

  /* ------------------------------------------------------------------ */
  /*  Authorization                                                      */
  /* ------------------------------------------------------------------ */

  describe('isAuthorized', () => {
    it('returns true for an authorized chat ID', () => {
      expect(bot.isAuthorized('111')).toBe(true);
    });

    it('returns false for an unauthorized chat ID', () => {
      expect(bot.isAuthorized('999')).toBe(false);
    });
  });

  /* ------------------------------------------------------------------ */
  /*  processMessage                                                     */
  /* ------------------------------------------------------------------ */

  describe('processMessage', () => {
    it('returns unauthorized message for unknown chat ID', async () => {
      const result = await bot.processMessage('999', '/help');
      expect(result).toBe('Unauthorized. Your chat ID is not in the allowed list.');
    });

    it('/help lists all registered commands', async () => {
      const result = await bot.processMessage('111', '/help');
      expect(result).toContain('Available commands:');
      expect(result).toContain('/help');
    });

    it('returns error for unknown command', async () => {
      const result = await bot.processMessage('111', '/foobar');
      expect(result).toBe('Unknown command: /foobar. Send /help for available commands.');
    });

    it('returns prompt for non-command text', async () => {
      const result = await bot.processMessage('111', 'just some text');
      expect(result).toBe('Unknown input. Send /help for available commands.');
    });

    it('executes handler for a valid command', async () => {
      bot.registerCommand({
        command: 'ping',
        description: 'Ping',
        handler: async () => 'pong',
      });
      const result = await bot.processMessage('111', '/ping');
      expect(result).toBe('pong');
    });

    it('passes arguments to the handler', async () => {
      bot.registerCommand({
        command: 'echo',
        description: 'Echo args',
        handler: async (_chatId, args) => `echo: ${args}`,
      });
      const result = await bot.processMessage('111', '/echo hello world');
      expect(result).toBe('echo: hello world');
    });

    it('passes empty string when command has no args', async () => {
      bot.registerCommand({
        command: 'noargs',
        description: 'No args',
        handler: async (_chatId, args) => `args=[${args}]`,
      });
      const result = await bot.processMessage('111', '/noargs');
      expect(result).toBe('args=[]');
    });

    it('returns error message when handler throws', async () => {
      bot.registerCommand({
        command: 'fail',
        description: 'Always fails',
        handler: async () => {
          throw new Error('handler exploded');
        },
      });
      const result = await bot.processMessage('111', '/fail');
      expect(result).toBe('Error: handler exploded');
    });

    it('returns error with "Unknown error" when handler throws non-Error', async () => {
      bot.registerCommand({
        command: 'fail2',
        description: 'Throws string',
        handler: async () => {
          throw 'raw string';
        },
      });
      const result = await bot.processMessage('111', '/fail2');
      expect(result).toBe('Error: Unknown error');
    });
  });

  /* ------------------------------------------------------------------ */
  /*  registerCommand / removeCommand / getCommands                      */
  /* ------------------------------------------------------------------ */

  describe('registerCommand', () => {
    it('adds a custom command', () => {
      bot.registerCommand({
        command: 'custom',
        description: 'Custom cmd',
        handler: async () => 'ok',
      });
      expect(bot.getCommands().some((c) => c.command === 'custom')).toBe(true);
    });

    it('overwrites an existing command with the same name', async () => {
      bot.registerCommand({
        command: 'dup',
        description: 'v1',
        handler: async () => 'v1',
      });
      bot.registerCommand({
        command: 'dup',
        description: 'v2',
        handler: async () => 'v2',
      });
      const result = await bot.processMessage('111', '/dup');
      expect(result).toBe('v2');
    });
  });

  describe('removeCommand', () => {
    it('removes an existing command and returns true', () => {
      bot.registerCommand({ command: 'tmp', description: 'temp', handler: async () => '' });
      expect(bot.removeCommand('tmp')).toBe(true);
      expect(bot.getCommands().some((c) => c.command === 'tmp')).toBe(false);
    });

    it('returns false for a non-existent command', () => {
      expect(bot.removeCommand('nonexistent')).toBe(false);
    });
  });

  describe('getCommands', () => {
    it('returns all registered commands', () => {
      bot.registerCommand({ command: 'a', description: 'A', handler: async () => '' });
      bot.registerCommand({ command: 'b', description: 'B', handler: async () => '' });
      const cmds = bot.getCommands();
      // help + a + b
      expect(cmds.length).toBe(3);
      expect(cmds.map((c) => c.command)).toContain('a');
      expect(cmds.map((c) => c.command)).toContain('b');
      expect(cmds.map((c) => c.command)).toContain('help');
    });
  });

  /* ------------------------------------------------------------------ */
  /*  Lifecycle: start / stop / isRunning                                */
  /* ------------------------------------------------------------------ */

  describe('start / stop / isRunning', () => {
    it('is not running initially', () => {
      expect(bot.isRunning()).toBe(false);
    });

    it('start() sets running to true', () => {
      bot.start();
      expect(bot.isRunning()).toBe(true);
    });

    it('stop() sets running to false', () => {
      bot.start();
      bot.stop();
      expect(bot.isRunning()).toBe(false);
    });
  });

  /* ------------------------------------------------------------------ */
  /*  Polling state                                                      */
  /* ------------------------------------------------------------------ */

  describe('lastUpdateId', () => {
    it('defaults to 0', () => {
      expect(bot.getLastUpdateId()).toBe(0);
    });

    it('setLastUpdateId / getLastUpdateId round-trips', () => {
      bot.setLastUpdateId(42);
      expect(bot.getLastUpdateId()).toBe(42);
    });
  });

  /* ------------------------------------------------------------------ */
  /*  registerTradingCommands                                            */
  /* ------------------------------------------------------------------ */

  describe('registerTradingCommands', () => {
    it('/status calls getStatus handler', async () => {
      const getStatus = vi.fn().mockResolvedValue('All systems go');
      bot.registerTradingCommands({ getStatus });
      const result = await bot.processMessage('111', '/status');
      expect(getStatus).toHaveBeenCalled();
      expect(result).toBe('All systems go');
    });

    it('/positions calls getPositions handler', async () => {
      const getPositions = vi.fn().mockResolvedValue('BTC: long 0.5');
      bot.registerTradingCommands({ getPositions });
      const result = await bot.processMessage('111', '/positions');
      expect(getPositions).toHaveBeenCalled();
      expect(result).toBe('BTC: long 0.5');
    });

    it('/close with args calls closePosition with pair', async () => {
      const closePosition = vi.fn().mockResolvedValue('Closed WETH/USDC');
      bot.registerTradingCommands({ closePosition });
      const result = await bot.processMessage('111', '/close WETH/USDC');
      expect(closePosition).toHaveBeenCalledWith('WETH/USDC');
      expect(result).toBe('Closed WETH/USDC');
    });

    it('/close without args returns usage message', async () => {
      const closePosition = vi.fn().mockResolvedValue('done');
      bot.registerTradingCommands({ closePosition });
      const result = await bot.processMessage('111', '/close');
      expect(closePosition).not.toHaveBeenCalled();
      expect(result).toBe('Usage: /close <pair> (e.g., /close WETH/USDC)');
    });

    it('/pause calls pause handler', async () => {
      const pause = vi.fn().mockResolvedValue('Trading paused');
      bot.registerTradingCommands({ pause });
      const result = await bot.processMessage('111', '/pause');
      expect(pause).toHaveBeenCalled();
      expect(result).toBe('Trading paused');
    });

    it('/resume calls resume handler', async () => {
      const resume = vi.fn().mockResolvedValue('Trading resumed');
      bot.registerTradingCommands({ resume });
      const result = await bot.processMessage('111', '/resume');
      expect(resume).toHaveBeenCalled();
      expect(result).toBe('Trading resumed');
    });

    it('/report calls getReport handler', async () => {
      const getReport = vi.fn().mockResolvedValue('PnL: +5.2%');
      bot.registerTradingCommands({ getReport });
      const result = await bot.processMessage('111', '/report');
      expect(getReport).toHaveBeenCalled();
      expect(result).toBe('PnL: +5.2%');
    });

    it('/set stoploss <pair> <price> calls setStopLoss', async () => {
      const setStopLoss = vi.fn().mockResolvedValue('Stop loss set');
      bot.registerTradingCommands({ setStopLoss });
      const result = await bot.processMessage('111', '/set stoploss BTC/USDT 50000');
      expect(setStopLoss).toHaveBeenCalledWith('BTC/USDT', 50000);
      expect(result).toBe('Stop loss set');
    });

    it('/set without proper args returns usage', async () => {
      const setStopLoss = vi.fn().mockResolvedValue('ok');
      bot.registerTradingCommands({ setStopLoss });
      const result = await bot.processMessage('111', '/set');
      expect(setStopLoss).not.toHaveBeenCalled();
      expect(result).toBe('Usage: /set stoploss <pair> <price>');
    });

    it('/set with wrong subcommand returns usage', async () => {
      const setStopLoss = vi.fn().mockResolvedValue('ok');
      bot.registerTradingCommands({ setStopLoss });
      const result = await bot.processMessage('111', '/set takeprofit BTC/USDT 60000');
      expect(setStopLoss).not.toHaveBeenCalled();
      expect(result).toBe('Usage: /set stoploss <pair> <price>');
    });

    it('/set stoploss with invalid price returns error', async () => {
      const setStopLoss = vi.fn().mockResolvedValue('ok');
      bot.registerTradingCommands({ setStopLoss });
      const result = await bot.processMessage('111', '/set stoploss BTC/USDT abc');
      expect(setStopLoss).not.toHaveBeenCalled();
      expect(result).toBe('Invalid price');
    });

    it('/set stoploss with missing price returns usage', async () => {
      const setStopLoss = vi.fn().mockResolvedValue('ok');
      bot.registerTradingCommands({ setStopLoss });
      const result = await bot.processMessage('111', '/set stoploss BTC/USDT');
      expect(setStopLoss).not.toHaveBeenCalled();
      expect(result).toBe('Usage: /set stoploss <pair> <price>');
    });

    it('only registers commands for provided handlers', () => {
      bot.registerTradingCommands({ getStatus: async () => 'ok' });
      const cmds = bot.getCommands().map((c) => c.command);
      expect(cmds).toContain('status');
      expect(cmds).not.toContain('positions');
      expect(cmds).not.toContain('close');
      expect(cmds).not.toContain('pause');
      expect(cmds).not.toContain('resume');
      expect(cmds).not.toContain('report');
      expect(cmds).not.toContain('set');
    });

    it('registers all commands when all handlers provided', () => {
      bot.registerTradingCommands({
        getStatus: async () => '',
        getPositions: async () => '',
        closePosition: async () => '',
        pause: async () => '',
        resume: async () => '',
        getReport: async () => '',
        setStopLoss: async () => '',
      });
      const cmds = bot.getCommands().map((c) => c.command);
      expect(cmds).toContain('help');
      expect(cmds).toContain('status');
      expect(cmds).toContain('positions');
      expect(cmds).toContain('close');
      expect(cmds).toContain('pause');
      expect(cmds).toContain('resume');
      expect(cmds).toContain('report');
      expect(cmds).toContain('set');
    });
  });
});
