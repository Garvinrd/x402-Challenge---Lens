/**
 * analytics.ts
 *
 * Takes the raw data from algod.ts and turns it into the clean,
 * useful JSON shapes that customers actually pay for. This is where
 * the "product" lives -- the part that's worth charging money for is
 * the analysis/summarization, not just raw passthrough of node data.
 */

import { getAccountInfo, getAssetInfo, getRecentTransactions } from "./algod.js";

const MICROALGOS_PER_ALGO = 1_000_000;

/**
 * Endpoint 1: Account Snapshot
 * A clean, single-call summary of an address: balance, ASA holdings,
 * how many assets it created, and basic account metadata.
 */
export async function buildAccountSnapshot(address: string) {
  const info = await getAccountInfo(address);

  const assetsHeld = (info.assets ?? []).map((a) => ({
    assetId: Number(a.assetId),
    amount: Number(a.amount),
  }));

  return {
    address,
    algoBalance: Number(info.amount) / MICROALGOS_PER_ALGO,
    minBalanceRequired: Number(info.minBalance) / MICROALGOS_PER_ALGO,
    totalAssetsHeld: assetsHeld.length,
    assetsHeld,
    totalAssetsCreated: (info.createdAssets ?? []).length,
    status: info.status,
    round: Number(info.round),
  };
}

/**
 * Endpoint 2: ASA Token Health Check
 * Useful for any agent or user trying to gauge whether a token looks
 * legitimate before transacting: supply, decimals, freeze/clawback
 * authority, and creator address. (Note: true holder-concentration
 * stats require an indexer with asset-balance lookups; this version
 * reports the on-chain configuration available from algod directly,
 * and flags whether the asset has freeze/clawback enabled, which is
 * one of the most common rug-pull risk signals.)
 */
export async function buildAssetHealthCheck(assetId: number) {
  const info = await getAssetInfo(assetId);
  const params = info.params;

  if (!params) {
    throw new Error(`Asset ${assetId} exists but has no parameters (unexpected node response).`);
  }

  const hasFreezeAddress = !!params.freeze;
  const hasClawbackAddress = !!params.clawback;
  const hasManagerAddress = !!params.manager;

  const riskFlags: string[] = [];
  if (hasClawbackAddress) {
    riskFlags.push("CLAWBACK_ENABLED: creator can revoke tokens from any holder");
  }
  if (hasFreezeAddress) {
    riskFlags.push("FREEZE_ENABLED: creator can freeze this asset in any account");
  }
  if (hasManagerAddress) {
    riskFlags.push("MANAGER_ACTIVE: asset configuration can still be changed");
  }

  return {
    assetId,
    name: params.name ?? null,
    unitName: params.unitName ?? null,
    totalSupply: Number(params.total),
    decimals: params.decimals,
    creatorAddress: params.creator,
    managerAddress: params.manager ?? null,
    freezeAddress: params.freeze ?? null,
    clawbackAddress: params.clawback ?? null,
    defaultFrozen: params.defaultFrozen ?? false,
    riskFlags,
    riskScore: riskFlags.length, // simple 0-3 score, higher = more centralized control
  };
}

/**
 * Endpoint 3: Transaction History Digest
 * Summarizes recent transaction activity for an address instead of
 * dumping raw transaction objects -- counts, volume, and counterparties.
 */
export async function buildTransactionDigest(address: string, limit = 20) {
  const txns = await getRecentTransactions(address, limit);

  let totalPaymentsIn = 0;
  let totalPaymentsOut = 0;
  let totalAssetTransfers = 0;
  const counterparties = new Set<string>();

  for (const txn of txns) {
    if (txn.txType === "pay" && txn.paymentTransaction) {
      const amount = Number(txn.paymentTransaction.amount) / MICROALGOS_PER_ALGO;
      if (txn.sender === address) {
        totalPaymentsOut += amount;
        counterparties.add(txn.paymentTransaction.receiver);
      } else {
        totalPaymentsIn += amount;
        counterparties.add(txn.sender);
      }
    } else if (txn.txType === "axfer") {
      totalAssetTransfers += 1;
      if (txn.sender !== address) counterparties.add(txn.sender);
    }
  }

  return {
    address,
    transactionsAnalyzed: txns.length,
    totalPaymentsInAlgo: totalPaymentsIn,
    totalPaymentsOutAlgo: totalPaymentsOut,
    assetTransferCount: totalAssetTransfers,
    uniqueCounterparties: counterparties.size,
  };
}
