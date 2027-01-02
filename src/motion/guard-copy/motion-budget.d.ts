// Types of motion-budget.js (the house motion budget as plain JavaScript, src/motion/guard-copy.ts).
export declare const BUDGET_PROPS: Set<string>;
export declare const MAX_MS: number;
export declare const MAX_TRAVEL_PX: number;
export declare const BUDGET_RULES: string[];
export declare function motionBudget(
  css: string,
  prefs: readonly { selector: RegExp; allows: RegExp }[],
): { rule: string; message: string }[];
