import { isEthereumWallet } from "@dynamic-labs/ethereum";
import { DynamicWidget, useDynamicContext } from "@dynamic-labs/sdk-react-core";
import { isSolanaWallet } from "@dynamic-labs/solana";
import type {
  ActivityFilter,
  Asset,
  AssetIdentifier,
  AssetPrices,
  Chain,
  InflowOperation,
  LiquidiumAccountInput,
  LiquidiumAccountType,
  LiquidiumClient,
  Pool,
  ProtocolActivityOperation,
  QuoteRequest,
  SigningChain,
  UserTransactionHistoryOperation,
  UserTransactionHistoryState,
  WalletAdapter,
} from "@liquidium/client";
import { isAssetIdentifier } from "@liquidium/client";
import { useMemo, useState } from "react";

import { createConnectedWalletAdapter } from "./dynamic-wallet";
import type { SharedExampleState } from "./example-state";
import { METHOD_ARG_REFERENCES } from "./generated-method-arg-references";
import { createLiquidiumClient } from "./lib/client";

const MIN_LIST_LIMIT = 1;
const MAX_LIST_LIMIT = 1000;
const MAX_HISTORY_LIMIT = 200;
const MAX_PROTOCOL_ACTIVITY_LIMIT = 100;
const DEFAULT_MOCK_SIGNATURE = "replace-with-real-signature";
const DEFAULT_MOCK_TX_HASH = "0xmockedtxhash";
// SOL transaction signatures are 64 base58-encoded bytes.
const DEFAULT_MOCK_SOL_SIGNATURE =
  "99eUso3aSbE9tqGSTXzo3TLfKb9RkMTURrHKQ1K7Zh3BbeqPevr5E1iCbpTjqHuTFLtfxTTD5ekfVuZFzQyEQf8";
const WALLET_EXECUTION_METHODS = new Set([
  "accounts.createProfile",
  "lending.borrow",
  "lending.withdraw",
  "lending.supply",
]);
const HISTORY_OPERATIONS = [
  "deposit",
  "borrow",
  "repayment",
  "withdrawal",
  "liquidation",
] as const satisfies readonly UserTransactionHistoryOperation[];
const HISTORY_STATES = [
  "action_required",
  "confirming",
  "processing",
  "completed",
  "failed",
] as const satisfies readonly UserTransactionHistoryState[];

type MethodDefinition = {
  id: string;
  label: string;
  defaultArgs: string;
  execute: (
    client: LiquidiumClient,
    input: unknown,
    walletAdapter?: WalletAdapter
  ) => unknown | Promise<unknown>;
};

