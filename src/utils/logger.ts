import winston from 'winston';
import path from 'path';
import fs from 'fs';

let _logger: winston.Logger | null = null;

export function initLogger(level: string = 'info', logFile: string = 'logs/trader.log', toConsole: boolean = true): winston.Logger {
  if (_logger) return _logger;

  const logDir = path.dirname(logFile);
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }

  const transports: winston.transport[] = [
    new winston.transports.File({
      filename: logFile,
      maxsize: 50 * 1024 * 1024, // 50MB
      maxFiles: 30,
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
    }),
    new winston.transports.File({
      filename: logFile.replace('.log', '.error.log'),
      level: 'error',
      maxsize: 50 * 1024 * 1024,
      maxFiles: 10,
    }),
  ];

  if (toConsole) {
    transports.push(
      new winston.transports.Console({
        format: winston.format.combine(
          winston.format.colorize(),
          winston.format.timestamp({ format: 'HH:mm:ss' }),
          winston.format.printf(({ timestamp, level, message, ...meta }) => {
            const metaStr = Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
            return `${timestamp} ${level}: ${message}${metaStr}`;
          })
        ),
      })
    );
  }

  _logger = winston.createLogger({
    level,
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json()
    ),
    transports,
  });

  return _logger;
}

export function getLogger(): winston.Logger {
  if (!_logger) return initLogger();
  return _logger;
}
