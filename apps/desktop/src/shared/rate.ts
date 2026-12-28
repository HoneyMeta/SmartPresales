// How fast the voices are played. Apart from the settings, so that the pages can use it without the engine behind them.
export const RATE = { min: 0.8, max: 2, steps: [1, 1.2, 1.4, 1.6, 1.8] };
/** The next one on the button of the floating bar; after the fastest comes the slowest. */
export const nextRate = (r: number) => RATE.steps.find((x) => x > r + 0.01) ?? RATE.steps[0]!;
/** Minutes a script takes at this speed: its text and its own figure are for speed 1. */
export const minutesAt = (minutes: number, rate: number) => Math.max(1, Math.round(minutes / rate));
