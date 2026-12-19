import { Actor } from "@icp-sdk/core/agent";
import { afterEach, describe, expect, test, vi } from "vitest";

import { DEFAULT_API_BASE_URL } from "../../../core/config";
import { LiquidiumClient, LiquidiumErrorCode } from "../../../index";
import {
  createEthPoolRecord,
  createUsdtPoolRecord,
  ETH_POOL_ID,
  USDT_POOL_ID,
} from "./test-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("LendingModule inflow", () => {
  test("returns a native ETH deposit address without a token contract", async () => {
    // given
    const expectedAddress = "0x1111111111111111111111111111111111111111";
    const getDepositAddress = vi
      .fn()
      .mockResolvedValue({ Ok: expectedAddress });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: getDepositAddress,
      } as never);
    const client = new LiquidiumClient({});

    // when
    const address = await client.lending.getDepositAddress({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      asset: "ETH",
      action: "deposit",
    });

    // then
    expect(address).toBe(expectedAddress);
    expect(Actor.createActor).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ queryStrategy: "update" })
    );
    expect(getDepositAddress.mock.calls[0]?.[1]).toEqual([]);
  });

  test("rejects a native ETH deposit address for a different asset pool", async () => {
    // given
    const getDepositAddress = vi.fn();
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      get_deposit_address: getDepositAddress,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.getDepositAddress({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      asset: "ETH",
      action: "deposit",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: `Deposit address asset ETH does not match pool ${USDT_POOL_ID}`,
    });
    expect(getDepositAddress).not.toHaveBeenCalled();
  });

  test("rejects an invalid EVM deposit address returned by the canister", async () => {
    // given
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({
          Ok: "invalid-deposit-address",
        }),
      } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.getDepositAddress({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      asset: "ETH",
      action: "deposit",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Deposit address canister returned an invalid EVM address",
    });
  });

  test("estimates native ETH inflow fee in wei", async () => {
    // given
    const feeEstimateWei = 250_000_000_000_000n;
    const estimateDepositFee = vi.fn().mockResolvedValue({
      Ok: feeEstimateWei,
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      estimate_deposit_fee: estimateDepositFee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "ETH",
      chain: "ETH",
    });

    // then
    expect(estimate.totalFee).toBe(feeEstimateWei);
    expect(Actor.createActor).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.objectContaining({ queryStrategy: "query" })
    );
    expect(estimateDepositFee).toHaveBeenCalledWith([]);
  });

  test("submits an inflow transaction id through the sdk api", async () => {
    // given
    const txid = "7f4f3c2b1a";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ txid }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const result = await client.lending.submitInflow({
      txid,
      operation: "deposit",
    });

    // then
    expect(result).toEqual({
      txid,
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ txid, operation: "deposit" }),
        signal: expect.any(AbortSignal),
      }
    );
  });

  test("rejects unsupported chain inflow submission before calling the HTTP API", async () => {
    // given
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new LiquidiumClient({});
    const invalidRequest = {
      txid: "unsupported-txid",
      chain: "DOGE",
      operation: "deposit",
    } as never;

    // when
    const result = client.lending.submitInflow(invalidRequest);

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Inflow submission is not supported for DOGE",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("rejects ICP inflow submission without poolId before calling the HTTP API", async () => {
    // given
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.submitInflow({
      txid: "123456",
      chain: "ICP",
      poolId: "   ",
      operation: "deposit",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "ICP inflow submission requires poolId",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("submits an ICP inflow block index with poolId through the sdk api", async () => {
    // given
    const BLOCK_INDEX = "123456";
    const POOL_ID = ETH_POOL_ID;
    const PARTNER = "oisy";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ txid: BLOCK_INDEX }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: PARTNER,
    });

    // when
    const result = await client.lending.submitInflow({
      txid: BLOCK_INDEX,
      chain: "ICP",
      poolId: POOL_ID,
      operation: "deposit",
    });

    // then
    expect(result).toEqual({
      txid: BLOCK_INDEX,
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      {
        method: "POST",
        headers: {
          "x-liquidium-partner": PARTNER,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          txid: BLOCK_INDEX,
          chain: "ICP",
          poolId: POOL_ID,
          operation: "deposit",
        }),
        signal: expect.any(AbortSignal),
      }
    );
  });

  test("estimates eth usdt inflow fee by rounding up", async () => {
    // given
    const ETH_DEPOSIT_FEE_ESTIMATE = 1_198_098n;
    const EXPECTED_ROUNDED_FEE = 1_200_000n;
    const estimateDepositFee = vi.fn().mockResolvedValue({
      Ok: ETH_DEPOSIT_FEE_ESTIMATE,
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      estimate_deposit_fee: estimateDepositFee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "USDT",
      chain: "ETH",
    });

    // then
    expect(estimate.totalFee).toBe(EXPECTED_ROUNDED_FEE);
    expect(estimateDepositFee).toHaveBeenCalledWith([
      "0xdac17f958d2ee523a2206206994597c13d831ec7",
    ]);
  });

  test("rounds a four-cent eth usdt inflow fee up to ten cents", async () => {
    // given
    const FOUR_CENT_FEE_ESTIMATE = 40_000n;
    const EXPECTED_TEN_CENT_FEE = 100_000n;
    const estimateDepositFee = vi.fn().mockResolvedValue({
      Ok: FOUR_CENT_FEE_ESTIMATE,
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      estimate_deposit_fee: estimateDepositFee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "USDT",
      chain: "ETH",
    });

    // then
    expect(estimate.totalFee).toBe(EXPECTED_TEN_CENT_FEE);
  });

  test("estimates btc inflow fee by rounding up to sat-level unit", async () => {
    // given
    const BTC_MINTER_DEPOSIT_FEE_SATS = 2_000n;
    const CKBTC_LEDGER_FEE_SATS = 10n;
    const EXPECTED_ROUNDED_FEE_SATS = 2_500n;
    const getDepositFee = vi
      .fn()
      .mockResolvedValue(BTC_MINTER_DEPOSIT_FEE_SATS);
    const icrc1Fee = vi.fn().mockResolvedValue(CKBTC_LEDGER_FEE_SATS);
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({ get_deposit_fee: getDepositFee } as never)
      .mockReturnValueOnce({ icrc1_fee: icrc1Fee } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "BTC",
      chain: "BTC",
    });

    // then
    expect(estimate.totalFee).toBe(EXPECTED_ROUNDED_FEE_SATS);
    expect(getDepositFee).toHaveBeenCalledWith();
    expect(icrc1Fee).toHaveBeenCalledWith();
  });

  test("estimates ckUSDC inflow fee from the ledger without deposit-fee rounding", async () => {
    // given
    const CKUSDC_LEDGER_FEE = 10_000n;
    const icrc1Fee = vi.fn().mockResolvedValue(CKUSDC_LEDGER_FEE);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      icrc1_fee: icrc1Fee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "USDC",
      chain: "ICP",
    });

    // then
    expect(estimate.totalFee).toBe(CKUSDC_LEDGER_FEE);
    expect(icrc1Fee).toHaveBeenCalledWith();
  });

  test("estimates ckBTC inflow fee from the ledger without deposit-fee rounding", async () => {
    // given
    const CKBTC_LEDGER_FEE = 10n;
    const icrc1Fee = vi.fn().mockResolvedValue(CKBTC_LEDGER_FEE);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      icrc1_fee: icrc1Fee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "BTC",
      chain: "ICP",
    });

    // then
    expect(estimate.totalFee).toBe(CKBTC_LEDGER_FEE);
    expect(icrc1Fee).toHaveBeenCalledWith();
  });

  test("estimates ICP inflow fee from the ICP ledger", async () => {
    // given
    const ICP_LEDGER_FEE_E8S = 10_000n;
    const icrc1Fee = vi.fn().mockResolvedValue(ICP_LEDGER_FEE_E8S);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      icrc1_fee: icrc1Fee,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const estimate = await client.lending.estimateInflowFee({
      asset: "ICP",
      chain: "ICP",
    });

    // then
    expect(estimate.totalFee).toBe(ICP_LEDGER_FEE_E8S);
    expect(icrc1Fee).toHaveBeenCalledWith();
  });

  test("uses default prod API base URL for inflow submission without apiBaseUrl", async () => {
    // given
    const TXID = "abc";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ txid: TXID }), {
        status: 200,
      })
    );
    const client = new LiquidiumClient({});

    // when
    const result = await client.lending.submitInflow({
      txid: TXID,
      operation: "deposit",
    });

    // then
    expect(result).toEqual({
      txid: TXID,
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      `${DEFAULT_API_BASE_URL}/v2/inflow`,
      expect.objectContaining({ method: "POST" })
    );
  });
});
