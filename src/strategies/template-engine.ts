import { BaseStrategy } from './base-strategy';
import { Candle, TradeSignal } from '../utils/types';

// ---- Template Interfaces ----

export interface StrategyTemplate {
  name: string;
  description?: string;
  version: string;
  nodes: TemplateNode[];
  edges: TemplateEdge[];
}

export interface TemplateNode {
  id: string;
  type: 'indicator' | 'condition' | 'signal';
  config: Record<string, any>;
}

export interface TemplateEdge {
  from: string;  // node id
  to: string;    // node id
}

// Indicator node configs
export interface IndicatorNodeConfig {
  indicator: 'SMA' | 'EMA' | 'RSI' | 'MACD' | 'BollingerBands' | 'ATR';
  params: Record<string, number>;
}

// Condition node configs
export interface ConditionNodeConfig {
  operator: 'gt' | 'lt' | 'gte' | 'lte' | 'cross_above' | 'cross_below';
  threshold?: number;  // optional fixed threshold (if no second input)
}

// Signal node configs
export interface SignalNodeConfig {
  action: 'BUY' | 'SELL';
  strength?: number;  // default 0.7
}

// ---- Inline indicator calculations ----

function computeSMA(values: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      result.push(NaN);
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += values[j];
    }
    result.push(sum / period);
  }
  return result;
}

function computeEMA(values: number[], period: number): number[] {
  const result: number[] = [];
  const multiplier = 2 / (period + 1);

  let sum = 0;
  for (let i = 0; i < period && i < values.length; i++) {
    sum += values[i];
    result.push(NaN);
  }
  if (values.length < period) return result;

  result[period - 1] = sum / period;

  for (let i = period; i < values.length; i++) {
    const prev = result[i - 1];
    result.push((values[i] - prev) * multiplier + prev);
  }
  return result;
}

function computeRSI(values: number[], period: number): number[] {
  const result: number[] = new Array(values.length).fill(NaN);
  if (values.length < period + 1) return result;

  const gains: number[] = [];
  const losses: number[] = [];

  for (let i = 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    gains.push(change > 0 ? change : 0);
    losses.push(change < 0 ? Math.abs(change) : 0);
  }

  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= period;
  avgLoss /= period;

  if (avgLoss === 0) {
    result[period] = 100;
  } else {
    const rs = avgGain / avgLoss;
    result[period] = 100 - (100 / (1 + rs));
  }

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;

    if (avgLoss === 0) {
      result[i + 1] = 100;
    } else {
      const rs = avgGain / avgLoss;
      result[i + 1] = 100 - (100 / (1 + rs));
    }
  }

  return result;
}

function computeMACD(
  values: number[],
  fastPeriod: number = 12,
  slowPeriod: number = 26,
  signalPeriod: number = 9,
): { macd: number[]; signal: number[]; histogram: number[] } {
  const fastEMA = computeEMA(values, fastPeriod);
  const slowEMA = computeEMA(values, slowPeriod);

  const macdLine: number[] = [];
  for (let i = 0; i < values.length; i++) {
    if (isNaN(fastEMA[i]) || isNaN(slowEMA[i])) {
      macdLine.push(NaN);
    } else {
      macdLine.push(fastEMA[i] - slowEMA[i]);
    }
  }

  const validMacd = macdLine.filter(v => !isNaN(v));
  const signalEMA = computeEMA(validMacd, signalPeriod);

  const signalLine: number[] = new Array(values.length).fill(NaN);
  const histogram: number[] = new Array(values.length).fill(NaN);

  let validIdx = 0;
  for (let i = 0; i < values.length; i++) {
    if (!isNaN(macdLine[i])) {
      if (validIdx < signalEMA.length && !isNaN(signalEMA[validIdx])) {
        signalLine[i] = signalEMA[validIdx];
        histogram[i] = macdLine[i] - signalEMA[validIdx];
      }
      validIdx++;
    }
  }

  return { macd: macdLine, signal: signalLine, histogram };
}

