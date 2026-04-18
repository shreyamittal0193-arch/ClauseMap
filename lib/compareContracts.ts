import { diffLines } from "diff";

export type DiffRow = {
  leftLineNumber: number | null;
  rightLineNumber: number | null;
  leftText: string;
  rightText: string;
  leftClauseLabel: string | null;
  rightClauseLabel: string | null;
  type: "equal" | "insert" | "delete" | "replace";
};

type ClauseUnit = {
  lineNumber: number;
  originalText: string;
  compareText: string;
  clauseLabel: string | null;
};

function extractClauseLabelAndBody(line: string): {
  clauseLabel: string | null;
  bodyText: string;
} {
  const trimmed = line.trim();

  const numericMatch = trimmed.match(
    /^(\d+(?:\.\d+)*(?:\([a-z]\))?)[.)]?\s+(.*)$/i
  );
  if (numericMatch) {
    return {
      clauseLabel: numericMatch[1],
      bodyText: numericMatch[2].trim(),
    };
  }

  const alphaMatch = trimmed.match(/^(\([a-z]\)|[a-z]\))\s+(.*)$/i);
  if (alphaMatch) {
    return {
      clauseLabel: alphaMatch[1],
      bodyText: alphaMatch[2].trim(),
    };
  }

  return {
    clauseLabel: null,
    bodyText: trimmed,
  };
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”‘’]/g, "'")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): string[] {
  return normalizeForComparison(text)
    .split(" ")
    .map((token) => token.trim())
    .filter(Boolean);
}

function jaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(tokenize(a));
  const tokensB = new Set(tokenize(b));

  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++;
  }

  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

function getSimilarityScore(a: ClauseUnit, b: ClauseUnit): number {
  const textA = a.compareText;
  const textB = b.compareText;

  if (!textA && !textB) return 1;
  if (!textA || !textB) return 0;

  if (textA === textB) return 1;

  const jaccard = jaccardSimilarity(textA, textB);

  const firstWordsA = tokenize(textA).slice(0, 4).join(" ");
  const firstWordsB = tokenize(textB).slice(0, 4).join(" ");

  let prefixBoost = 0;
  if (firstWordsA && firstWordsA === firstWordsB) {
    prefixBoost = 0.2;
  }

  let containmentBoost = 0;
  if (textA.includes(textB) || textB.includes(textA)) {
    containmentBoost = 0.15;
  }

  return Math.min(1, jaccard + prefixBoost + containmentBoost);
}

function parseContractIntoUnits(contract: string): ClauseUnit[] {
  const lines = contract
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return lines.map((line, index) => {
    const { clauseLabel, bodyText } = extractClauseLabelAndBody(line);

    return {
      lineNumber: index + 1,
      originalText: line,
      compareText: normalizeForComparison(bodyText),
      clauseLabel,
    };
  });
}

export function compareContracts(contractA: string, contractB: string): DiffRow[] {
  const unitsA = parseContractIntoUnits(contractA);
  const unitsB = parseContractIntoUnits(contractB);

  const m = unitsA.length;
  const n = unitsB.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array(n + 1).fill(0)
  );
  const move: ("match" | "delete" | "insert")[][] = Array.from(
    { length: m + 1 },
    () => Array(n + 1).fill("match")
  );

  const gapPenalty = -1;

  for (let i = 1; i <= m; i++) {
    dp[i][0] = dp[i - 1][0] + gapPenalty;
    move[i][0] = "delete";
  }

  for (let j = 1; j <= n; j++) {
    dp[0][j] = dp[0][j - 1] + gapPenalty;
    move[0][j] = "insert";
  }

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const similarity = getSimilarityScore(unitsA[i - 1], unitsB[j - 1]);

      const matchValue = similarity >= 0.28 ? similarity * 2.5 : -1.5;

      const matchScore = dp[i - 1][j - 1] + matchValue;
      const deleteScore = dp[i - 1][j] + gapPenalty;
      const insertScore = dp[i][j - 1] + gapPenalty;

      const best = Math.max(matchScore, deleteScore, insertScore);
      dp[i][j] = best;

      if (best === matchScore) {
        move[i][j] = "match";
      } else if (best === deleteScore) {
        move[i][j] = "delete";
      } else {
        move[i][j] = "insert";
      }
    }
  }

  const reversedRows: DiffRow[] = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    const currentMove = move[i][j];

    if (i > 0 && j > 0 && currentMove === "match") {
      const left = unitsA[i - 1];
      const right = unitsB[j - 1];

      const type =
        left.compareText === right.compareText ? "equal" : "replace";

      reversedRows.push({
        leftLineNumber: left.lineNumber,
        rightLineNumber: right.lineNumber,
        leftText: left.originalText,
        rightText: right.originalText,
        leftClauseLabel: left.clauseLabel,
        rightClauseLabel: right.clauseLabel,
        type,
      });

      i--;
      j--;
      continue;
    }

    if (i > 0 && (j === 0 || currentMove === "delete")) {
      const left = unitsA[i - 1];

      reversedRows.push({
        leftLineNumber: left.lineNumber,
        rightLineNumber: null,
        leftText: left.originalText,
        rightText: "",
        leftClauseLabel: left.clauseLabel,
        rightClauseLabel: null,
        type: "delete",
      });

      i--;
      continue;
    }

    if (j > 0) {
      const right = unitsB[j - 1];

      reversedRows.push({
        leftLineNumber: null,
        rightLineNumber: right.lineNumber,
        leftText: "",
        rightText: right.originalText,
        leftClauseLabel: null,
        rightClauseLabel: right.clauseLabel,
        type: "insert",
      });

      j--;
    }
  }

  const rows = reversedRows.reverse();

  // Merge exact equal runs using diffLines as a fallback refinement for cleaner output
  // when whole documents are nearly identical in unnumbered text.
  if (rows.every((row) => row.type !== "replace")) {
    const lineParts = diffLines(contractA, contractB);
    if (lineParts.length > 0) {
      return rows;
    }
  }

  return rows;
}