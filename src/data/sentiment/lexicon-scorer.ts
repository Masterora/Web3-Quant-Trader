/**
 * Crypto-specific lexicon-based sentiment scorer.
 *
 * Maintains a dictionary of words with known sentiment polarity
 * and scores arbitrary text against it, handling negation.
 */

export interface LexiconEntry {
  word: string;
  score: number; // -1 to 1
  category: 'bullish' | 'bearish' | 'neutral' | 'fear' | 'greed';
}

export interface ScoredText {
  text: string;
  score: number; // -1 to 1
  magnitude: number; // 0 to 1, strength
  wordCount: number;
  matchedWords: string[];
}

export class LexiconScorer {
  private lexicon: Map<string, LexiconEntry>;
  private negationWords: Set<string>;

  constructor() {
    this.lexicon = new Map<string, LexiconEntry>();
    this.negationWords = new Set<string>([
      'not',
      'no',
      'never',
      'neither',
      'nobody',
      'nothing',
      'hardly',
      'barely',
      'dont',
      "doesn't",
      "isn't",
      "wasn't",
      "won't",
      "can't",
      "couldn't",
      "shouldn't",
    ]);

    this.initializeLexicon();
  }

  /**
   * Score a text string against the crypto sentiment lexicon.
   *
   * Tokenizes the text, checks for negation context, and computes
   * an aggregate sentiment score.
   */
  scoreText(text: string): ScoredText {
    const tokens = text.toLowerCase().split(/[^a-z']+/).filter(t => t.length > 0);
    const matchedWords: string[] = [];
    let scoreSum = 0;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const entry = this.lexicon.get(token);
      if (!entry) continue;

      let wordScore = entry.score;

      // Check if the previous word was a negation word
      if (i > 0 && this.negationWords.has(tokens[i - 1])) {
        wordScore = -wordScore;
      }

      scoreSum += wordScore;
      matchedWords.push(token);
    }

    const matchCount = matchedWords.length;
    const finalScore = matchCount > 0 ? scoreSum / matchCount : 0;
    const magnitude = tokens.length > 0 ? matchCount / tokens.length : 0;

    return {
      text,
      score: Math.max(-1, Math.min(1, finalScore)),
      magnitude: Math.max(0, Math.min(1, magnitude)),
      wordCount: tokens.length,
      matchedWords,
    };
  }

  /**
   * Add or update a word in the lexicon.
   */
  addWord(word: string, score: number, category: LexiconEntry['category']): void {
    const normalized = word.toLowerCase();
    this.lexicon.set(normalized, { word: normalized, score, category });
  }

  /**
   * Remove a word from the lexicon.
   */
  removeWord(word: string): boolean {
    return this.lexicon.delete(word.toLowerCase());
  }

  /**
   * Return the number of words in the lexicon.
   */
  getLexiconSize(): number {
    return this.lexicon.size;
  }

  /**
   * Check if a word exists in the lexicon (case-insensitive).
   */
  hasWord(word: string): boolean {
    return this.lexicon.has(word.toLowerCase());
  }

  // ----------------------------------------------------------------
  // Private helpers
  // ----------------------------------------------------------------

  private initializeLexicon(): void {
    // Bullish words
    const bullish: [string, number][] = [
      ['moon', 0.9],
      ['bullish', 0.8],
      ['pump', 0.7],
      ['rally', 0.8],
      ['breakout', 0.7],
      ['accumulate', 0.6],
      ['hodl', 0.6],
      ['ath', 0.7],
      ['surge', 0.8],
      ['rip', 0.5],
      ['send', 0.4],
      ['buy', 0.6],
      ['long', 0.5],
      ['green', 0.5],
      ['up', 0.3],
    ];

    // Bearish words
    const bearish: [string, number][] = [
      ['dump', -0.8],
      ['bearish', -0.8],
      ['crash', -0.9],
      ['sell', -0.6],
      ['rug', -0.9],
      ['rugpull', -0.95],
      ['scam', -0.9],
      ['short', -0.5],
      ['red', -0.5],
      ['tank', -0.8],
      ['plunge', -0.8],
      ['capitulate', -0.9],
      ['rekt', -0.8],
      ['down', -0.3],
      ['liquidated', -0.9],
    ];

    // Fear words
    const fear: [string, number][] = [
      ['fear', -0.6],
      ['panic', -0.8],
      ['collapse', -0.9],
      ['crisis', -0.7],
      ['bubble', -0.5],
      ['correction', -0.4],
    ];

    // Greed words
    const greed: [string, number][] = [
      ['greed', 0.3],
      ['fomo', 0.5],
      ['euphoria', 0.6],
      ['lambo', 0.7],
      ['rich', 0.4],
      ['gains', 0.6],
      ['profit', 0.5],
    ];

    for (const [word, score] of bullish) {
      this.lexicon.set(word, { word, score, category: 'bullish' });
    }
    for (const [word, score] of bearish) {
      this.lexicon.set(word, { word, score, category: 'bearish' });
    }
    for (const [word, score] of fear) {
      this.lexicon.set(word, { word, score, category: 'fear' });
    }
    for (const [word, score] of greed) {
      this.lexicon.set(word, { word, score, category: 'greed' });
    }
  }
}
