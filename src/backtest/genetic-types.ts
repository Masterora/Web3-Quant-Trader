export interface Gene {
  name: string;
  min: number;
  max: number;
  step?: number;    // discretization (if undefined, continuous)
  value: number;
}

export interface Chromosome {
  genes: Gene[];
  fitness: number;
  generation: number;
}

export interface GeneticConfig {
  populationSize: number;        // default: 50
  maxGenerations: number;        // default: 100
  crossoverRate: number;         // default: 0.8
  mutationRate: number;          // default: 0.1
  elitismCount: number;          // default: 2
  tournamentSize: number;        // default: 3
  earlyStopGenerations: number;  // stop if no improvement for N generations (default: 20)
  seed?: number;                 // for reproducibility
}

export interface GeneticResult {
  bestChromosome: Chromosome;
  bestParams: Record<string, number>;
  bestFitness: number;
  generations: number;
  populationHistory: { generation: number; bestFitness: number; avgFitness: number }[];
  totalEvaluations: number;
}

export const DEFAULT_GENETIC_CONFIG: GeneticConfig = {
  populationSize: 50,
  maxGenerations: 100,
  crossoverRate: 0.8,
  mutationRate: 0.1,
  elitismCount: 2,
  tournamentSize: 3,
  earlyStopGenerations: 20,
};
