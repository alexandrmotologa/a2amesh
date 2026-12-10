import type { AgentSkill } from "./schemas.js";

export interface SkillRouteOptions {
  alpha?: number;
  beta?: number;
  gamma?: number;
  callerScopes?: readonly string[];
}

export interface RankedSkill {
  skill: AgentSkill;
  score: number;
  bm25: number;
  tagOverlap: number;
  scopePenalty: number;
  missingScopes: string[];
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "with",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

/**
 * Ranks registered A2A, MCP, and n8n skills using:
 * RouteScore(q, s_i) = alpha * BM25(q, Desc(s_i)) + beta * TagOverlap(q, Tags(s_i)) - gamma * ScopeMissing(s_i)
 */
export class SkillRouter {
  private readonly alpha: number;
  private readonly beta: number;
  private readonly gamma: number;

  constructor(options?: Pick<SkillRouteOptions, "alpha" | "beta" | "gamma">) {
    this.alpha = options?.alpha ?? 1.0;
    this.beta = options?.beta ?? 1.5;
    this.gamma = options?.gamma ?? 5.0;
  }

  public rank(
    query: string,
    skills: readonly AgentSkill[],
    callerScopes?: readonly string[]
  ): RankedSkill[] {
    if (skills.length === 0) {
      return [];
    }

    const queryTokens = tokenize(query);
    const querySet = new Set(queryTokens);

    const docs = skills.map((skill) =>
      tokenize(`${skill.id} ${skill.name} ${skill.description} ${(skill.examples ?? []).join(" ")}`)
    );

    const docCount = docs.length;
    const avgDocLen =
      docs.reduce((acc, doc) => acc + doc.length, 0) / Math.max(1, docCount);

    const docFreq = new Map<string, number>();
    for (const doc of docs) {
      const seen = new Set(doc);
      for (const term of seen) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
    }

    const k1 = 1.5;
    const b = 0.75;
    const scopeSet = callerScopes ? new Set(callerScopes) : null;

    const ranked = skills.map((skill, idx) => {
      const doc = docs[idx];
      const termCounts = new Map<string, number>();
      for (const term of doc) {
        termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
      }

      let bm25 = 0;
      for (const qTerm of querySet) {
        const tf = termCounts.get(qTerm) ?? 0;
        if (tf === 0) {
          continue;
        }
        const df = docFreq.get(qTerm) ?? 0;
        const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
        const norm = tf + k1 * (1 - b + b * (doc.length / Math.max(1, avgDocLen)));
        bm25 += idf * ((tf * (k1 + 1)) / norm);
      }

      const normalizedTags = new Set(
        skill.tags.flatMap((tag) => tokenize(tag))
      );
      let tagHits = 0;
      for (const qTerm of querySet) {
        if (normalizedTags.has(qTerm)) {
          tagHits += 1;
        }
      }
      const tagOverlap =
        normalizedTags.size > 0 && querySet.size > 0
          ? tagHits / Math.sqrt(normalizedTags.size * querySet.size)
          : 0;

      const required = skill.requiredScopes ?? [];
      const missingScopes =
        scopeSet === null
          ? []
          : required.filter((scope) => !scopeSet.has(scope) && !scopeSet.has("*"));

      const scopePenalty = missingScopes.length > 0 ? this.gamma : 0;
      const score = this.alpha * bm25 + this.beta * tagOverlap - scopePenalty;

      return {
        skill,
        score: Number(score.toFixed(4)),
        bm25: Number(bm25.toFixed(4)),
        tagOverlap: Number(tagOverlap.toFixed(4)),
        scopePenalty: Number(scopePenalty.toFixed(4)),
        missingScopes,
      };
    });

    ranked.sort((a, b) => b.score - a.score);
    return ranked;
  }

  public selectBest(
    query: string,
    skills: readonly AgentSkill[],
    callerScopes?: readonly string[]
  ): RankedSkill | null {
    const ranked = this.rank(query, skills, callerScopes);
    return ranked[0] ?? null;
  }
}