const SDK_METHODS: MethodDefinition[] = [
  {
    id: "accounts.prepareCreateProfile",
    label: "accounts.prepareCreateProfile",
    defaultArgs: '{\n  "account": "0xYourWalletAddress"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.accounts.prepareCreateProfile({
        account: expectNonEmptyString(args.account, "account"),
      });
    },
  },
  {
    id: "accounts.createProfile",
    label: "accounts.createProfile",
    defaultArgs:
      '{\n  "account": "0xYourWalletAddress",\n  "chain": "ETH",\n  "mockSignature": "replace-with-real-signature"\n}',
    execute: async (client, input, walletAdapter) => {
      const args = expectObject(input);
      return await client.accounts.createProfile({
        account: expectNonEmptyString(args.account, "account"),
        chain: expectSigningChain(args.chain, "chain"),
        walletAdapter:
          walletAdapter ??
          createMockWalletAdapter(
            expectNonEmptyString(args.mockSignature, "mockSignature")
          ),
      });
    },
  },
  {
    id: "accounts.getProfileId",
    label: "accounts.getProfileId",
    defaultArgs: '{\n  "walletAddress": "0xYourWalletAddress"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.accounts.getProfileId(
        expectNonEmptyString(args.walletAddress, "walletAddress")
      );
    },
  },
  {
    id: "accounts.profileExists",
    label: "accounts.profileExists",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.accounts.profileExists(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "accounts.getWalletNonce",
    label: "accounts.getWalletNonce",
    defaultArgs: '{\n  "walletAddress": "0xYourWalletAddress"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.accounts.getWalletNonce(
        expectNonEmptyString(args.walletAddress, "walletAddress")
      );
    },
  },
  {
    id: "accounts.listLinkedWallets",
    label: "accounts.listLinkedWallets",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.accounts.listLinkedWallets(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "market.listPools",
    label: "market.listPools",
    defaultArgs: "{}",
    execute: async (client) => {
      return await client.market.listPools();
    },
  },
  {
    id: "market.getAssetPrices",
    label: "market.getAssetPrices",
    defaultArgs: "{}",
    execute: async (client) => {
      return await client.market.getAssetPrices();
    },
  },
  {
    id: "market.getAssetPriceSnapshot",
    label: "market.getAssetPriceSnapshot",
    defaultArgs: "{}",
    execute: async (client) => {
      return await client.market.getAssetPriceSnapshot();
    },
  },
  {
    id: "market.findPool",
    label: "market.findPool",
    defaultArgs: '{\n  "asset": "BTC",\n  "chain": "BTC"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.market.findPool(
        expectAssetIdentifier(args.asset, args.chain)
      );
    },
  },
  {
    id: "market.getPoolRate",
    label: "market.getPoolRate",
    defaultArgs: '{\n  "poolId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.market.getPoolRate(
        expectNonEmptyString(args.poolId, "poolId")
      );
    },
  },
  {
    id: "market.getReserveData",
    label: "market.getReserveData",
    defaultArgs: '{\n  "asset": "BTC",\n  "chain": "BTC"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.market.getReserveData(
        expectAssetIdentifier(args.asset, args.chain)
      );
    },
  },
  {
    id: "positions.getPosition",
    label: "positions.getPosition",
    defaultArgs: '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getPosition(
        expectNonEmptyString(args.profileId, "profileId"),
        expectNonEmptyString(args.poolId, "poolId")
      );
    },
  },
  {
    id: "positions.listPositions",
    label: "positions.listPositions",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.listPositions(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "positions.getHealthFactor",
    label: "positions.getHealthFactor",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getHealthFactor(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "positions.getUserStats",
    label: "positions.getUserStats",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getUserStats(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "positions.getUserPositionSummary",
    label: "positions.getUserPositionSummary",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getUserPositionSummary(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "positions.getUserReserves",
    label: "positions.getUserReserves",
    defaultArgs: '{\n  "profileId": "aaaaa-aa"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getUserReserves(
        expectNonEmptyString(args.profileId, "profileId")
      );
    },
  },
  {
    id: "positions.getMaxRepayAmount",
    label: "positions.getMaxRepayAmount",
    defaultArgs: '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getMaxRepayAmount(
        expectNonEmptyString(args.profileId, "profileId"),
        expectNonEmptyString(args.poolId, "poolId")
      );
    },
  },
  {
    id: "positions.getFullWithdrawAmount",
    label: "positions.getFullWithdrawAmount",
    defaultArgs: '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.positions.getFullWithdrawAmount(
        expectNonEmptyString(args.profileId, "profileId"),
        expectNonEmptyString(args.poolId, "poolId")
      );
    },
  },
  {
    id: "activities.list",
    label: "activities.list",
    defaultArgs: '{\n  "shortRef": "Y7R19F",\n  "filter": "all"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const request = args.shortRef
        ? {
            shortRef: expectNonEmptyString(args.shortRef, "shortRef"),
            filter: expectOptionalActivityFilter(args.filter, "filter"),
          }
        : {
            profileId: expectNonEmptyString(args.profileId, "profileId"),
            filter: expectOptionalActivityFilter(args.filter, "filter"),
          };

      return await client.activities.list({
        ...request,
      });
    },
  },
  {
    id: "simpleLoans.create",
    label: "simpleLoans.create",
    defaultArgs:
      '{\n  "collateral": {\n    "poolId": "hkmli-faaaa-aaaar-qb4ba-cai",\n    "asset": "BTC",\n    "amount": "37000"\n  },\n  "borrow": {\n    "poolId": "hnnn4-iyaaa-aaaar-qb4bq-cai",\n    "asset": "USDT",\n    "amount": "9000000",\n    "chain": "ETH",\n    "destination": {\n      "type": "ChainAddress",\n      "address": "0xYourBorrowAddress"\n    }\n  },\n  "refund": {\n    "chain": "BTC",\n    "destination": {\n      "type": "ChainAddress",\n      "address": "bc1qYourRefundAddress"\n    }\n  },\n  "ltvMaxBps": "6800",\n  "depositWindowSeconds": "3600"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const collateral = expectObject(args.collateral, "collateral");
      const borrow = expectObject(args.borrow, "borrow");
      const refund = expectObject(args.refund, "refund");
      const borrowIdentifier = expectAssetIdentifier(
        borrow.asset,
        borrow.chain,
        "borrow"
      );

      return await client.simpleLoans.create({
        collateral: {
          poolId: expectNonEmptyString(collateral.poolId, "collateral.poolId"),
          asset: expectAsset(collateral.asset, "collateral.asset"),
          amount: expectBigInt(collateral.amount, "collateral.amount"),
        },
        borrow: {
          ...borrowIdentifier,
          poolId: expectNonEmptyString(borrow.poolId, "borrow.poolId"),
          amount: expectBigInt(borrow.amount, "borrow.amount"),
          destination: expectSimpleLoanAccount(
            borrow.destination,
            "borrow.destination"
          ),
        },
        refund: {
          chain: expectChain(refund.chain, "refund.chain"),
          destination: expectSimpleLoanAccount(
            refund.destination,
            "refund.destination"
          ),
        },
        ltvMaxBps: expectBigInt(args.ltvMaxBps, "ltvMaxBps"),
        depositWindowSeconds: expectBigInt(
          args.depositWindowSeconds,
          "depositWindowSeconds"
        ),
      });
    },
  },
  {
    id: "simpleLoans.getByRef",
    label: "simpleLoans.get({ ref })",
    defaultArgs: '{\n  "ref": "Y7R19F"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.simpleLoans.get({
        ref: expectNonEmptyString(args.ref, "ref"),
      });
    },
  },
  {
    id: "simpleLoans.getByLoanId",
    label: "simpleLoans.get({ loanId })",
    defaultArgs: '{\n  "loanId": "66"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.simpleLoans.get({
        loanId: expectBigInt(args.loanId, "loanId"),
      });
    },
  },
  {
    id: "simpleLoans.find",
    label: "simpleLoans.find",
    defaultArgs: '{\n  "query": "bc1qYourRefundOrDepositAddress"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.simpleLoans.find(
        expectNonEmptyString(args.query, "query")
      );
    },
  },
  {
    id: "activities.getStatus",
    label: "activities.getStatus",
    defaultArgs: '{\n  "profileId": "aaaaa-aa",\n  "id": "receipt-id"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.activities.getStatus({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        id: expectNonEmptyString(args.id, "id"),
      });
    },
  },
  {
    id: "history.getUserTransactionHistory",
    label: "history.getUserTransactionHistory",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "filters": {\n    "poolId": "",\n    "operations": ["deposit", "borrow"],\n    "states": ["completed"],\n    "limit": 20\n  }\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const filters = expectOptionalObject(args.filters, "filters");

      return await client.history.getUserTransactionHistory(
        expectNonEmptyString(args.profileId, "profileId"),
        filters
          ? {
              market: expectOptionalString(filters.market, "filters.market"),
              poolId: expectOptionalString(filters.poolId, "filters.poolId"),
              operations: expectOptionalStringValues(
                filters.operations,
                "filters.operations",
                HISTORY_OPERATIONS
              ),
              states: expectOptionalStringValues(
                filters.states,
                "filters.states",
                HISTORY_STATES
              ),
              cursor: expectOptionalString(filters.cursor, "filters.cursor"),
              from: expectOptionalString(filters.from, "filters.from"),
              to: expectOptionalString(filters.to, "filters.to"),
              limit: expectOptionalLimit(
                filters.limit,
                "filters.limit",
                MAX_HISTORY_LIMIT
              ),
            }
          : {}
      );
    },
  },
  {
    id: "history.getLiquidationHistory",
    label: "history.getLiquidationHistory",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "filters": {\n    "poolId": "",\n    "limit": 20\n  }\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const filters = expectOptionalObject(args.filters, "filters");

      return await client.history.getLiquidationHistory(
        expectNonEmptyString(args.profileId, "profileId"),
        filters
          ? {
              market: expectOptionalString(filters.market, "filters.market"),
              poolId: expectOptionalString(filters.poolId, "filters.poolId"),
              cursor: expectOptionalString(filters.cursor, "filters.cursor"),
              from: expectOptionalString(filters.from, "filters.from"),
              to: expectOptionalString(filters.to, "filters.to"),
              limit: expectOptionalLimit(
                filters.limit,
                "filters.limit",
                MAX_HISTORY_LIMIT
              ),
            }
          : {}
      );
    },
  },
  {
    id: "history.getProtocolActivity",
    label: "history.getProtocolActivity",
    defaultArgs:
      '{\n  "filters": {\n    "poolId": "",\n    "operations": ["deposit", "borrow"],\n    "limit": 20\n  }\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const filters = expectOptionalObject(args.filters, "filters");

      return await client.history.getProtocolActivity(
        filters
          ? {
              poolId: expectOptionalString(filters.poolId, "filters.poolId"),
              operations: expectOptionalStringValues<ProtocolActivityOperation>(
                filters.operations,
                "filters.operations",
                HISTORY_OPERATIONS
              ),
              limit: expectOptionalLimit(
                filters.limit,
                "filters.limit",
                MAX_PROTOCOL_ACTIVITY_LIMIT
              ),
            }
          : {}
      );
    },
  },
  {
    id: "quote.getQuote",
    label: "quote.getQuote",
    defaultArgs:
      '{\n  "request": {\n    "borrowAmount": "200000000",\n    "borrowPoolId": "aaaaa-aa",\n    "collateralPoolId": "bbbbb-bb",\n    "targetLtvBps": "3200"\n  },\n  "pools": [],\n  "prices": {}\n}',
    execute: (client, input) => {
      const args = expectObject(input);
      const requestValue = expectObject(args.request, "request");
      const quoteRequest: QuoteRequest = {
        borrowAmount: expectBigInt(
          requestValue.borrowAmount,
          "request.borrowAmount"
        ),
        borrowPoolId: expectNonEmptyString(
          requestValue.borrowPoolId,
          "request.borrowPoolId"
        ),
        collateralPoolId: expectNonEmptyString(
          requestValue.collateralPoolId,
          "request.collateralPoolId"
        ),
        targetLtvBps: expectBigInt(
          requestValue.targetLtvBps,
          "request.targetLtvBps"
        ),
      };

      return client.quote.getQuote(
        quoteRequest,
        expectArray(args.pools, "pools") as Pool[],
        expectObject(args.prices, "prices") as AssetPrices
      );
    },
  },
  {
    id: "lending.prepareWithdraw",
    label: "lending.prepareWithdraw",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb",\n  "amount": "10000",\n  "chain": "BTC",\n  "receiver": {\n    "address": "bc1..."\n  },\n  "signerWalletAddress": "bc1..."\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.lending.prepareWithdraw({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        poolId: expectNonEmptyString(args.poolId, "poolId"),
        amount: expectBigInt(args.amount, "amount"),
        chain: expectChain(args.chain, "chain"),
        receiver: expectReceiver(args.receiver, "receiver"),
        signerWalletAddress: expectNonEmptyString(
          args.signerWalletAddress,
          "signerWalletAddress"
        ),
      });
    },
  },
  {
    id: "lending.withdraw",
    label: "lending.withdraw",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb",\n  "amount": "10000",\n  "chain": "BTC",\n  "receiver": {\n    "address": "bc1..."\n  },\n  "signerWalletAddress": "bc1...",\n  "signerChain": "BTC",\n  "mockSignature": "replace-with-real-signature"\n}',
    execute: async (client, input, walletAdapter) => {
      const args = expectObject(input);
      return await client.lending.withdraw({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        poolId: expectNonEmptyString(args.poolId, "poolId"),
        amount: expectBigInt(args.amount, "amount"),
        chain: expectChain(args.chain, "chain"),
        receiver: expectReceiver(args.receiver, "receiver"),
        signerWalletAddress: expectNonEmptyString(
          args.signerWalletAddress,
          "signerWalletAddress"
        ),
        signerChain: expectSigningChain(args.signerChain, "signerChain"),
        signerWalletAdapter:
          walletAdapter ??
          createMockWalletAdapter(
            expectNonEmptyString(args.mockSignature, "mockSignature")
          ),
      });
    },
  },
  {
    id: "lending.prepareBorrow",
    label: "lending.prepareBorrow",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb",\n  "amount": "10000",\n  "chain": "BTC",\n  "receiver": {\n    "address": "bc1..."\n  },\n  "signerWalletAddress": "bc1..."\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      return await client.lending.prepareBorrow({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        poolId: expectNonEmptyString(args.poolId, "poolId"),
        amount: expectBigInt(args.amount, "amount"),
        chain: expectChain(args.chain, "chain"),
        receiver: expectReceiver(args.receiver, "receiver"),
        signerWalletAddress: expectNonEmptyString(
          args.signerWalletAddress,
          "signerWalletAddress"
        ),
      });
    },
  },
  {
    id: "lending.borrow",
    label: "lending.borrow",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb",\n  "amount": "10000",\n  "chain": "BTC",\n  "receiver": {\n    "address": "bc1..."\n  },\n  "signerWalletAddress": "bc1...",\n  "signerChain": "BTC",\n  "mockSignature": "replace-with-real-signature"\n}',
    execute: async (client, input, walletAdapter) => {
      const args = expectObject(input);
      return await client.lending.borrow({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        poolId: expectNonEmptyString(args.poolId, "poolId"),
        amount: expectBigInt(args.amount, "amount"),
        chain: expectChain(args.chain, "chain"),
        receiver: expectReceiver(args.receiver, "receiver"),
        signerWalletAddress: expectNonEmptyString(
          args.signerWalletAddress,
          "signerWalletAddress"
        ),
        signerChain: expectSigningChain(args.signerChain, "signerChain"),
        signerWalletAdapter:
          walletAdapter ??
          createMockWalletAdapter(
            expectNonEmptyString(args.mockSignature, "mockSignature")
          ),
      });
    },
  },
  {
    id: "lending.supply",
    label: "lending.supply",
    defaultArgs:
      '{\n  "profileId": "aaaaa-aa",\n  "poolId": "bbbbb-bb",\n  "action": "deposit",\n  "chain": "ETH",\n  "account": "0xYourWalletAddress",\n  "amount": "5000000000000000",\n  "mockTxHash": "0xmockedtxhash"\n}',
    execute: async (client, input, connectedWalletAdapter) => {
      const args = expectObject(input);
      const mockTxHash =
        expectOptionalString(args.mockTxHash, "mockTxHash") ??
        DEFAULT_MOCK_TX_HASH;
      const account = expectOptionalString(args.account, "account");
      const amount =
        args.amount === undefined
          ? undefined
          : expectBigInt(args.amount, "amount");
      const walletAdapter =
        account || amount || args.mockTxHash !== undefined
          ? (connectedWalletAdapter ??
            createMockWalletAdapter(DEFAULT_MOCK_SIGNATURE, mockTxHash))
          : undefined;
      const mechanism = expectOptionalSupplyMechanism(
        args.mechanism,
        "mechanism"
      );
      const chain = expectChain(args.chain, "chain");

      if (mechanism === "contractInteraction") {
        if (chain !== "ETH") {
          throw new Error("chain must be ETH for contractInteraction supply.");
        }

        return await client.lending.supply({
          profileId: expectNonEmptyString(args.profileId, "profileId"),
          poolId: expectNonEmptyString(args.poolId, "poolId"),
          action: expectSupplyAction(args.action, "action"),
          chain,
          mechanism,
          account: expectNonEmptyString(args.account, "account"),
          amount: expectBigInt(args.amount, "amount"),
          walletAdapter:
            connectedWalletAdapter ??
            createMockWalletAdapter(DEFAULT_MOCK_SIGNATURE, mockTxHash),
        });
      }

      if (walletAdapter) {
        return await client.lending.supply({
          profileId: expectNonEmptyString(args.profileId, "profileId"),
          poolId: expectNonEmptyString(args.poolId, "poolId"),
          action: expectSupplyAction(args.action, "action"),
          chain,
          account: expectNonEmptyString(args.account, "account"),
          amount: expectBigInt(args.amount, "amount"),
          walletAdapter,
        });
      }

      return await client.lending.supply({
        profileId: expectNonEmptyString(args.profileId, "profileId"),
        poolId: expectNonEmptyString(args.poolId, "poolId"),
        action: expectSupplyAction(args.action, "action"),
        chain,
      });
    },
  },
  {
    id: "lending.estimateInflowFee",
    label: "lending.estimateInflowFee",
    defaultArgs: '{\n  "asset": "USDT",\n  "chain": "ETH"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const identifier = expectAssetIdentifier(args.asset, args.chain);
      if (identifier.asset === "SOL") {
        return client.lending.estimateInflowFee({
          ...identifier,
          poolId: expectNonEmptyString(args.poolId, "poolId"),
          profileId: expectNonEmptyString(args.profileId, "profileId"),
          action: expectSupplyAction(args.action, "action"),
        });
      }
      return await client.lending.estimateInflowFee(identifier);
    },
  },
  {
    id: "lending.submitInflow",
    label: "lending.submitInflow",
    defaultArgs:
      '{\n  "txid": "replace-with-txid",\n  "chain": "BTC",\n  "operation": "deposit"\n}',
    execute: async (client, input) => {
      const args = expectObject(input);
      const txid = expectNonEmptyString(args.txid, "txid");
      const chain = expectOptionalInflowChain(args.chain, "chain");
      const operation = expectInflowOperation(args.operation, "operation");

      if (chain === "ICP") {
        return await client.lending.submitInflow({
          txid,
          chain,
          poolId: expectNonEmptyString(args.poolId, "poolId"),
          operation,
        });
      }

      return await client.lending.submitInflow({
        txid,
        chain,
        operation,
      });
    },
  },
  {
    id: "lending.isBorrowingDisabled",
    label: "lending.isBorrowingDisabled",
    defaultArgs: "{}",
    execute: async (client) => {
      return await client.lending.isBorrowingDisabled();
    },
  },
];

