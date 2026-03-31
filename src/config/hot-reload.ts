import fs from 'fs';
import YAML from 'yaml';
import { AppConfigSchema, AppConfig } from './schema';
import { getLogger } from '../utils/logger';

/**
 * Start watching a config file for changes.
 *
 * On change:
 * - Re-reads the file
 * - Validates with Zod
 * - If valid: calls the callback with the new config
 * - If invalid: logs an error and keeps the old config
 *
 * Also handles SIGHUP signal (Unix) for manual reload trigger.
 *
 * @param configPath - Path to the YAML config file
 * @param callback - Function called with the new validated config on successful reload
 * @returns A stop function that removes the watcher and signal handler
 */
export function startConfigWatcher(
  configPath: string,
  callback: (newConfig: AppConfig) => void,
): () => void {
  const logger = getLogger();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Attempt to reload and validate the config file.
   */
  function reloadConfig(): void {
    try {
      logger.info(`Reloading config from: ${configPath}`);

      if (!fs.existsSync(configPath)) {
        logger.error(`Config file not found during reload: ${configPath}`);
        return;
      }

      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = YAML.parse(raw);

      const result = AppConfigSchema.safeParse(parsed);
      if (!result.success) {
        const issues = result.error.issues
          .map((issue: any) => `  - ${issue.path.join('.')}: ${issue.message}`)
          .join('\n');
        logger.error(`Config validation failed during hot-reload:\n${issues}`);
        return;
      }

      logger.info('Config hot-reload successful');
      callback(result.data);
    } catch (err: any) {
      logger.error(`Config hot-reload error: ${err.message}`);
    }
  }

  // ---- File watcher ----
  let watcher: fs.FSWatcher | null = null;
  try {
    watcher = fs.watch(configPath, (eventType) => {
      if (eventType === 'change') {
        // Debounce: wait 300ms after the last change event before reloading
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          reloadConfig();
        }, 300);
      }
    });

    watcher.on('error', (err) => {
      logger.error(`Config file watcher error: ${err.message}`);
    });

    logger.info(`Config file watcher started for: ${configPath}`);
  } catch (err: any) {
    logger.error(`Failed to start config file watcher: ${err.message}`);
  }

  // ---- SIGHUP handler (Unix manual reload trigger) ----
  const sighupHandler = () => {
    logger.info('Received SIGHUP signal, reloading config...');
    reloadConfig();
  };

  // SIGHUP is not available on Windows, so guard with try/catch
  let sighupRegistered = false;
  try {
    process.on('SIGHUP', sighupHandler);
    sighupRegistered = true;
  } catch {
    // SIGHUP not supported on this platform
  }

  // ---- Return stop function ----
  return () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (watcher) {
      watcher.close();
      watcher = null;
    }

    if (sighupRegistered) {
      try {
        process.removeListener('SIGHUP', sighupHandler);
      } catch {
        // Ignore removal errors
      }
    }

    logger.info('Config file watcher stopped');
  };
}
