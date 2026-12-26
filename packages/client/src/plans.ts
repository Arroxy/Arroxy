// A plan whose links share what they come to, read link by link.
import type { Read } from "@arroxy/contract/codec";
import type { PlanAnswer } from "@arroxy/contract/plan";

type Answer = Read<typeof PlanAnswer>;

/**
 * The answer with a plan for each link in `planned`, in the order asked, where
 * its links share plans; any other answer as it is.  Links that share one hold
 * the very same parts, so what a client works out of a part it can keep by it.
 */
export const eachPlanned = (a: Answer): Answer => {
  const { inputs, plans } = a;
  if (inputs === undefined || inputs.length === 0 || plans === undefined) return a;
  return {
    ...a,
    planned: inputs.map((input) => ({
      ...plans[input.plan!]!,
      input,
      ...(input.line === undefined ? {} : { line: input.line }),
    })),
  };
};
