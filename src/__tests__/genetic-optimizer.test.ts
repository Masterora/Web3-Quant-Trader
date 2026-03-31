import { describe, it, expect } from 'vitest';
import { GeneticOptimizer } from '../backtest/genetic-optimizer';
import { DEFAULT_GENETIC_CONFIG, Gene, Chromosome, GeneticConfig } from '../backtest/genetic-types';

// ─── DEFAULT_GENETIC_CONFIG ─────────────────────────────────────────────────

describe('DEFAULT_GENETIC_CONFIG', () => {
  it('has correct default values', () => {
    expect(DEFAULT_GENETIC_CONFIG.populationSize).toBe(50);
    expect(DEFAULT_GENETIC_CONFIG.maxGenerations).toBe(100);
    expect(DEFAULT_GENETIC_CONFIG.crossoverRate).toBe(0.8);
    expect(DEFAULT_GENETIC_CONFIG.mutationRate).toBe(0.1);
    expect(DEFAULT_GENETIC_CONFIG.elitismCount).toBe(2);
    expect(DEFAULT_GENETIC_CONFIG.tournamentSize).toBe(3);
    expect(DEFAULT_GENETIC_CONFIG.earlyStopGenerations).toBe(20);
    expect(DEFAULT_GENETIC_CONFIG.seed).toBeUndefined();
  });
});

// ─── GeneticOptimizer ───────────────────────────────────────────────────────

