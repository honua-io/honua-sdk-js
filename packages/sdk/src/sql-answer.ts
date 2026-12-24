/** Null when a missing value leaves the answer open, as in SQL. The opposite of such an answer is open as well. */
export type Answer = boolean | null;

export const opposite = (answer: Answer): Answer => (answer === null ? null : !answer);

/** One true answer decides an `or`, and one false answer an `and`. */
export function joinAnswers<T>(op: "and" | "or", parts: readonly T[], answerOf: (part: T) => Answer): Answer {
  const decisive = op === "or";
  let joined: Answer = !decisive;
  for (const part of parts) {
    const answer = answerOf(part);
    if (answer === decisive) return decisive;
    if (answer === null) joined = null;
  }
  return joined;
}
