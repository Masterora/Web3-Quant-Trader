import { Gene, Chromosome, GeneticConfig, GeneticResult, DEFAULT_GENETIC_CONFIG } from './genetic-types';

// Simple seeded PRNG (linear congruential generator)
function createRng(seed?: number): () => number {
  let s = seed ?? Date.now();
  return () => {
    s = (s * 1664525 + 1013904223) & 0xFFFFFFFF;
    return (s >>> 0) / 0xFFFFFFFF;
  };
}

export class GeneticOptimizer {
  private config: GeneticConfig;
  private random: () => number;

  constructor(config?: Partial<GeneticConfig>) {
    this.config = { ...DEFAULT_GENETIC_CONFIG, ...config };
    this.random = createRng(this.config.seed);
  }

  async run(
    geneRanges: Omit<Gene, 'value'>[],
    fitnessFunction: (params: Record<string, number>) => number | Promise<number>,
  ): Promise<GeneticResult> {
    let population = this.initializePopulation(geneRanges);
    let totalEvaluations = 0;
    const history: GeneticResult['populationHistory'] = [];

    // Evaluate initial population
    for (const chromo of population) {
      chromo.fitness = await fitnessFunction(this.toParams(chromo));
      totalEvaluations++;
    }

    let bestOverall = this.getBest(population);
    let bestFitnessNoImprovement = 0;

    for (let gen = 0; gen < this.config.maxGenerations; gen++) {
      // Sort by fitness descending
      population.sort((a, b) => b.fitness - a.fitness);

      const genBest = population[0].fitness;
      const genAvg = population.reduce((s, c) => s + c.fitness, 0) / population.length;
      history.push({ generation: gen, bestFitness: genBest, avgFitness: genAvg });

      // Check if improved
      if (genBest > bestOverall.fitness) {
        bestOverall = { ...population[0], genes: population[0].genes.map(g => ({ ...g })) };
        bestFitnessNoImprovement = 0;
      } else {
        bestFitnessNoImprovement++;
      }

      // Early stopping
      if (bestFitnessNoImprovement >= this.config.earlyStopGenerations) break;

      // Create next generation
      const nextGen: Chromosome[] = [];

      // Elitism: copy top N directly
      for (let i = 0; i < this.config.elitismCount && i < population.length; i++) {
        nextGen.push({ ...population[i], genes: population[i].genes.map(g => ({ ...g })), generation: gen + 1 });
      }

      // Fill rest via crossover + mutation
      while (nextGen.length < this.config.populationSize) {
        const parent1 = this.tournamentSelect(population);
        const parent2 = this.tournamentSelect(population);

        let child1Genes: Gene[];
        let child2Genes: Gene[];

        if (this.random() < this.config.crossoverRate) {
          [child1Genes, child2Genes] = this.crossover(parent1.genes, parent2.genes);
        } else {
          child1Genes = parent1.genes.map(g => ({ ...g }));
          child2Genes = parent2.genes.map(g => ({ ...g }));
        }

        child1Genes = this.mutate(child1Genes);
        child2Genes = this.mutate(child2Genes);

        nextGen.push({ genes: child1Genes, fitness: 0, generation: gen + 1 });
        if (nextGen.length < this.config.populationSize) {
          nextGen.push({ genes: child2Genes, fitness: 0, generation: gen + 1 });
        }
      }

      // Evaluate new chromosomes (skip elites that already have fitness)
      for (let i = this.config.elitismCount; i < nextGen.length; i++) {
        nextGen[i].fitness = await fitnessFunction(this.toParams(nextGen[i]));
        totalEvaluations++;
      }

      population = nextGen;
    }

    // Final sort
    population.sort((a, b) => b.fitness - a.fitness);
    const finalBest = population[0].fitness > bestOverall.fitness ? population[0] : bestOverall;

    return {
      bestChromosome: finalBest,
      bestParams: this.toParams(finalBest),
      bestFitness: finalBest.fitness,
      generations: history.length,
      populationHistory: history,
      totalEvaluations,
    };
  }

  initializePopulation(geneRanges: Omit<Gene, 'value'>[]): Chromosome[] {
    const population: Chromosome[] = [];
    for (let i = 0; i < this.config.populationSize; i++) {
      const genes: Gene[] = geneRanges.map(range => {
        let value = range.min + this.random() * (range.max - range.min);
        if (range.step) {
          value = Math.round(value / range.step) * range.step;
        }
        value = Math.max(range.min, Math.min(range.max, value));
        return { ...range, value };
      });
      population.push({ genes, fitness: 0, generation: 0 });
    }
    return population;
  }

  tournamentSelect(population: Chromosome[]): Chromosome {
    let best: Chromosome | null = null;
    for (let i = 0; i < this.config.tournamentSize; i++) {
      const idx = Math.floor(this.random() * population.length);
      const candidate = population[idx];
      if (!best || candidate.fitness > best.fitness) {
        best = candidate;
      }
    }
    return best!;
  }

  crossover(parent1: Gene[], parent2: Gene[]): [Gene[], Gene[]] {
    // Uniform crossover
    const child1: Gene[] = [];
    const child2: Gene[] = [];
    for (let i = 0; i < parent1.length; i++) {
      if (this.random() < 0.5) {
        child1.push({ ...parent1[i] });
        child2.push({ ...parent2[i] });
      } else {
        child1.push({ ...parent2[i] });
        child2.push({ ...parent1[i] });
      }
    }
    return [child1, child2];
  }

  mutate(genes: Gene[]): Gene[] {
    return genes.map(gene => {
      if (this.random() < this.config.mutationRate) {
        // Gaussian-like mutation
        const range = gene.max - gene.min;
        const delta = (this.random() - 0.5) * range * 0.2;  // 20% of range
        let newValue = gene.value + delta;
        if (gene.step) {
          newValue = Math.round(newValue / gene.step) * gene.step;
        }
        newValue = Math.max(gene.min, Math.min(gene.max, newValue));
        return { ...gene, value: newValue };
      }
      return { ...gene };
    });
  }

  private toParams(chromosome: Chromosome): Record<string, number> {
    const params: Record<string, number> = {};
    for (const gene of chromosome.genes) {
      params[gene.name] = gene.value;
    }
    return params;
  }

  private getBest(population: Chromosome[]): Chromosome {
    let best = population[0];
    for (const c of population) {
      if (c.fitness > best.fitness) best = c;
    }
    return { ...best, genes: best.genes.map(g => ({ ...g })) };
  }
}