describe('GeneticOptimizer', () => {
  const SEED = 42;
  const smallConfig: Partial<GeneticConfig> = {
    populationSize: 10,
    maxGenerations: 5,
    elitismCount: 2,
    tournamentSize: 3,
    crossoverRate: 0.8,
    mutationRate: 0.1,
    earlyStopGenerations: 50,
    seed: SEED,
  };

  const singleGene: Omit<Gene, 'value'>[] = [
    { name: 'x', min: 0, max: 10 },
  ];

  // ─── initializePopulation ───────────────────────────────────────────────

  describe('initializePopulation', () => {
    it('creates correct population size', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, populationSize: 15 });
      const pop = optimizer.initializePopulation(singleGene);
      expect(pop).toHaveLength(15);
    });

    it('all gene values are within min/max range', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, populationSize: 100 });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'a', min: 2, max: 8 },
        { name: 'b', min: -5, max: 5 },
      ];
      const pop = optimizer.initializePopulation(genes);
      for (const chromo of pop) {
        for (const gene of chromo.genes) {
          expect(gene.value).toBeGreaterThanOrEqual(gene.min);
          expect(gene.value).toBeLessThanOrEqual(gene.max);
        }
      }
    });

    it('applies step discretization', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, populationSize: 50 });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'x', min: 0, max: 10, step: 2 },
      ];
      const pop = optimizer.initializePopulation(genes);
      for (const chromo of pop) {
        const val = chromo.genes[0].value;
        expect(val % 2).toBe(0);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(10);
      }
    });

    it('all chromosomes start with fitness 0 and generation 0', () => {
      const optimizer = new GeneticOptimizer(smallConfig);
      const pop = optimizer.initializePopulation(singleGene);
      for (const chromo of pop) {
        expect(chromo.fitness).toBe(0);
        expect(chromo.generation).toBe(0);
      }
    });
  });

  // ─── tournamentSelect ──────────────────────────────────────────────────

  describe('tournamentSelect', () => {
    it('returns a chromosome from the population', () => {
      const optimizer = new GeneticOptimizer(smallConfig);
      const pop: Chromosome[] = [
        { genes: [{ name: 'x', min: 0, max: 10, value: 3 }], fitness: 10, generation: 0 },
        { genes: [{ name: 'x', min: 0, max: 10, value: 5 }], fitness: 20, generation: 0 },
        { genes: [{ name: 'x', min: 0, max: 10, value: 7 }], fitness: 15, generation: 0 },
      ];
      const selected = optimizer.tournamentSelect(pop);
      expect(pop).toContain(selected);
    });

    it('tends to select higher fitness individuals', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, tournamentSize: 5 });
      const pop: Chromosome[] = Array.from({ length: 20 }, (_, i) => ({
        genes: [{ name: 'x', min: 0, max: 20, value: i }],
        fitness: i,
        generation: 0,
      }));
      const selections = Array.from({ length: 100 }, () => optimizer.tournamentSelect(pop));
      const avgFitness = selections.reduce((s, c) => s + c.fitness, 0) / selections.length;
      // Average selected fitness should be higher than population average (9.5)
      expect(avgFitness).toBeGreaterThan(9.5);
    });
  });

  // ─── crossover ─────────────────────────────────────────────────────────

  describe('crossover', () => {
    it('produces two children with genes from parents', () => {
      const optimizer = new GeneticOptimizer(smallConfig);
      const p1: Gene[] = [
        { name: 'x', min: 0, max: 10, value: 2 },
        { name: 'y', min: 0, max: 10, value: 4 },
      ];
      const p2: Gene[] = [
        { name: 'x', min: 0, max: 10, value: 8 },
        { name: 'y', min: 0, max: 10, value: 6 },
      ];
      const [c1, c2] = optimizer.crossover(p1, p2);
      expect(c1).toHaveLength(2);
      expect(c2).toHaveLength(2);
      // Each child gene value should come from one parent
      for (let i = 0; i < p1.length; i++) {
        expect([p1[i].value, p2[i].value]).toContain(c1[i].value);
        expect([p1[i].value, p2[i].value]).toContain(c2[i].value);
      }
    });

    it('preserves gene metadata (name, min, max, step)', () => {
      const optimizer = new GeneticOptimizer(smallConfig);
      const p1: Gene[] = [
        { name: 'x', min: 0, max: 10, step: 1, value: 3 },
      ];
      const p2: Gene[] = [
        { name: 'x', min: 0, max: 10, step: 1, value: 7 },
      ];
      const [c1, c2] = optimizer.crossover(p1, p2);
      for (const child of [c1, c2]) {
        expect(child[0].name).toBe('x');
        expect(child[0].min).toBe(0);
        expect(child[0].max).toBe(10);
        expect(child[0].step).toBe(1);
      }
    });
  });

  // ─── mutate ────────────────────────────────────────────────────────────

  describe('mutate', () => {
    it('values stay within min/max after mutation', () => {
      // Use high mutation rate so every gene mutates
      const optimizer = new GeneticOptimizer({ ...smallConfig, mutationRate: 1.0 });
      const genes: Gene[] = [
        { name: 'x', min: 0, max: 10, value: 0 },   // at lower bound
        { name: 'y', min: 0, max: 10, value: 10 },  // at upper bound
        { name: 'z', min: -5, max: 5, value: 0 },
      ];
      for (let i = 0; i < 100; i++) {
        const mutated = optimizer.mutate(genes);
        for (const g of mutated) {
          expect(g.value).toBeGreaterThanOrEqual(g.min);
          expect(g.value).toBeLessThanOrEqual(g.max);
        }
      }
    });

    it('step discretization preserved after mutation', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, mutationRate: 1.0 });
      const genes: Gene[] = [
        { name: 'x', min: 0, max: 100, step: 5, value: 50 },
      ];
      for (let i = 0; i < 100; i++) {
        const mutated = optimizer.mutate(genes);
        expect(mutated[0].value % 5).toBe(0);
      }
    });

    it('with zero mutation rate, genes are unchanged', () => {
      const optimizer = new GeneticOptimizer({ ...smallConfig, mutationRate: 0 });
      const genes: Gene[] = [
        { name: 'x', min: 0, max: 10, value: 5 },
        { name: 'y', min: 0, max: 10, value: 7 },
      ];
      const mutated = optimizer.mutate(genes);
      expect(mutated[0].value).toBe(5);
      expect(mutated[1].value).toBe(7);
    });
  });

  // ─── run ───────────────────────────────────────────────────────────────

  describe('run', () => {
    it('simple 1D optimization: maximize f(x) = -(x-5)^2 + 25', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 20,
        maxGenerations: 30,
        crossoverRate: 0.8,
        mutationRate: 0.15,
        elitismCount: 2,
        tournamentSize: 3,
        earlyStopGenerations: 50,
        seed: 12345,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2) + 25;

      const result = await optimizer.run(genes, fitness);

      expect(result.bestFitness).toBeGreaterThan(24);
      expect(result.bestParams.x).toBeCloseTo(5, 0);
    });

    it('2D optimization: maximize -((x-3)^2 + (y-7)^2)', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 30,
        maxGenerations: 40,
        crossoverRate: 0.8,
        mutationRate: 0.15,
        elitismCount: 2,
        tournamentSize: 3,
        earlyStopGenerations: 50,
        seed: 54321,
      });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'x', min: 0, max: 10 },
        { name: 'y', min: 0, max: 10 },
      ];
      const fitness = (params: Record<string, number>) =>
        -(Math.pow(params.x - 3, 2) + Math.pow(params.y - 7, 2));

      const result = await optimizer.run(genes, fitness);

      expect(result.bestFitness).toBeGreaterThan(-2);
      expect(result.bestParams.x).toBeCloseTo(3, 0);
      expect(result.bestParams.y).toBeCloseTo(7, 0);
    });

    it('seed produces deterministic results', async () => {
      const config: Partial<GeneticConfig> = {
        populationSize: 10,
        maxGenerations: 5,
        seed: 999,
        earlyStopGenerations: 50,
      };
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2);

      const result1 = await new GeneticOptimizer(config).run(genes, fitness);
      const result2 = await new GeneticOptimizer(config).run(genes, fitness);

      expect(result1.bestFitness).toBe(result2.bestFitness);
      expect(result1.bestParams.x).toBe(result2.bestParams.x);
      expect(result1.generations).toBe(result2.generations);
      expect(result1.totalEvaluations).toBe(result2.totalEvaluations);
    });

    it('different seeds produce different results (usually)', async () => {
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 100 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 50, 2);

      const r1 = await new GeneticOptimizer({ ...smallConfig, seed: 111 }).run(genes, fitness);
      const r2 = await new GeneticOptimizer({ ...smallConfig, seed: 222 }).run(genes, fitness);

      // While both aim for x=50, different seeds will likely produce different exact values
      expect(r1.bestParams.x).not.toBe(r2.bestParams.x);
    });

    it('elitism preserves best chromosomes across generations', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 5,
        elitismCount: 2,
        mutationRate: 0.5,  // high mutation to change values
        crossoverRate: 0.8,
        tournamentSize: 3,
        earlyStopGenerations: 50,
        seed: 42,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2) + 25;

      const result = await optimizer.run(genes, fitness);

      // Best fitness should never decrease across generations (due to elitism)
      for (let i = 1; i < result.populationHistory.length; i++) {
        expect(result.populationHistory[i].bestFitness).toBeGreaterThanOrEqual(
          result.populationHistory[i - 1].bestFitness
        );
      }
    });

    it('early stopping triggers when no improvement', async () => {
      const earlyStopGens = 3;
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 100,
        elitismCount: 2,
        mutationRate: 0.0,    // no mutation → no improvement after first gen
        crossoverRate: 0.0,   // no crossover → children = clones of parents
        tournamentSize: 1,
        earlyStopGenerations: earlyStopGens,
        seed: 42,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => params.x;

      const result = await optimizer.run(genes, fitness);

      // Should stop well before maxGenerations=100
      expect(result.generations).toBeLessThanOrEqual(earlyStopGens + 2);
      expect(result.generations).toBeLessThan(100);
    });

    it('returns correct bestParams', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 10,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'alpha', min: 0, max: 1 },
        { name: 'beta', min: -10, max: 10 },
      ];
      const fitness = (params: Record<string, number>) => {
        return -(Math.pow(params.alpha - 0.5, 2) + Math.pow(params.beta - 3, 2));
      };

      const result = await optimizer.run(genes, fitness);

      expect(result.bestParams).toHaveProperty('alpha');
      expect(result.bestParams).toHaveProperty('beta');
      expect(typeof result.bestParams.alpha).toBe('number');
      expect(typeof result.bestParams.beta).toBe('number');
      // bestParams should match bestChromosome genes
      expect(result.bestParams.alpha).toBe(
        result.bestChromosome.genes.find(g => g.name === 'alpha')!.value
      );
      expect(result.bestParams.beta).toBe(
        result.bestChromosome.genes.find(g => g.name === 'beta')!.value
      );
    });

    it('populationHistory grows with generations', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 8,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2);

      const result = await optimizer.run(genes, fitness);

      expect(result.populationHistory.length).toBe(result.generations);
      expect(result.populationHistory.length).toBeGreaterThan(0);
      // Each entry should have the correct generation index
      for (let i = 0; i < result.populationHistory.length; i++) {
        expect(result.populationHistory[i].generation).toBe(i);
      }
    });

    it('totalEvaluations counts correctly', async () => {
      const popSize = 10;
      const maxGen = 5;
      const elitism = 2;
      const optimizer = new GeneticOptimizer({
        populationSize: popSize,
        maxGenerations: maxGen,
        elitismCount: elitism,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2);

      const result = await optimizer.run(genes, fitness);

      // Initial pop: popSize evaluations
      // Each subsequent gen: (popSize - elitism) evaluations
      const expectedEvals = popSize + result.generations * (popSize - elitism);
      expect(result.totalEvaluations).toBe(expectedEvals);
    });

    it('respects maxGenerations', async () => {
      const maxGens = 7;
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: maxGens,
        seed: 42,
        earlyStopGenerations: 200,  // large enough to never trigger
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -((params.x - 5) ** 2);

      const result = await optimizer.run(genes, fitness);

      expect(result.generations).toBeLessThanOrEqual(maxGens);
    });

    it('handles single gene', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 15,
        maxGenerations: 10,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'threshold', min: 0, max: 100 }];
      const fitness = (params: Record<string, number>) => -Math.abs(params.threshold - 42);

      const result = await optimizer.run(genes, fitness);

      expect(result.bestChromosome.genes).toHaveLength(1);
      expect(result.bestChromosome.genes[0].name).toBe('threshold');
      expect(result.bestParams.threshold).toBeCloseTo(42, -1);
    });

    it('handles discrete steps (step=1 produces integer values)', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 20,
        maxGenerations: 15,
        seed: 42,
        earlyStopGenerations: 50,
        mutationRate: 0.2,
      });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'count', min: 1, max: 20, step: 1 },
      ];
      const fitness = (params: Record<string, number>) => -Math.abs(params.count - 12);

      const result = await optimizer.run(genes, fitness);

      // The result should be an integer
      expect(Number.isInteger(result.bestParams.count)).toBe(true);
      expect(result.bestParams.count).toBeCloseTo(12, 0);
    });

    it('fitness function can be async', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 3,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const asyncFitness = async (params: Record<string, number>) => {
        // Simulate async work
        await Promise.resolve();
        return -Math.pow(params.x - 5, 2) + 25;
      };

      const result = await optimizer.run(genes, asyncFitness);

      expect(result.bestFitness).toBeGreaterThan(0);
      expect(result.bestParams).toHaveProperty('x');
    });

    it('with high crossover rate produces variety', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 20,
        maxGenerations: 5,
        crossoverRate: 1.0,
        mutationRate: 0.0,
        elitismCount: 0,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'x', min: 0, max: 100 },
        { name: 'y', min: 0, max: 100 },
      ];
      const fitness = (params: Record<string, number>) =>
        -(Math.pow(params.x - 50, 2) + Math.pow(params.y - 50, 2));

      const result = await optimizer.run(genes, fitness);

      // Should complete without error and produce a result
      expect(result.generations).toBeGreaterThan(0);
      expect(result.bestParams).toHaveProperty('x');
      expect(result.bestParams).toHaveProperty('y');
    });

    it('bestFitness matches bestChromosome.fitness', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 5,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2) + 25;

      const result = await optimizer.run(genes, fitness);

      expect(result.bestFitness).toBe(result.bestChromosome.fitness);
    });

    it('handles multiple genes with different ranges', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 20,
        maxGenerations: 15,
        seed: 777,
        earlyStopGenerations: 50,
        mutationRate: 0.15,
      });
      const genes: Omit<Gene, 'value'>[] = [
        { name: 'lr', min: 0.001, max: 0.1 },
        { name: 'epochs', min: 10, max: 100, step: 10 },
        { name: 'dropout', min: 0.0, max: 0.5, step: 0.1 },
      ];
      const fitness = (params: Record<string, number>) =>
        -(Math.pow(params.lr - 0.01, 2) * 10000 +
          Math.pow(params.epochs - 50, 2) / 100 +
          Math.pow(params.dropout - 0.3, 2) * 100);

      const result = await optimizer.run(genes, fitness);

      expect(Object.keys(result.bestParams)).toHaveLength(3);
      expect(result.bestParams).toHaveProperty('lr');
      expect(result.bestParams).toHaveProperty('epochs');
      expect(result.bestParams).toHaveProperty('dropout');
      // epochs should be a multiple of 10
      expect(result.bestParams.epochs % 10).toBe(0);
      // dropout should be a multiple of 0.1
      expect(result.bestParams.dropout * 10 % 1).toBeCloseTo(0, 5);
    });

    it('population history tracks average fitness', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 5,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => params.x;

      const result = await optimizer.run(genes, fitness);

      for (const entry of result.populationHistory) {
        expect(typeof entry.avgFitness).toBe('number');
        expect(typeof entry.bestFitness).toBe('number');
        // Best should always be >= average
        expect(entry.bestFitness).toBeGreaterThanOrEqual(entry.avgFitness);
      }
    });

    it('constructor merges partial config with defaults', async () => {
      const optimizer = new GeneticOptimizer({ populationSize: 7, seed: 42 });
      const pop = optimizer.initializePopulation(singleGene);
      // populationSize was overridden
      expect(pop).toHaveLength(7);
    });

    it('works with zero elitism', async () => {
      const optimizer = new GeneticOptimizer({
        populationSize: 10,
        maxGenerations: 5,
        elitismCount: 0,
        seed: 42,
        earlyStopGenerations: 50,
      });
      const genes: Omit<Gene, 'value'>[] = [{ name: 'x', min: 0, max: 10 }];
      const fitness = (params: Record<string, number>) => -Math.pow(params.x - 5, 2);

      const result = await optimizer.run(genes, fitness);

      expect(result.generations).toBeGreaterThan(0);
      expect(result.bestParams).toHaveProperty('x');
    });
  });
});
