/**
 * Learned placement for photo try-on, per kind of product: added to the built-in fit.
 * lift: % of face height (+ down), size: multiplier, dx: % of face width (+ right), roll: degrees.
 *
 * Written by `training/learn.ts` from photos and videos of people wearing real products.
 * Until training has been run on real examples, everything is neutral.
 */
import type { FitKind } from "./photo-fit.ts";

export type Learned = { lift: number; size: number; dx: number; roll: number; examples: number };

export const PLACEMENT: Partial<Record<FitKind, Learned>> = {};
