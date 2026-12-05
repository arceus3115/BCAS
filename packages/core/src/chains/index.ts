/**
 * Causal chain plugin registry exports and default v104 chain registry factory.
 */

import type { WorldParams } from "../types.ts";
import { adCascadeBasicChain, adCascadeExpandedChain } from "./ad-cascade.ts";
import { agingChain } from "./aging.ts";
import { cardiovascularChain } from "./cardiovascular.ts";
import { earlyNonAdChain } from "./early-non-ad.ts";
import { engagementChain } from "./engagement.ts";
import { fallingResilienceChain } from "./falling-resilience.ts";
import { lateChain } from "./late.ts";
import { lewyBodyChain } from "./lewy-body.ts";
import { ChainRegistry } from "./registry.ts";
import { sleepChain } from "./sleep.ts";
import { strokeChain } from "./stroke.ts";
import { terminalDeclineChain } from "./terminal-decline.ts";

export * from "./ad-cascade.ts";
export * from "./aging.ts";
export * from "./cardiovascular.ts";
export * from "./early-non-ad.ts";
export * from "./engagement.ts";
export * from "./falling-resilience.ts";
export * from "./late.ts";
export * from "./lewy-body.ts";
export * from "./registry.ts";
export * from "./sleep.ts";
export * from "./stroke.ts";
export * from "./terminal-decline.ts";

export const CORE_CAUSAL_CHAINS = [
  agingChain,
  fallingResilienceChain,
  adCascadeBasicChain,
  adCascadeExpandedChain,
  lateChain,
  cardiovascularChain,
  strokeChain,
  lewyBodyChain,
  earlyNonAdChain,
  sleepChain,
  engagementChain,
  terminalDeclineChain,
] as const;

/** Construct a `ChainRegistry` preloaded with all 8 v104 causal mechanisms (9 chain plugins). */
export function createDefaultChainRegistry(): ChainRegistry<WorldParams> {
  const registry = new ChainRegistry<WorldParams>();
  for (const chain of CORE_CAUSAL_CHAINS) {
    registry.register(chain);
  }
  return registry;
}

export const DEFAULT_CHAIN_REGISTRY: ChainRegistry<WorldParams> = createDefaultChainRegistry();