function computeBollingerBands(
  values: number[],
  period: number = 20,
  stdDevMultiplier: number = 2,
): { upper: number[]; middle: number[]; lower: number[] } {
  const middle = computeSMA(values, period);
  const upper: number[] = [];
  const lower: number[] = [];

  for (let i = 0; i < values.length; i++) {
    if (isNaN(middle[i])) {
      upper.push(NaN);
      lower.push(NaN);
      continue;
    }

    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sumSq += Math.pow(values[j] - middle[i], 2);
    }
    const stdDev = Math.sqrt(sumSq / period);

    upper.push(middle[i] + stdDevMultiplier * stdDev);
    lower.push(middle[i] - stdDevMultiplier * stdDev);
  }

  return { upper, middle, lower };
}

function computeATR(candles: Candle[], period: number = 14): number[] {
  const result: number[] = new Array(candles.length).fill(NaN);
  if (candles.length < 2) return result;

  const trueRanges: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
    trueRanges.push(tr);
  }

  if (trueRanges.length >= period) {
    let sum = 0;
    for (let i = 0; i < period; i++) {
      sum += trueRanges[i];
    }
    result[period - 1] = sum / period;

    for (let i = period; i < trueRanges.length; i++) {
      result[i] = (result[i - 1] * (period - 1) + trueRanges[i]) / period;
    }
  }

  return result;
}

/** Get the last non-NaN value from an array */
function lastValid(arr: number[]): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (!isNaN(arr[i])) return arr[i];
  }
  return NaN;
}

/** Get the last two non-NaN values from an array (for crossover detection) */
function lastTwoValid(arr: number[]): [number, number] | null {
  const vals: number[] = [];
  for (let i = arr.length - 1; i >= 0 && vals.length < 2; i--) {
    if (!isNaN(arr[i])) vals.unshift(arr[i]);
  }
  if (vals.length < 2) return null;
  return [vals[0], vals[1]];
}

// ---- Topological sort ----

function topologicalSort(nodes: TemplateNode[], edges: TemplateEdge[]): TemplateNode[] {
  const nodeMap = new Map<string, TemplateNode>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
  }

  // Build adjacency & in-degree
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    adjacency.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) || 0) + 1);
  }

  // Kahn's algorithm
  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  const sorted: TemplateNode[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    sorted.push(nodeMap.get(id)!);
    for (const neighbor of adjacency.get(id) || []) {
      const newDeg = (inDegree.get(neighbor) || 1) - 1;
      inDegree.set(neighbor, newDeg);
      if (newDeg === 0) queue.push(neighbor);
    }
  }

  return sorted;
}

// ---- Template Validation ----

export function validateTemplate(template: StrategyTemplate): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!template.name) errors.push('Template must have a name');
  if (!template.nodes || template.nodes.length === 0) errors.push('Template must have at least one node');

  // Check for valid node types
  const nodeIds = new Set((template.nodes || []).map(n => n.id));

  // Check edges reference valid nodes
  for (const edge of template.edges || []) {
    if (!nodeIds.has(edge.from)) errors.push(`Edge references non-existent node: ${edge.from}`);
    if (!nodeIds.has(edge.to)) errors.push(`Edge references non-existent node: ${edge.to}`);
  }

  // Must have at least one signal node
  const hasSignal = (template.nodes || []).some(n => n.type === 'signal');
  if (!hasSignal) errors.push('Template must have at least one signal node');

  return { valid: errors.length === 0, errors };
}

// ---- TemplateStrategy ----

export class TemplateStrategy extends BaseStrategy {
  readonly name: string;
  private template: StrategyTemplate;

  constructor(template: StrategyTemplate) {
    super();
    this.name = template.name;
    this.template = template;
  }