const SDK_METHOD_GROUPS = groupMethodsByModule(SDK_METHODS);

type SdkMethodQueryPageProps = SharedExampleState;

export function SdkMethodQueryPage({
  profileId,
  setProfileId,
  pools,
  setPools,
  prices,
  setPrices,
}: SdkMethodQueryPageProps) {
  const { primaryWallet } = useDynamicContext();
  const [selectedMethodId, setSelectedMethodId] = useState(SDK_METHODS[0].id);
  const [argsInput, setArgsInput] = useState(SDK_METHODS[0].defaultArgs);
  const [result, setResult] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [executionMode, setExecutionMode] = useState("mock");

  const selectedMethod = useMemo(() => {
    return (
      SDK_METHODS.find((method) => method.id === selectedMethodId) ??
      SDK_METHODS[0]
    );
  }, [selectedMethodId]);
  const selectedMethodArgReference =
    METHOD_ARG_REFERENCES[selectedMethod.id] ?? "No reference available.";

  const walletAddress = primaryWallet?.address ?? "";
  const walletChain = getWalletChainLabel(primaryWallet);

  async function runSelectedMethod() {
    setIsRunning(true);
    setErrorMessage(null);
    setResult("");

    const startedAtMs = Date.now();

    try {
      const parsedInput = JSON.parse(argsInput) as unknown;
      const client = createLiquidiumClient();
      const walletAdapter =
        executionMode === "connected" &&
        WALLET_EXECUTION_METHODS.has(selectedMethod.id)
          ? createConnectedWalletAdapter(primaryWallet)
          : undefined;
      const rawResult = await selectedMethod.execute(
        client,
        parsedInput,
        walletAdapter
      );
      if (
        ["accounts.createProfile", "accounts.getProfileId"].includes(
          selectedMethod.id
        ) &&
        (typeof rawResult === "string" || rawResult === null)
      ) {
        setProfileId(rawResult);
      }
      if (selectedMethod.id === "market.listPools") {
        setPools(rawResult as Pool[]);
      }
      if (selectedMethod.id === "market.getAssetPrices") {
        setPrices(rawResult as AssetPrices);
      }
      const elapsedMs = Date.now() - startedAtMs;

      setResult(
        createPrettyResult({
          methodId: selectedMethod.id,
          elapsedMs,
          payload: rawResult,
        })
      );
    } catch (error) {
      const elapsedMs = Date.now() - startedAtMs;
      const message = error instanceof Error ? error.message : "Unknown error";
      setErrorMessage(`${message} (${elapsedMs}ms)`);
    } finally {
      setIsRunning(false);
    }
  }

  function loadMethodTemplate(methodId: string) {
    const nextMethod = SDK_METHODS.find((method) => method.id === methodId);

    if (!nextMethod) {
      return;
    }

    setSelectedMethodId(nextMethod.id);
    setArgsInput(nextMethod.defaultArgs);
    setResult("");
    setErrorMessage(null);
  }

  function applyWalletDefaults() {
    if (!walletAddress) {
      setErrorMessage("Connect a wallet before applying wallet defaults.");
      return;
    }

    try {
      const currentArgs = JSON.parse(argsInput) as unknown;
      const argsObject = expectObject(currentArgs);

      const nextArgs: Record<string, unknown> = {
        ...argsObject,
      };
      const previousTransferChain = nextArgs.chain;
      const selectedPool = pools.find((pool) => pool.id === nextArgs.poolId);
      const isOutflow = [
        "lending.borrow",
        "lending.prepareBorrow",
        "lending.withdraw",
        "lending.prepareWithdraw",
      ].includes(selectedMethod.id);

      if (
        "account" in nextArgs ||
        [
          "accounts.createProfile",
          "accounts.prepareCreateProfile",
          "accounts.getProfileId",
          "accounts.getWalletNonce",
        ].includes(selectedMethod.id)
      ) {
        nextArgs.account = walletAddress;
      }

      if (
        "walletAddress" in nextArgs ||
        ["accounts.getProfileId", "accounts.getWalletNonce"].includes(
          selectedMethod.id
        )
      ) {
        nextArgs.walletAddress = walletAddress;
      }

      if ("signerWalletAddress" in nextArgs) {
        nextArgs.signerWalletAddress = walletAddress;
      }

      if ("newWalletAddress" in nextArgs) {
        nextArgs.newWalletAddress = walletAddress;
      }

      if ("chain" in nextArgs && (!isOutflow || !selectedPool)) {
        nextArgs.chain = walletChain;
      }

      if ("signerChain" in nextArgs) {
        nextArgs.signerChain = walletChain;
      }

      if (profileId && "profileId" in nextArgs) {
        nextArgs.profileId = profileId;
      }

      if (
        pools.length > 0 &&
        "poolId" in nextArgs &&
        (!selectedPool || selectedPool.frozen)
      ) {
        nextArgs.poolId = pools.find(
          (pool) => !pool.frozen && pool.chain === walletChain
        )?.id;
        if ("amount" in nextArgs) {
          nextArgs.amount = "";
        }
      }
      if (previousTransferChain !== nextArgs.chain && "amount" in nextArgs) {
        nextArgs.amount = "";
      }
      if (
        nextArgs.chain === walletChain &&
        nextArgs.receiver !== null &&
        typeof nextArgs.receiver === "object"
      ) {
        nextArgs.receiver = { ...nextArgs.receiver, address: walletAddress };
      }

      if (selectedMethod.id === "simpleLoans.create") {
        const compatiblePools = pools.filter(
          (pool) => pool.chain === walletChain
        );
        const collateralPool = compatiblePools[0];
        const borrowPool = compatiblePools[1] ?? compatiblePools[0];
        const collateral = expectObject(nextArgs.collateral, "collateral");
        const borrow = expectObject(nextArgs.borrow, "borrow");
        const refund = expectObject(nextArgs.refund, "refund");

        if (collateralPool) {
          collateral.poolId = collateralPool.id;
          collateral.asset = collateralPool.asset;
        }

        if (borrowPool) {
          borrow.poolId = borrowPool.id;
          borrow.asset = borrowPool.asset;
        }

        borrow.chain = walletChain;
        borrow.destination = walletAddress;
        refund.chain = walletChain;
        refund.destination = walletAddress;
      }

      if (pools.length > 0 && "request" in nextArgs) {
        const requestArgs = expectObject(nextArgs.request, "request");

        if ("borrowPoolId" in requestArgs) {
          requestArgs.borrowPoolId = pools[0]?.id;
        }

        if ("collateralPoolId" in requestArgs) {
          requestArgs.collateralPoolId = pools[1]?.id ?? pools[0]?.id;
        }
      }

      if (pools.length > 0 && "pools" in nextArgs) {
        nextArgs.pools = pools;
      }

      if (Object.keys(prices).length > 0 && "prices" in nextArgs) {
        nextArgs.prices = prices;
      }

      if ("mockSignature" in nextArgs) {
        nextArgs.mockSignature = DEFAULT_MOCK_SIGNATURE;
      }

      setArgsInput(JSON.stringify(nextArgs, jsonReplacer, 2));
      setErrorMessage(null);
    } catch {
      setErrorMessage("The current JSON is invalid. Reset template first.");
    }
  }

  return (
    <main className="app">
      <section className="section">
        <h1>SDK Method Query</h1>
        <p>
          Pick any SDK method, edit JSON args, and run it to inspect the raw
          return payload.
        </p>

        <DynamicWidget />
        <label>
          Execution mode
          <select
            value={executionMode}
            disabled={isRunning}
            onChange={(event) => setExecutionMode(event.target.value)}
          >
            <option value="mock">Mock wallet (no wallet prompts)</option>
            <option value="connected">
              Connected wallet (real signing and sends)
            </option>
          </select>
        </label>
        <p className="warning">
          Production Liquidium canisters use real mainnet assets. Connected
          wallet mode ignores mock signatures and transaction IDs. Review the
          JSON before running.
        </p>

        <div className="details">
          <div>
            <dt>Connected wallet</dt>
            <dd>{walletAddress || "Not connected"}</dd>
          </div>
          <div>
            <dt>Wallet chain</dt>
            <dd>{walletChain || "Unknown"}</dd>
          </div>
          <div>
            <dt>Profile ID</dt>
            <dd>{profileId ?? "Not created yet"}</dd>
          </div>
          <div>
            <dt>Pools loaded</dt>
            <dd>{pools.length}</dd>
          </div>
          <div>
            <dt>SDK config</dt>
            <dd>
              <code>resolveLiquidiumClientConfig()</code>
            </dd>
          </div>
        </div>

        <div className="field-grid">
          <label>
            Method
            <select
              value={selectedMethodId}
              onChange={(event) => {
                loadMethodTemplate(event.target.value);
              }}
            >
              {SDK_METHOD_GROUPS.map(({ moduleName, methods }) => (
                <optgroup key={moduleName} label={moduleName}>
                  {methods.map((method) => (
                    <option key={method.id} value={method.id}>
                      {method.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>

        <div className="query-workspace">
          <label className="query-input-label">
            JSON args
            <textarea
              className="query-json-input"
              value={argsInput}
              onChange={(event) => {
                setArgsInput(event.target.value);
              }}
              spellCheck={false}
            />
          </label>

          <aside className="method-reference" aria-label="Method argument type">
            <div className="method-reference-heading">
              <h3>Args type</h3>
              <span>{selectedMethod.label}</span>
            </div>
            <pre>{selectedMethodArgReference}</pre>
          </aside>
        </div>

        <div className="actions">
          <button
            type="button"
            onClick={runSelectedMethod}
            disabled={isRunning}
          >
            {isRunning ? "Running..." : "Run method"}
          </button>
          <button
            type="button"
            onClick={() => {
              setArgsInput(selectedMethod.defaultArgs);
            }}
            disabled={isRunning}
          >
            Reset template
          </button>
          <button
            type="button"
            onClick={applyWalletDefaults}
            disabled={isRunning}
          >
            Apply wallet defaults
          </button>
        </div>

        {errorMessage ? (
          <p className="error" role="alert">
            {errorMessage}
          </p>
        ) : null}

        {result ? (
          <div className="output">
            <h3>Raw result</h3>
            <pre>{result}</pre>
          </div>
        ) : null}
      </section>
    </main>
  );
}

function groupMethodsByModule(methods: MethodDefinition[]) {
  const methodsByModule = new Map<string, MethodDefinition[]>();

  for (const method of methods) {
    const moduleName = method.id.split(".", 1)[0];
    const moduleMethods = methodsByModule.get(moduleName) ?? [];

    moduleMethods.push(method);
    methodsByModule.set(moduleName, moduleMethods);
  }

  return Array.from(methodsByModule, ([moduleName, moduleMethods]) => ({
    moduleName,
    methods: moduleMethods,
  }));
}

function createMockWalletAdapter(
  signature: string,
  txHash = DEFAULT_MOCK_TX_HASH
): WalletAdapter {
  return {
    signMessage: async () => signature,
    sendBtcTransaction: async () => txHash,
    sendEthTransaction: async () => txHash,
    sendIcrcTransfer: async () => txHash,
    sendSolTransaction: async () =>
      txHash === DEFAULT_MOCK_TX_HASH ? DEFAULT_MOCK_SOL_SIGNATURE : txHash,
  };
}

function createPrettyResult(params: {
  methodId: string;
  elapsedMs: number;
  payload: unknown;
}): string {
  return JSON.stringify(
    {
      method: params.methodId,
      elapsedMs: params.elapsedMs,
      payload: params.payload,
    },
    jsonReplacer,
    2
  );
}

function jsonReplacer(key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "function") {
    return `[Function ${key || "anonymous"}]`;
  }

  if (value === undefined) {
    return "[undefined]";
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }

  return value;
}

function expectObject(
  value: unknown,
  fieldName = "input"
): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  throw new Error(`${fieldName} must be a JSON object.`);
}

function expectOptionalObject(
  value: unknown,
  fieldName: string
): Record<string, unknown> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return expectObject(value, fieldName);
}

function expectArray(value: unknown, fieldName: string): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  throw new Error(`${fieldName} must be an array.`);
}

function expectNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string") {
    throw new Error(`${fieldName} must be a string.`);
  }

  const trimmedValue = value.trim();
  if (!trimmedValue) {
    throw new Error(`${fieldName} is required.`);
  }

  return trimmedValue;
}

function expectOptionalString(
  value: unknown,
  fieldName: string
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new Error(`${fieldName} must be a string when provided.`);
  }

  const trimmedValue = value.trim();
  return trimmedValue || undefined;
}

function expectBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value === "bigint") {
    return value;
  }

  if (typeof value === "number" && Number.isInteger(value)) {
    return BigInt(value);
  }

  if (typeof value === "string") {
    const trimmedValue = value.trim();
    if (!trimmedValue) {
      throw new Error(`${fieldName} cannot be empty.`);
    }

    return BigInt(trimmedValue);
  }

  throw new Error(`${fieldName} must be an integer string, number, or bigint.`);
}

function expectOptionalLimit(
  value: unknown,
  fieldName: string,
  maximumLimit = MAX_LIST_LIMIT
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${fieldName} must be an integer.`);
  }

  if (value < MIN_LIST_LIMIT || value > maximumLimit) {
    throw new Error(
      `${fieldName} must be between ${MIN_LIST_LIMIT} and ${maximumLimit}.`
    );
  }

  return value;
}

function expectOptionalStringValues<T extends string>(
  value: unknown,
  fieldName: string,
  allowedValues: readonly T[]
): T[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const values = expectArray(value, fieldName).map((item, index) =>
    expectNonEmptyString(item, `${fieldName}[${index}]`)
  );

  for (const value of values) {
    if (!allowedValues.includes(value as T)) {
      throw new Error(
        `${fieldName} must contain only: ${allowedValues.join(", ")}.`
      );
    }
  }

  return values as T[];
}

function expectChain(value: unknown, fieldName: string): Chain {
  const chain = expectNonEmptyString(value, fieldName).toUpperCase();

  if (
    chain === "BTC" ||
    chain === "ETH" ||
    chain === "ICP" ||
    chain === "SOL"
  ) {
    return chain;
  }

  throw new Error(`${fieldName} must be BTC, ETH, ICP, or SOL.`);
}

function expectSigningChain(value: unknown, fieldName: string): SigningChain {
  const chain = expectNonEmptyString(value, fieldName).toUpperCase();

  if (chain === "BTC" || chain === "ETH" || chain === "SOL") {
    return chain;
  }

  throw new Error(`${fieldName} must be BTC, ETH, or SOL.`);
}

function expectAsset(value: unknown, fieldName: string): Asset {
  const asset = expectNonEmptyString(value, fieldName).toUpperCase();

  if (
    asset === "BTC" ||
    asset === "ETH" ||
    asset === "ICP" ||
    asset === "SOL" ||
    asset === "USDC" ||
    asset === "USDT"
  ) {
    return asset;
  }

  throw new Error(`${fieldName} must be BTC, ETH, ICP, SOL, USDC, or USDT.`);
}

function expectAssetIdentifier(
  assetValue: unknown,
  chainValue: unknown,
  fieldPrefix?: string
): AssetIdentifier {
  const assetField = fieldPrefix ? `${fieldPrefix}.asset` : "asset";
  const chainField = fieldPrefix ? `${fieldPrefix}.chain` : "chain";
  const identifier = {
    asset: expectAsset(assetValue, assetField),
    chain: expectChain(chainValue, chainField),
  };

  if (isAssetIdentifier(identifier)) {
    return identifier;
  }

  throw new Error(
    `${chainField} and ${assetField} must form a supported Chain + Asset pair.`
  );
}

function expectReceiver(
  value: unknown,
  fieldName: string
): LiquidiumAccountInput {
  if (typeof value === "string") {
    return expectNonEmptyString(value, fieldName);
  }

  const receiver = expectObject(value, fieldName);
  const address = expectNonEmptyString(
    receiver.address,
    `${fieldName}.address`
  );
  const type =
    receiver.type === undefined
      ? undefined
      : expectLiquidiumAccountType(receiver.type, `${fieldName}.type`);

  if (!type) {
    return address;
  }

  return {
    address,
    type,
  };
}

function expectLiquidiumAccountType(
  value: unknown,
  fieldName: string
): LiquidiumAccountType {
  const accountType = expectNonEmptyString(value, fieldName);

  if (
    accountType === "ChainAddress" ||
    accountType === "IcPrincipal" ||
    accountType === "IcpAccountIdentifier" ||
    accountType === "IcrcAccount"
  ) {
    return accountType;
  }

  throw new Error(
    `${fieldName} must be ChainAddress, IcPrincipal, IcpAccountIdentifier, or IcrcAccount.`
  );
}

function expectSimpleLoanAccount(
  value: unknown,
  fieldName: string
): LiquidiumAccountInput {
  if (typeof value === "string") {
    return expectNonEmptyString(value, fieldName);
  }

  return expectReceiver(value, fieldName);
}

function expectOptionalInflowChain(
  value: unknown,
  fieldName: string
): Chain | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return expectChain(value, fieldName);
}

function expectSupplyAction(
  value: unknown,
  fieldName: string
): "deposit" | "repayment" {
  const action = expectNonEmptyString(value, fieldName).toLowerCase();

  if (action === "deposit" || action === "repayment") {
    return action;
  }

  throw new Error(`${fieldName} must be deposit or repayment.`);
}

function expectOptionalSupplyMechanism(
  value: unknown,
  fieldName: string
): "contractInteraction" | undefined {
  const mechanism = expectOptionalString(value, fieldName);
  if (!mechanism) {
    return undefined;
  }

  if (mechanism === "contractInteraction") {
    return mechanism;
  }

  throw new Error(`${fieldName} must be contractInteraction when provided.`);
}

function expectInflowOperation(
  value: unknown,
  fieldName: string
): InflowOperation {
  const operation = expectNonEmptyString(value, fieldName).toLowerCase();

  if (operation === "deposit" || operation === "repayment") {
    return operation;
  }

  throw new Error(`${fieldName} must be deposit or repayment.`);
}

function expectOptionalActivityFilter(
  value: unknown,
  fieldName: string
): ActivityFilter | undefined {
  const filter = expectOptionalString(value, fieldName);
  if (!filter) {
    return undefined;
  }

  if (filter === "active" || filter === "completed" || filter === "all") {
    return filter;
  }

  throw new Error(`${fieldName} must be active, completed, or all.`);
}

function getWalletChainLabel(
  primaryWallet: ReturnType<typeof useDynamicContext>["primaryWallet"]
): "ETH" | "SOL" | "" {
  if (primaryWallet && isSolanaWallet(primaryWallet)) {
    return "SOL";
  }
  if (primaryWallet && isEthereumWallet(primaryWallet)) {
    return "ETH";
  }

  return "";
}
