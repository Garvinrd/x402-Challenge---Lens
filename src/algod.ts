/**
 * algod.ts
 *
 * This file is the ONLY place in the project that talks directly to your
 * Algorand node (algod). Every other file asks functions in here for data.
 *
 * Why this matters for you, Richard: if your node's address, port, or token
 * ever changes, you only need to update the .env file -- nothing in this
 * code needs to change.
 */

import algosdk from "algosdk";

const ALGOD_SERVER = process.env.ALGOD_SERVER ?? "http://localhost";
const ALGOD_PORT = process.env.ALGOD_PORT ?? "4001";
const ALGOD_TOKEN = process.env.ALGOD_TOKEN ?? "";

// Fallback public indexer, used ONLY for historical transaction lookups
// if you don't have a local indexer running. Your own node is still used
// for every other endpoint (account balances, ASA info, etc).
const PUBLIC_INDEXER_SERVER =
  process.env.PUBLIC_INDEXER_SERVER ?? "https://mainnet-idx.algonode.cloud";

export const algodClient = new algosdk.Algodv2(
  ALGOD_TOKEN,
  ALGOD_SERVER,
  ALGOD_PORT,
);

// Used only as a fallback for indexer-style historical queries.
export const publicIndexerClient = new algosdk.Indexer(
  "",
  PUBLIC_INDEXER_SERVER,
  "",
);

/**
 * Confirms we can actually reach the configured algod node.
 * Called once on startup so failures show up immediately in the logs
 * instead of silently failing on the first real customer request.
 */
export async function checkAlgodConnection(): Promise<void> {
  const status = await algodClient.status().do();
  console.log(
    `[algod] Connected. Node is on round ${status.lastRound} ` +
      `(catchup time: ${status.catchupTime}ms)`,
  );
}

/**
 * Fetches full account info (balance, ASA holdings, created assets, etc)
 * directly from your own node. This is the core "node-backed" data source
 * that makes this service genuinely useful instead of just another wrapper
 * around a public API.
 */
export async function getAccountInfo(address: string) {
  return algodClient.accountInformation(address).do();
}

/**
 * Fetches the on-chain parameters for a given Algorand Standard Asset (ASA),
 * e.g. total supply, decimals, freeze/clawback addresses, unit name.
 */
export async function getAssetInfo(assetId: number) {
  return algodClient.getAssetByID(assetId).do();
}

/**
 * Fetches recent transaction history for an address.
 * Uses the local indexer if configured, otherwise falls back to the
 * public AlgoNode indexer. Either way, this is the one function that
 * needs an indexer rather than plain algod.
 */
export async function getRecentTransactions(address: string, limit = 20) {
  const useLocalIndexer = process.env.INDEXER_SERVER && process.env.INDEXER_PORT;

  const client = useLocalIndexer
    ? new algosdk.Indexer(
        process.env.INDEXER_TOKEN ?? "",
        process.env.INDEXER_SERVER!,
        process.env.INDEXER_PORT!,
      )
    : publicIndexerClient;

  const result = await client
    .lookupAccountTransactions(address)
    .limit(limit)
    .do();

  return result.transactions;
}
