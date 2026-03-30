import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import dotenv from 'dotenv';
import { AppConfigSchema, AppConfig } from './schema';

dotenv.config();

// ---- Env Var Resolution ----

function resolveEnvVars(value: string): string {
  return value.replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] || '');
}

function resolveEnvRecursive(obj: any): any {
  if (typeof obj === 'string') {
    return resolveEnvVars(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map(resolveEnvRecursive);
  }
  if (typeof obj === 'object' && obj !== null) {
    const result: any = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = resolveEnvRecursive(value);
    }
    return result;
  }
  return obj;
}

// ---- Config Singleton ----

let _config: AppConfig | null = null;

export function loadConfig(configPath?: string): AppConfig {
  if (_config) return _config;

  const cfgPath = configPath || path.join(process.cwd(), 'config.yaml');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Configuration file not found: ${cfgPath}`);
  }

  const raw = fs.readFileSync(cfgPath, 'utf-8');
  const parsed = YAML.parse(raw);
  const resolved = resolveEnvRecursive(parsed);

  // Validate and apply defaults via Zod
  const result = AppConfigSchema.safeParse(resolved);
  if (!result.success) {
    const issues = result.error.issues
      .map(issue => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Config validation failed:\n${issues}`);
  }

  _config = result.data;

  // Override mode from CLI args
  const modeArg = process.argv.find(a => a.startsWith('--mode='));
  if (modeArg) {
    _config.mode = modeArg.split('=')[1] as AppConfig['mode'];
  }

  // Override mode from env
  if (process.env.TRADING_MODE) {
    _config.mode = process.env.TRADING_MODE as AppConfig['mode'];
  }

  return _config;
}

export function getConfig(): AppConfig {
  if (!_config) return loadConfig();
  return _config;
}

/**
 * Reset config singleton (for testing)
 */
export function resetConfig(): void {
  _config = null;
}
