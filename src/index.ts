/**
 * index.ts
 *
 * The main server. This is the file that actually runs.
 *
 * What it does:
 *   1. Defines three paid routes (account snapshot, ASA health check,
 *      transaction digest).
 *   2. Wraps them with x402 payment-gating middleware, so a caller must
 *      pay (in USDC or ALGO on Algorand Mainnet) before getting a response.
 *   3. Delegates payment verification/settlement to the GoPlausible
 *      facilitator -- this server never touches anyone's funds directly.
 *
 * You should not need to edit this file. All the settings you might want
 * to change (prices, wallet address, port) live in the .env file instead.
 */

import { config } from "dotenv";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactAvmScheme } from "@x402/avm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { Network } from "@x402/core/types";

import { checkAlgodConnection } from "./algod.js";
import {
  buildAccountSnapshot,
  buildAssetHealthCheck,
  buildTransactionDigest,
} from "./analytics.js";

config();

// ---------------------------------------------------------------------
// Required configuration -- the server refuses to start if any of this
// is missing, rather than starting broken and confusing you later.
// ---------------------------------------------------------------------

const avmAddress: string = process.env.AVM_ADDRESS ?? "";
if (!avmAddress) {
  console.error("Missing AVM_ADDRESS in .env -- this is the wallet that gets paid.");
  process.exit(1);
}

const facilitatorUrl = process.env.FACILITATOR_URL ?? "https://facilitator.goplausible.xyz";
const algorandNetwork = (process.env.ALGORAND_NETWORK_CAIP ??
  "algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=") as Network; // mainnet

const port = Number(process.env.PORT ?? 4021);

// ---------------------------------------------------------------------
// x402 plumbing
// ---------------------------------------------------------------------

const facilitatorClient = new HTTPFacilitatorClient({ url: facilitatorUrl });

const server = new x402ResourceServer(facilitatorClient).register(
  algorandNetwork,
  new ExactAvmScheme(),
);

/**
 * Builds the "accepts" list for a route: pay in USDC OR pay in ALGO.
 *
 * USDC option: uses the simple "$0.01" shorthand. The AVM scheme
 * automatically converts this to USDC (Algorand mainnet ASA 31566704)
 * at 1:1 since USDC is a USD-pegged stablecoin -- no live price feed needed.
 *
 * ALGO option: ALGO is NOT pegged to USD, so there's no automatic
 * USD->ALGO conversion built into the SDK. We specify a fixed amount
 * of microAlgos directly instead. Update ALGO_PRICE_TABLE below if you
 * want to adjust these as ALGO's price moves.
 */
const ALGO_PRICE_TABLE: Record<string, string> = {
  "$0.01": "20000", // ~0.02 ALGO in microAlgos
  "$0.02": "40000", // ~0.04 ALGO in microAlgos
  "$0.03": "60000", // ~0.06 ALGO in microAlgos
};

function pricedIn(usdPrice: string) {
  const algoMicroAmount = ALGO_PRICE_TABLE[usdPrice];
  if (!algoMicroAmount) {
    throw new Error(`No ALGO price configured for ${usdPrice}. Add it to ALGO_PRICE_TABLE.`);
  }

  return [
    {
      scheme: "exact",
      price: usdPrice, // resolves to USDC automatically
      network: algorandNetwork,
      payTo: avmAddress,
    },
    {
      scheme: "exact",
      price: { asset: "0", amount: algoMicroAmount }, // 0 = native ALGO
      network: algorandNetwork,
      payTo: avmAddress,
    },
  ];
}

const app = new Hono();

app.use(
  paymentMiddleware(
    {
      "GET /account/:address": {
        accepts: pricedIn("$0.01"),
        description: "Algorand account snapshot: balance, ASA holdings, account metadata",
        mimeType: "application/json",
      },
      "GET /asset/:assetId/health": {
        accepts: pricedIn("$0.02"),
        description: "ASA token health check: supply, decimals, freeze/clawback risk flags",
        mimeType: "application/json",
      },
      "GET /account/:address/transactions": {
        accepts: pricedIn("$0.03"),
        description: "Transaction history digest: volume, counterparties, transfer counts",
        mimeType: "application/json",
      },
    },
    server,
  ),
);

// ---------------------------------------------------------------------
// Free routes -- no payment required. Useful for health checks and for
// letting potential customers see the service is alive before they pay.
// ---------------------------------------------------------------------

app.get("/", (c) =>
  c.json({
    service: "AlgoLens",
    description: "Pay-per-request Algorand chain data, sourced from a self-hosted node.",
    endpoints: [
      "GET /account/:address - $0.01",
      "GET /asset/:assetId/health - $0.02",
      "GET /account/:address/transactions - $0.03",
    ],
  }),
);

app.get("/health", (c) => c.json({ status: "ok" }));

// ---------------------------------------------------------------------
// Paid routes -- the actual product
// ---------------------------------------------------------------------

app.get("/account/:address", async (c) => {
  const address = c.req.param("address");
  try {
    const snapshot = await buildAccountSnapshot(address);
    return c.json(snapshot);
  } catch (err) {
    console.error("[/account/:address] error:", err);
    return c.json({ error: "Could not fetch account info. Is the address valid?" }, 400);
  }
});

app.get("/asset/:assetId/health", async (c) => {
  const assetId = Number(c.req.param("assetId"));
  if (!Number.isInteger(assetId) || assetId <= 0) {
    return c.json({ error: "assetId must be a positive integer" }, 400);
  }
  try {
    const health = await buildAssetHealthCheck(assetId);
    return c.json(health);
  } catch (err) {
    console.error("[/asset/:assetId/health] error:", err);
    return c.json({ error: "Could not fetch asset info. Does this asset ID exist?" }, 400);
  }
});

app.get("/account/:address/transactions", async (c) => {
  const address = c.req.param("address");
  const limitParam = c.req.query("limit");
  const limit = limitParam ? Number(limitParam) : 20;
  try {
    const digest = await buildTransactionDigest(address, limit);
    return c.json(digest);
  } catch (err) {
    console.error("[/account/:address/transactions] error:", err);
    return c.json({ error: "Could not fetch transaction history for this address." }, 400);
  }
});

// ---------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------

async function main() {
  try {
    await checkAlgodConnection();
  } catch (err) {
    console.error(
      "\n[STARTUP ERROR] Could not reach your Algorand node.\n" +
        "Check that algod is running and that ALGOD_SERVER / ALGOD_PORT / ALGOD_TOKEN " +
        "in your .env file are correct.\n",
    );
    console.error(err);
    process.exit(1);
  }

  serve({ fetch: app.fetch, port });
  console.log(`\n[AlgoLens] Listening on http://localhost:${port}`);
  console.log(`[AlgoLens] Payments settle to: ${avmAddress}`);
  console.log(`[AlgoLens] Facilitator: ${facilitatorUrl}\n`);
}

main();