  getMinCandlesRequired(): number {
    // Determine from indicator params — find the largest period needed
    let maxPeriod = 30; // sensible default minimum
    for (const node of this.template.nodes) {
      if (node.type === 'indicator') {
        const cfg = node.config as IndicatorNodeConfig;
        if (cfg.params) {
          for (const val of Object.values(cfg.params)) {
            if (typeof val === 'number' && val > maxPeriod) {
              maxPeriod = val;
            }
          }
        }
        // MACD needs more candles (slowPeriod + signalPeriod)
        if (cfg.indicator === 'MACD') {
          const slow = cfg.params?.slowPeriod || 26;
          const sig = cfg.params?.signalPeriod || 9;
          const needed = slow + sig + 1;
          if (needed > maxPeriod) maxPeriod = needed;
        }
      }
    }
    return maxPeriod + 5; // add buffer
  }

  async analyze(candles: Candle[], pair: string, currentPrice: number): Promise<TradeSignal> {
    if (candles.length < 2) {
      return this.createSignal('HOLD', 0, pair, currentPrice, 'Insufficient candle data');
    }

    const closes = this.getCloses(candles);

    // Build edge lookup: for each node, which nodes feed into it?
    const inputEdges = new Map<string, string[]>();
    for (const edge of this.template.edges) {
      if (!inputEdges.has(edge.to)) {
        inputEdges.set(edge.to, []);
      }
      inputEdges.get(edge.to)!.push(edge.from);
    }

    // Topologically sort nodes
    const sortedNodes = topologicalSort(this.template.nodes, this.template.edges);

    // Node output values
    const outputs = new Map<string, any>();

    // We also need to store the full array output for crossover detection
    const arrayOutputs = new Map<string, number[]>();

    // Process each node in topological order
    for (const node of sortedNodes) {
      if (node.type === 'indicator') {
        this.processIndicator(node, closes, candles, outputs, arrayOutputs);
      } else if (node.type === 'condition') {
        this.processCondition(node, inputEdges, outputs, arrayOutputs, currentPrice);
      } else if (node.type === 'signal') {
        // Check if all input conditions are true
        const inputs = inputEdges.get(node.id) || [];
        const allTrue = inputs.length > 0 && inputs.every(id => outputs.get(id) === true);

        if (allTrue) {
          const cfg = node.config as SignalNodeConfig;
          const action = cfg.action;
          const strength = cfg.strength ?? 0.7;
          return this.createSignal(
            action,
            strength,
            pair,
            currentPrice,
            `Template signal: ${action} from ${this.template.name}`,
          );
        }

        outputs.set(node.id, false);
      }
    }

    // No signal triggered
    return this.createSignal('HOLD', 0, pair, currentPrice, 'No conditions met');
  }

  private processIndicator(
    node: TemplateNode,
    closes: number[],
    candles: Candle[],
    outputs: Map<string, any>,
    arrayOutputs: Map<string, number[]>,
  ): void {
    const cfg = node.config as IndicatorNodeConfig;

    switch (cfg.indicator) {
      case 'SMA': {
        const period = cfg.params?.period || 14;
        const arr = computeSMA(closes, period);
        arrayOutputs.set(node.id, arr);
        outputs.set(node.id, lastValid(arr));
        break;
      }
      case 'EMA': {
        const period = cfg.params?.period || 14;
        const arr = computeEMA(closes, period);
        arrayOutputs.set(node.id, arr);
        outputs.set(node.id, lastValid(arr));
        break;
      }
      case 'RSI': {
        const period = cfg.params?.period || 14;
        const arr = computeRSI(closes, period);
        arrayOutputs.set(node.id, arr);
        outputs.set(node.id, lastValid(arr));
        break;
      }
      case 'MACD': {
        const fast = cfg.params?.fastPeriod || 12;
        const slow = cfg.params?.slowPeriod || 26;
        const sig = cfg.params?.signalPeriod || 9;
        const result = computeMACD(closes, fast, slow, sig);
        outputs.set(node.id, {
          macd: lastValid(result.macd),
          signal: lastValid(result.signal),
          histogram: lastValid(result.histogram),
        });
        // Store the MACD line as the array output for crossover detection
        arrayOutputs.set(node.id, result.macd);
        break;
      }
      case 'BollingerBands': {
        const period = cfg.params?.period || 20;
        const stdDev = cfg.params?.stdDev || 2;
        const result = computeBollingerBands(closes, period, stdDev);
        outputs.set(node.id, {
          upper: lastValid(result.upper),
          middle: lastValid(result.middle),
          lower: lastValid(result.lower),
        });
        // Store middle as array for crossover
        arrayOutputs.set(node.id, result.middle);
        break;
      }
      case 'ATR': {
        const period = cfg.params?.period || 14;
        const arr = computeATR(candles, period);
        arrayOutputs.set(node.id, arr);
        outputs.set(node.id, lastValid(arr));
        break;
      }
    }
  }

