# AlgoLens

Pay-per-request Algorand chain data, sourced from a self-hosted node, built for the [Algorand Global x402 Challenge](https://algorand.co/global-x402-challenge).

## What this is

Most builders shipping x402 endpoints for this challenge will need Algorand chain data (account balances, ASA token info, transaction history) for their own AI agents and demos -- but running and maintaining an Algorand node is real infrastructure work most people will want to avoid. AlgoLens sells that data, pay-per-call, sourced from a node I run myself, in **USDC or ALGO** on Algorand Mainnet via the [GoPlausible x402 facilitator](https://facilitator.goplausible.xyz).

In short: it's the pickaxe, not the gold.

## Endpoints

| Route | Price | Returns |
|---|---|---|
| `GET /account/:address` | $0.01 | Balance, ASA holdings, account metadata |
| `GET /asset/:assetId/health` | $0.02 | Token supply, decimals, freeze/clawback risk flags |
| `GET /account/:address/transactions` | $0.03 | Transaction volume, counterparties, transfer counts |

All routes are gated by [x402](https://algorand.co/agentic-commerce/x402/developers) payment middleware -- callers receive an HTTP 402 with payment requirements, pay in USDC or ALGO, and retry to get the data.

## Architecture

```
Client/Agent --> AlgoLens (this server) --> GoPlausible Facilitator (verifies payment)
                       |
                       v
                  Your Algorand Node (algod)
```

This server never touches anyone's funds directly -- the facilitator handles payment verification and settlement. This server's only job is to define what's for sale, check the facilitator's go-ahead, and then query the node for data.

## Setup

1. `npm install`
2. Copy `.env.example` to `.env` and fill in your values (your wallet address, your node's connection details).
3. `npm run dev` to run locally, or `npm run build && npm start` for production.

See `.env.example` for full configuration details.

## Project structure

- `src/algod.ts` -- all communication with the Algorand node lives here.
- `src/analytics.ts` -- turns raw node data into the clean JSON responses customers pay for.
- `src/index.ts` -- the HTTP server and x402 payment-gating configuration.

## Status

Built for the Global x402 Challenge (mid-July - October). Long-term, this is intended to keep running as general-purpose paid infrastructure for Algorand builders, independent of the competition.