  private processCondition(
    node: TemplateNode,
    inputEdges: Map<string, string[]>,
    outputs: Map<string, any>,
    arrayOutputs: Map<string, number[]>,
    currentPrice: number,
  ): void {
    const cfg = node.config as ConditionNodeConfig;
    const inputs = inputEdges.get(node.id) || [];

    if (cfg.operator === 'cross_above' || cfg.operator === 'cross_below') {
      // Need two input arrays for crossover detection
      if (inputs.length < 2) {
        outputs.set(node.id, false);
        return;
      }

      const arrA = arrayOutputs.get(inputs[0]);
      const arrB = arrayOutputs.get(inputs[1]);

      if (!arrA || !arrB) {
        outputs.set(node.id, false);
        return;
      }

      const pairA = lastTwoValid(arrA);
      const pairB = lastTwoValid(arrB);

      if (!pairA || !pairB) {
        outputs.set(node.id, false);
        return;
      }

      const [prevA, currA] = pairA;
      const [prevB, currB] = pairB;

      if (cfg.operator === 'cross_above') {
        outputs.set(node.id, prevA <= prevB && currA > currB);
      } else {
        outputs.set(node.id, prevA >= prevB && currA < currB);
      }
    } else {
      // Comparison operators: gt, lt, gte, lte
      const firstInputId = inputs[0];
      if (!firstInputId) {
        outputs.set(node.id, false);
        return;
      }

      let firstValue = outputs.get(firstInputId);

      // Handle BollingerBands: extract upper/lower based on operator context
      if (firstValue && typeof firstValue === 'object' && 'upper' in firstValue) {
        // If operator is 'gt' or 'gte' -> compare currentPrice vs upper
        // If operator is 'lt' or 'lte' -> compare currentPrice vs lower
        if (cfg.operator === 'gt' || cfg.operator === 'gte') {
          const secondValue = firstValue.upper;
          outputs.set(node.id, this.compare(currentPrice, secondValue, cfg.operator));
          return;
        } else {
          const secondValue = firstValue.lower;
          outputs.set(node.id, this.compare(currentPrice, secondValue, cfg.operator));
          return;
        }
      }

      // For scalar values
      if (typeof firstValue !== 'number' || isNaN(firstValue)) {
        outputs.set(node.id, false);
        return;
      }

      let secondValue: number;
      if (cfg.threshold !== undefined) {
        secondValue = cfg.threshold;
      } else if (inputs.length >= 2) {
        const sv = outputs.get(inputs[1]);
        if (typeof sv !== 'number' || isNaN(sv)) {
          outputs.set(node.id, false);
          return;
        }
        secondValue = sv;
      } else {
        outputs.set(node.id, false);
        return;
      }

      outputs.set(node.id, this.compare(firstValue, secondValue, cfg.operator));
    }
  }

  private compare(a: number, b: number, op: string): boolean {
    switch (op) {
      case 'gt': return a > b;
      case 'lt': return a < b;
      case 'gte': return a >= b;
      case 'lte': return a <= b;
      default: return false;
    }
  }
}

// ---- Factory ----

export function createStrategyFromTemplate(template: StrategyTemplate): TemplateStrategy {
  const validation = validateTemplate(template);
  if (!validation.valid) {
    throw new Error(`Invalid template: ${validation.errors.join(', ')}`);
  }
  return new TemplateStrategy(template);
}
