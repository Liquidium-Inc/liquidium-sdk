import { encodeIcrcAccount } from "@icp-sdk/canisters/ledger/icrc";
import { Actor, HttpAgent } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { decodeFunctionData } from "viem";
import { afterEach, describe, expect, test, vi } from "vitest";

import { CK_CANISTER_IDS } from "../../../core/config";
import { CK_DEPOSIT_ABI, ERC20_ABI, MAX_UINT256 } from "../../../core/evm";
import { encodeInflowSubaccount } from "../../../core/utils/inflow-subaccount";
import { LiquidiumClient, LiquidiumErrorCode } from "../../../index";
import {
  BTC_POOL_ID,
  createBtcPoolRecord,
  createEthPoolRecord,
  createIcpPoolRecord,
  createOutstandingDebtPositionActor,
  createUsdcPoolRecord,
  createUsdtPoolRecord,
  encodeBytes32Hex,
  encodePrincipalToBytes32,
  ETH_POOL_ID,
  ICP_POOL_ID,
  LONG_RETRY_TEST_TIMEOUT_MS,
  mockUsdtPoolList,
  USDC_POOL_ID,
  USDT_POOL_ID,
} from "./test-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("LendingModule supply", () => {
  test.each([
    {
      asset: "ETH",
      poolId: ETH_POOL_ID,
      action: "deposit",
      amount: 5_000_000_000_000_000n,
    },
    {
      asset: "USDC",
      poolId: USDC_POOL_ID,
      action: "repayment",
      amount: 1_000_000n,
    },
    {
      asset: "USDT",
      poolId: USDT_POOL_ID,
      action: "deposit",
      amount: 1_000_000n,
    },
  ] as const)(
    "stops $asset $action before wallet execution if the replicated address lookup fails",
    async ({ poolId, action, amount }) => {
      // given
      const agent = HttpAgent.createSync();
      const lookupError = new Error("Replicated lookup unavailable");
      const update = vi.spyOn(agent, "update").mockRejectedValue(lookupError);
      const query = vi
        .spyOn(agent, "query")
        .mockRejectedValue(new Error("Unexpected query"));
      const poolActor = vi.spyOn(Actor, "createActor").mockReturnValueOnce({
        list_pools: vi
          .fn()
          .mockResolvedValue([
            createEthPoolRecord(),
            createUsdcPoolRecord(),
            createUsdtPoolRecord(),
          ]),
      } as never);
      if (action === "repayment") {
        poolActor.mockReturnValueOnce(createOutstandingDebtPositionActor());
      }
      const sendEthTransaction = vi.fn();
      const client = new LiquidiumClient({ agent });

      // when
      const flow = client.lending.supply({
        profileId: "aaaaa-aa",
        poolId,
        action,
        chain: "ETH",
        amount,
        account: "0x1234567890123456789012345678901234567890",
        walletAdapter: { sendEthTransaction },
      });

      // then
      await expect(flow).rejects.toBe(lookupError);
      expect(update.mock.calls[0]?.[1].methodName).toBe("get_deposit_address");
      expect(query).not.toHaveBeenCalled();
      expect(sendEthTransaction).not.toHaveBeenCalled();
    }
  );

  test("returns a native ETH deposit address target without a token contract", async () => {
    // given
    const profileId = "aaaaa-aa";
    const depositAddress = "0x1111111111111111111111111111111111111111";
    const getDepositAddress = vi.fn().mockResolvedValue({ Ok: depositAddress });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({ get_deposit_address: getDepositAddress } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
    });

    // then
    expect(supplyFlow.target).toEqual({
      poolId: ETH_POOL_ID,
      asset: "ETH",
      chain: "ETH",
      action: "deposit",
      address: depositAddress,
    });
    expect(getDepositAddress.mock.calls[0]?.[1]).toEqual([]);
  });

  test("returns a ckETH ICRC account target for an ICP transfer", async () => {
    // given
    const profileId = "aaaaa-aa";
    const expectedSubaccount = encodeInflowSubaccount({
      action: "repayment",
      principal: Principal.fromText(profileId),
    });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce(createOutstandingDebtPositionActor());
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: ETH_POOL_ID,
      action: "repayment",
      chain: "ICP",
    });

    // then
    expect(supplyFlow.target).toEqual({
      poolId: ETH_POOL_ID,
      asset: "ETH",
      chain: "ICP",
      action: "repayment",
      address: encodeIcrcAccount({
        owner: Principal.fromText(ETH_POOL_ID),
        subaccount: expectedSubaccount,
      }),
    });
  });

  test("returns a native supply target for the btc pool", async () => {
    // given
    const profileId = "aaaaa-aa";
    const getBtcAddress = vi
      .fn()
      .mockResolvedValue("bc1qexampledepositaddress");
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_btc_address: getBtcAddress,
      } as never);
    const client = new LiquidiumClient({});
    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
    });

    // then
    expect(supplyFlow).toMatchObject({
      type: "transfer",
      target: {
        poolId: BTC_POOL_ID,
        asset: "BTC",
        chain: "BTC",
        action: "deposit",
        address: "bc1qexampledepositaddress",
      },
    });
    expect(getBtcAddress).toHaveBeenCalledTimes(1);
    const getBtcAddressRequest = getBtcAddress.mock.calls[0]?.[0];
    expect(getBtcAddressRequest?.owner[0]?.toText()).toBe(BTC_POOL_ID);
    expect(Array.from(getBtcAddressRequest?.subaccount[0] ?? [])).toEqual(
      Array.from(
        encodeInflowSubaccount({
          action: "deposit",
          principal: Principal.fromText(profileId),
        })
      )
    );
  });

  test("returns a deposit address supply target for the usdt pool", async () => {
    // given
    const profileId = "aaaaa-aa";
    const getDepositAddress = vi.fn().mockResolvedValue({
      Ok: "0x1111111111111111111111111111111111111111",
    });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => USDT_POOL_ID,
              toText: () => USDT_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { USDT: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { ETH: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce(createOutstandingDebtPositionActor())
      .mockReturnValueOnce({
        get_deposit_address: getDepositAddress,
      } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: USDT_POOL_ID,
      action: "repayment",
      chain: "ETH",
    });

    // then
    expect(supplyFlow).toMatchObject({
      type: "transfer",
      target: {
        poolId: USDT_POOL_ID,
        asset: "USDT",
        chain: "ETH",
        action: "repayment",
        address: "0x1111111111111111111111111111111111111111",
      },
    });
    expect(getDepositAddress).toHaveBeenCalledTimes(1);
    const depositAddressRequest = getDepositAddress.mock.calls[0]?.[0];
    expect(depositAddressRequest?.owner.toText()).toBe(USDT_POOL_ID);
    expect(Array.from(depositAddressRequest?.subaccount[0] ?? [])).toEqual(
      Array.from(
        encodeInflowSubaccount({
          action: "repayment",
          principal: Principal.fromText(profileId),
        })
      )
    );
    expect(getDepositAddress.mock.calls[0]?.[1]).toEqual([
      "0xdac17f958d2ee523a2206206994597c13d831ec7",
    ]);
  });

  test("returns a deposit address supply target for the usdc pool when transfer is requested", async () => {
    // given
    const profileId = "aaaaa-aa";
    const getDepositAddress = vi.fn().mockResolvedValue({
      Ok: "0x2222222222222222222222222222222222222222",
    });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => USDC_POOL_ID,
              toText: () => USDC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { USDC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { ETH: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: getDepositAddress,
      } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: USDC_POOL_ID,
      action: "deposit",
      chain: "ETH",
      mechanism: "transfer",
    });

    // then
    expect(supplyFlow).toMatchObject({
      type: "transfer",
      target: {
        poolId: USDC_POOL_ID,
        asset: "USDC",
        chain: "ETH",
        action: "deposit",
        address: "0x2222222222222222222222222222222222222222",
      },
    });
    expect(getDepositAddress).toHaveBeenCalledTimes(1);
    const depositAddressRequest = getDepositAddress.mock.calls[0]?.[0];
    expect(depositAddressRequest?.owner.toText()).toBe(USDC_POOL_ID);
    expect(Array.from(depositAddressRequest?.subaccount[0] ?? [])).toEqual(
      Array.from(
        encodeInflowSubaccount({
          action: "deposit",
          principal: Principal.fromText(profileId),
        })
      )
    );
    expect(getDepositAddress.mock.calls[0]?.[1]).toEqual([
      "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    ]);
  });

  test("returns a ckBTC ICRC account target when ck transfer mode is requested", async () => {
    // given
    const profileId = "aaaaa-aa";
    const expectedSubaccount = encodeInflowSubaccount({
      action: "deposit",
      principal: Principal.fromText(profileId),
    });
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
    } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });

    // then
    expect(supplyFlow.target).toEqual({
      poolId: BTC_POOL_ID,
      asset: "BTC",
      chain: "ICP",
      action: "deposit",
      address: encodeIcrcAccount({
        owner: Principal.fromText(BTC_POOL_ID),
        subaccount: expectedSubaccount,
      }),
    });
  });

  test("returns a ckUSDC ICRC account target when ck transfer mode is requested", async () => {
    // given
    const profileId = "aaaaa-aa";
    const expectedSubaccount = encodeInflowSubaccount({
      action: "repayment",
      principal: Principal.fromText(profileId),
    });
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createUsdcPoolRecord()]),
      } as never)
      .mockReturnValueOnce(createOutstandingDebtPositionActor());
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: USDC_POOL_ID,
      action: "repayment",
      chain: "ICP",
    });

    // then
    expect(supplyFlow.target).toEqual({
      poolId: USDC_POOL_ID,
      asset: "USDC",
      chain: "ICP",
      action: "repayment",
      address: encodeIcrcAccount({
        owner: Principal.fromText(USDC_POOL_ID),
        subaccount: expectedSubaccount,
      }),
    });
  });

  test("returns an ICP ledger target with ICRC and account identifier formats", async () => {
    // given
    const profileId = "aaaaa-aa";
    const expectedSubaccount = encodeInflowSubaccount({
      action: "deposit",
      principal: Principal.fromText(profileId),
    });
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });

    // then
    expect(supplyFlow.target).toMatchObject({
      poolId: ICP_POOL_ID,
      asset: "ICP",
      chain: "ICP",
      action: "deposit",
      address: encodeIcrcAccount({
        owner: Principal.fromText(ICP_POOL_ID),
        subaccount: expectedSubaccount,
      }),
    });
    expect(supplyFlow.target.icpAccountIdentifier).toMatch(/^[0-9a-f]{64}$/);
  });

  test("should not submit eth stablecoin transfer txids through the inflow endpoint", async () => {
    // given
    const profileId = "aaaaa-aa";
    const txid =
      "0x76ffa8bd3b89187c1a54b9f9c0adcd53da15623b38dc80304937fe962243b86e";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => USDC_POOL_ID,
              toText: () => USDC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { USDC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { ETH: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({
          Ok: "0x2222222222222222222222222222222222222222",
        }),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const supplyFlow = await client.lending.supply({
      profileId,
      poolId: USDC_POOL_ID,
      action: "deposit",
      chain: "ETH",
    });
    const result = await supplyFlow.submit({ txid });

    // then
    expect(result).toEqual({
      txid,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("rejects supply when the selected asset and chain pair is unsupported", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([
        {
          optimal_utilization_rate: 80n,
          principal: {
            toString: () => USDT_POOL_ID,
            toText: () => USDT_POOL_ID,
          },
          total_generated_interest_snapshot: 0n,
          supply_cap: [],
          same_asset_borrowing: [],
          asset: { ICP: null },
          rate_slope_before: 1n,
          borrow_cap: [],
          total_debt_at_last_sync: 0n,
          chain: { ETH: null },
          rate_slope_after: 2n,
          reserve_factor: 100n,
          last_updated: [],
          lending_index: 300n,
          protocol_liquidation_fee: 50n,
          borrow_index: 400n,
          base_rate: 5n,
          frozen: false,
          liquidation_bonus: 200n,
          liquidation_threshold: 7_500n,
          max_ltv: 7_000n,
          total_supply_at_last_sync: 50_000n,
        },
      ]),
    } as never);
    const client = new LiquidiumClient({});

    // when

    // then
    await expect(
      client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: USDT_POOL_ID,
        action: "deposit",
        chain: "ETH",
      })
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Supply is not supported for ICP pool on ETH using ETH",
    });
  });

  test("rejects ETH supply for a BTC pool before deriving a target or broadcasting", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
    } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "ETH",
      amount: 100_000n,
      account: "0x1234567890123456789012345678901234567890",
      walletAdapter: { sendEthTransaction },
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Supply is not supported for BTC pool on BTC using ETH",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("rejects BTC supply for an ETH stablecoin pool before deriving a target or broadcasting", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createUsdcPoolRecord()]),
    } as never);
    const sendBtcTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: USDC_POOL_ID,
      action: "deposit",
      chain: "BTC",
      amount: 1_000_000n,
      account: "bc1qsender",
      walletAdapter: { sendBtcTransaction },
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Supply is not supported for USDC pool on ETH using BTC",
    });
    expect(sendBtcTransaction).not.toHaveBeenCalled();
  });

  test("rejects native btc supply when pool id is not configured btc pool", async () => {
    // given
    const NON_CONFIGURED_BTC_POOL_ID = "ryjl3-tyaaa-aaaaa-aaaba-cai";
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([
        {
          optimal_utilization_rate: 80n,
          principal: {
            toString: () => NON_CONFIGURED_BTC_POOL_ID,
            toText: () => NON_CONFIGURED_BTC_POOL_ID,
          },
          total_generated_interest_snapshot: 0n,
          supply_cap: [],
          same_asset_borrowing: [],
          asset: { BTC: null },
          rate_slope_before: 1n,
          borrow_cap: [],
          total_debt_at_last_sync: 0n,
          chain: { BTC: null },
          rate_slope_after: 2n,
          reserve_factor: 100n,
          last_updated: [],
          lending_index: 300n,
          protocol_liquidation_fee: 50n,
          borrow_index: 400n,
          base_rate: 5n,
          frozen: false,
          liquidation_bonus: 200n,
          liquidation_threshold: 7_500n,
          max_ltv: 7_000n,
          total_supply_at_last_sync: 50_000n,
        },
      ]),
    } as never);
    const client = new LiquidiumClient({});

    // when

    // then
    await expect(
      client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: NON_CONFIGURED_BTC_POOL_ID,
        action: "deposit",
        chain: "BTC",
      })
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Chain-address BTC inflow targets require the configured BTC pool hkmli-faaaa-aaaar-qb4ba-cai, received ryjl3-tyaaa-aaaaa-aaaba-cai",
    });
  });

  test("rejects contract-interaction supply for the btc pool", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([
        {
          optimal_utilization_rate: 80n,
          principal: {
            toString: () => BTC_POOL_ID,
            toText: () => BTC_POOL_ID,
          },
          total_generated_interest_snapshot: 0n,
          supply_cap: [],
          same_asset_borrowing: [],
          asset: { BTC: null },
          rate_slope_before: 1n,
          borrow_cap: [],
          total_debt_at_last_sync: 0n,
          chain: { BTC: null },
          rate_slope_after: 2n,
          reserve_factor: 100n,
          last_updated: [],
          lending_index: 300n,
          protocol_liquidation_fee: 50n,
          borrow_index: 400n,
          base_rate: 5n,
          frozen: false,
          liquidation_bonus: 200n,
          liquidation_threshold: 7_500n,
          max_ltv: 7_000n,
          total_supply_at_last_sync: 50_000n,
        },
      ]),
    } as never);
    const client = new LiquidiumClient({});
    const invalidContractInteractionRequest = {
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
      mechanism: "contractInteraction",
      walletAdapter: {
        sendEthTransaction: vi.fn(),
      },
      account: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
    } as never;

    // when

    // then
    await expect(
      client.lending.supply(invalidContractInteractionRequest)
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Contract-interaction supply is not supported for BTC on BTC",
    });
  });

  test("executes native ETH contract-interaction supply without an EVM read client", async () => {
    // given
    const profileId = "aaaaa-aa";
    const walletAddress = "0x1234567890123456789012345678901234567890";
    const depositTxid = "0xcontractdeposit";
    const amountWei = 5_000_000_000_000_000n;
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: depositTxid }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const sendEthTransaction = vi.fn().mockResolvedValueOnce(depositTxid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const flow = await client.lending.supply({
      profileId,
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      mechanism: "contractInteraction",
      walletAdapter: { sendEthTransaction },
      account: walletAddress,
      amount: amountWei,
    });

    // then
    expect(flow).toMatchObject({
      type: "contractInteraction",
      txid: depositTxid,
      target: {
        poolId: ETH_POOL_ID,
        asset: "ETH",
        chain: "ETH",
        action: "deposit",
      },
    });
    expect(sendEthTransaction).toHaveBeenCalledTimes(1);
    const sentEthTransaction = sendEthTransaction.mock.calls[0]?.[0];
    expect(sentEthTransaction).toMatchObject({
      chain: "ETH",
      account: walletAddress,
      actionType: "supply-deposit-deposit-eth",
      transaction: {
        to: "0x18901044688D3756C35Ed2b36D93e6a5B8e00E68",
        value: amountWei.toString(),
      },
    });
    const decodedDeposit = decodeFunctionData({
      abi: CK_DEPOSIT_ABI,
      data: sentEthTransaction?.transaction.data as `0x${string}`,
    });
    expect(decodedDeposit.functionName).toBe("depositEth");
    expect(decodedDeposit.args[0]).toBe(
      encodePrincipalToBytes32(Principal.fromText(ETH_POOL_ID))
    );
    expect(decodedDeposit.args[1]).toBe(
      encodeBytes32Hex(
        encodeInflowSubaccount({
          action: "deposit",
          principal: Principal.fromText(profileId),
        })
      )
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          txid: depositTxid,
          chain: "ETH",
          operation: "deposit",
        }),
      })
    );
  });

  test("rejects a native ETH contract-interaction deposit below the minimum", async () => {
    // given
    const amountBelowMinimumWei = 4_999_999_999_999_999n;
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
    } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      mechanism: "contractInteraction",
      walletAdapter: { sendEthTransaction },
      account: "0x1234567890123456789012345678901234567890",
      amount: amountBelowMinimumWei,
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Deposit amount must be at least 5000000000000000 base units for ETH",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("encodes the repayment subaccount for native ETH contract interaction", async () => {
    // given
    const profileId = "aaaaa-aa";
    const repaymentTxid = "0xcontractrepayment";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce(createOutstandingDebtPositionActor());
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: repaymentTxid }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const sendEthTransaction = vi.fn().mockResolvedValueOnce(repaymentTxid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    await client.lending.supply({
      profileId,
      poolId: ETH_POOL_ID,
      action: "repayment",
      chain: "ETH",
      mechanism: "contractInteraction",
      walletAdapter: { sendEthTransaction },
      account: "0x1234567890123456789012345678901234567890",
      amount: 1n,
    });

    // then
    const sentEthTransaction = sendEthTransaction.mock.calls[0]?.[0];
    const decodedDeposit = decodeFunctionData({
      abi: CK_DEPOSIT_ABI,
      data: sentEthTransaction?.transaction.data as `0x${string}`,
    });
    expect(decodedDeposit.args[1]).toBe(
      encodeBytes32Hex(
        encodeInflowSubaccount({
          action: "repayment",
          principal: Principal.fromText(profileId),
        })
      )
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        body: JSON.stringify({
          txid: repaymentTxid,
          chain: "ETH",
          operation: "repayment",
        }),
      })
    );
  });

  test("rejects native ETH contract amounts above the uint256 maximum", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
    } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      mechanism: "contractInteraction",
      walletAdapter: { sendEthTransaction },
      account: "0x1234567890123456789012345678901234567890",
      amount: MAX_UINT256 + 1n,
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Contract-interaction supply amount exceeds uint256 maximum",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("computes evm supply context with the configured EVM read client", async () => {
    // given
    mockUsdtPoolList();
    const readContract = vi
      .fn()
      .mockResolvedValueOnce(0n)
      .mockResolvedValueOnce(2_000_000n);
    const client = new LiquidiumClient({
      evmPublicClient: { readContract } as never,
    });

    // when
    const result = await client.lending.getEvmSupplyContext({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      walletAddress: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      action: "deposit",
    });

    // then
    expect(result).toMatchObject({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      walletAddress: "0x1234567890123456789012345678901234567890",
      action: "deposit",
      asset: "USDT",
      chain: "ETH",
      amount: "1000000",
      tokenAddress: "0xdac17f958d2ee523a2206206994597c13d831ec7",
      spenderAddress: "0x18901044688D3756C35Ed2b36D93e6a5B8e00E68",
      depositContractAddress: "0x18901044688D3756C35Ed2b36D93e6a5B8e00E68",
      balance: "2000000",
      allowance: "0",
      requiresApproval: true,
      approvalStrategy: "approve-max",
    });
    expect(readContract).toHaveBeenCalledTimes(2);
    expect(readContract).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        functionName: "allowance",
        args: [
          "0x1234567890123456789012345678901234567890",
          "0x18901044688D3756C35Ed2b36D93e6a5B8e00E68",
        ],
      })
    );
    expect(readContract).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        functionName: "balanceOf",
        args: ["0x1234567890123456789012345678901234567890"],
      })
    );
  });

  test("rejects EVM deposit planning below the stablecoin minimum", async () => {
    // given
    const amountBelowMinimum = 999_999n;
    mockUsdtPoolList();
    const readContract = vi.fn();
    const client = new LiquidiumClient({
      evmPublicClient: { readContract } as never,
    });

    // when
    const result = client.lending.getEvmSupplyContext({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      walletAddress: "0x1234567890123456789012345678901234567890",
      amount: amountBelowMinimum,
      action: "deposit",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Deposit amount must be at least 1000000 base units for USDT",
    });
    expect(readContract).not.toHaveBeenCalled();
  });

  test("should return reset approval strategy for partial EVM allowance", async () => {
    // given
    mockUsdtPoolList();
    const readContract = vi
      .fn()
      .mockResolvedValueOnce(500_000n)
      .mockResolvedValueOnce(2_000_000n);
    const client = new LiquidiumClient({
      evmPublicClient: { readContract } as never,
    });

    // when
    const result = await client.lending.getEvmSupplyContext({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      walletAddress: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      action: "deposit",
    });

    // then
    expect(result.allowance).toBe("500000");
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalStrategy).toBe("reset-then-approve-max");
  });
  test("auto-executes eth usdt supply with a deposit address transfer", async () => {
    // given
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => USDT_POOL_ID,
              toText: () => USDT_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { USDT: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { ETH: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({
          Ok: "0x1111111111111111111111111111111111111111",
        }),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const sendEthTransaction = vi.fn().mockResolvedValueOnce("0xdeposit");
    const client = new LiquidiumClient({});

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      walletAdapter: {
        sendEthTransaction,
      },
    });

    // then
    expect(flow.type).toBe("transfer");
    expect(flow.target).toMatchObject({
      asset: "USDT",
      chain: "ETH",
      address: "0x1111111111111111111111111111111111111111",
    });
    expect(flow.txid).toBe("0xdeposit");
    expect(sendEthTransaction).toHaveBeenCalledTimes(1);
    expect(sendEthTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        chain: "ETH",
        actionType: "supply-deposit",
        transaction: expect.objectContaining({
          to: "0xdac17f958d2ee523a2206206994597c13d831ec7",
          data: expect.stringMatching(/^0xa9059cbb/),
        }),
      })
    );
    const sentEthTransaction = sendEthTransaction.mock.calls[0]?.[0];
    const decodedTransfer = decodeFunctionData({
      abi: ERC20_ABI,
      data: sentEthTransaction?.transaction.data as `0x${string}`,
    });
    expect(decodedTransfer.functionName).toBe("transfer");
    expect(decodedTransfer.args).toEqual([
      "0x1111111111111111111111111111111111111111",
      1_000_000n,
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("auto-executes native ETH supply at the uint256 maximum", async () => {
    // given
    const depositAddress = "0x1111111111111111111111111111111111111111";
    const amountWei = MAX_UINT256;
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({ Ok: depositAddress }),
      } as never);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: "0xdeposit" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const sendEthTransaction = vi.fn().mockResolvedValueOnce("0xdeposit");
    const client = new LiquidiumClient({});

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: amountWei,
      walletAdapter: { sendEthTransaction },
    });

    // then
    expect(flow.txid).toBe("0xdeposit");
    expect(sendEthTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        chain: "ETH",
        actionType: "supply-deposit",
        transaction: {
          to: depositAddress,
          value: amountWei.toString(),
        },
      })
    );
  });

  test("rejects a native ETH transfer amount above the uint256 maximum", async () => {
    // given
    const DEPOSIT_ADDRESS = "0x1111111111111111111111111111111111111111";
    const PROFILE_ID = "aaaaa-aa";
    const WALLET_ADDRESS = "0x1234567890123456789012345678901234567890";
    const AMOUNT_ABOVE_UINT256_MAXIMUM_WEI = MAX_UINT256 + 1n;
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({ Ok: DEPOSIT_ADDRESS }),
      } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: WALLET_ADDRESS,
      amount: AMOUNT_ABOVE_UINT256_MAXIMUM_WEI,
      walletAdapter: { sendEthTransaction },
    });

    // then
    const EXPECTED_ERROR_MESSAGE =
      "ETH transfer amount exceeds uint256 maximum";
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: EXPECTED_ERROR_MESSAGE,
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("rejects a native ETH transfer deposit below the minimum", async () => {
    // given
    const amountBelowMinimumWei = 4_999_999_999_999_999n;
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
    } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: amountBelowMinimumWei,
      walletAdapter: { sendEthTransaction },
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Deposit amount must be at least 5000000000000000 base units for ETH",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("rejects wallet deposits below every configured asset minimum", async () => {
    // given
    const depositCases = [
      {
        poolId: BTC_POOL_ID,
        chain: "BTC" as const,
        asset: "BTC",
        amount: 5_099n,
        minimumAmount: 5_100n,
      },
      {
        poolId: ICP_POOL_ID,
        chain: "ICP" as const,
        asset: "ICP",
        amount: 9_999n,
        minimumAmount: 10_000n,
      },
      {
        poolId: USDC_POOL_ID,
        chain: "ETH" as const,
        asset: "USDC",
        amount: 999_999n,
        minimumAmount: 1_000_000n,
      },
      {
        poolId: USDT_POOL_ID,
        chain: "ICP" as const,
        asset: "USDT",
        amount: 999_999n,
        minimumAmount: 1_000_000n,
      },
    ];
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi
        .fn()
        .mockResolvedValue([
          createBtcPoolRecord(),
          createIcpPoolRecord(),
          createUsdcPoolRecord(),
          createUsdtPoolRecord(),
        ]),
    } as never);
    const sendBtcTransaction = vi.fn();
    const sendEthTransaction = vi.fn();
    const sendIcrcTransfer = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const results = depositCases.map((depositCase) =>
      client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: depositCase.poolId,
        action: "deposit",
        chain: depositCase.chain,
        account: "sender-account",
        amount: depositCase.amount,
        walletAdapter: {
          sendBtcTransaction,
          sendEthTransaction,
          sendIcrcTransfer,
        },
      })
    );

    // then
    for (const [index, result] of results.entries()) {
      const depositCase = depositCases[index];
      await expect(result).rejects.toMatchObject({
        code: LiquidiumErrorCode.VALIDATION_ERROR,
        message: `Deposit amount must be at least ${depositCase?.minimumAmount} base units for ${depositCase?.asset}`,
      });
    }
    expect(sendBtcTransaction).not.toHaveBeenCalled();
    expect(sendEthTransaction).not.toHaveBeenCalled();
    expect(sendIcrcTransfer).not.toHaveBeenCalled();
  });

  test("rejects native ETH supply from an invalid EVM sender account", async () => {
    // given
    const depositAddress = "0x1111111111111111111111111111111111111111";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({ Ok: depositAddress }),
      } as never);
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "invalid-evm-account",
      amount: 5_000_000_000_000_000n,
      walletAdapter: { sendEthTransaction },
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Invalid EVM wallet address",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("auto-executes eth usdt supply with contract interaction when requested", async () => {
    // given
    const profileId = "aaaaa-aa";
    const depositTxid = "0xcontractdeposit";
    mockUsdtPoolList();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: depositTxid }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const readContract = vi
      .fn()
      .mockResolvedValueOnce(1_000_000n)
      .mockResolvedValueOnce(2_000_000n);
    const sendEthTransaction = vi.fn().mockResolvedValueOnce(depositTxid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      evmPublicClient: { readContract } as never,
    });

    // when
    const flow = await client.lending.supply({
      profileId,
      poolId: USDT_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      mechanism: "contractInteraction",
      walletAdapter: {
        sendEthTransaction,
      },
    });

    // then
    expect(flow.type).toBe("contractInteraction");
    expect(flow.target).toMatchObject({
      asset: "USDT",
      chain: "ETH",
    });
    expect(flow.txid).toBe(depositTxid);
    expect(sendEthTransaction).toHaveBeenCalledTimes(1);
    expect(sendEthTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        chain: "ETH",
        actionType: "supply-deposit-deposit-erc20",
        transaction: expect.objectContaining({
          to: "0x18901044688D3756C35Ed2b36D93e6a5B8e00E68",
          data: expect.stringMatching(/^0xdb9751af/),
        }),
      })
    );
    const sentEthTransaction = sendEthTransaction.mock.calls[0]?.[0];
    const decodedDeposit = decodeFunctionData({
      abi: CK_DEPOSIT_ABI,
      data: sentEthTransaction?.transaction.data as `0x${string}`,
    });
    expect(decodedDeposit.functionName).toBe("depositErc20");
    expect(decodedDeposit.args[0].toLowerCase()).toBe(
      "0xdac17f958d2ee523a2206206994597c13d831ec7"
    );
    expect(decodedDeposit.args[1]).toBe(1_000_000n);
    expect(decodedDeposit.args[2]).toBe(
      encodePrincipalToBytes32(Principal.fromText(USDT_POOL_ID))
    );
    expect(decodedDeposit.args[3]).toBe(
      encodeBytes32Hex(
        encodeInflowSubaccount({
          action: "deposit",
          principal: Principal.fromText(profileId),
        })
      )
    );
    expect(readContract).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          txid: depositTxid,
          chain: "ETH",
          operation: "deposit",
        }),
      })
    );
  });

  test("should return contract-interaction txid when inflow registration fails after broadcast", async () => {
    // given
    const profileId = "aaaaa-aa";
    const depositTxid = "0xcontractdeposit";
    const API_FAILURE = new Error("api unavailable");
    mockUsdtPoolList();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(API_FAILURE);
    const readContract = vi
      .fn()
      .mockResolvedValueOnce(1_000_000n)
      .mockResolvedValueOnce(2_000_000n);
    const sendEthTransaction = vi.fn().mockResolvedValueOnce(depositTxid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      evmPublicClient: { readContract } as never,
    });

    // when
    const flow = await client.lending.supply({
      profileId,
      poolId: USDT_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      mechanism: "contractInteraction",
      walletAdapter: {
        sendEthTransaction,
      },
    });

    // then
    expect(flow.type).toBe("contractInteraction");
    expect(flow.txid).toBe(depositTxid);
    expect(sendEthTransaction).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test("should require an EVM read client for contract-interaction supply", async () => {
    // given
    mockUsdtPoolList();
    const sendEthTransaction = vi.fn();
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const result = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      action: "deposit",
      chain: "ETH",
      account: "0x1234567890123456789012345678901234567890",
      amount: 1_000_000n,
      mechanism: "contractInteraction",
      walletAdapter: {
        sendEthTransaction,
      },
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Contract-interaction supply requires an EVM RPC URL or public client",
    });
    expect(sendEthTransaction).not.toHaveBeenCalled();
  });

  test("creates a supply flow that exposes the target and submits a broadcast txid", async () => {
    // given
    const txid = "session-txid-1";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_btc_address: vi.fn().mockResolvedValue("bc1qexampledepositaddress"),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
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
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
    });
    await flow.submit({ txid });

    // then
    expect(flow.type).toBe("transfer");
    expect(flow.target).toMatchObject({
      address: "bc1qexampledepositaddress",
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          chain: "BTC",
          operation: "deposit",
          txid,
        }),
      })
    );
  });

  test("auto-submits BTC inflow when supply receives a wallet adapter", async () => {
    // given
    const txid = "auto-submit-txid";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_btc_address: vi.fn().mockResolvedValue("bc1qexampledepositaddress"),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const sendBtcTransaction = vi.fn().mockResolvedValue(txid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
      amount: 100_000n,
      walletAdapter: {
        sendBtcTransaction,
      },
      account: "bc1qsender",
    });

    // then
    expect(flow.type).toBe("transfer");
    expect(flow.txid).toBe(txid);
    expect(sendBtcTransaction).toHaveBeenCalledWith({
      chain: "BTC",
      toAddress: "bc1qexampledepositaddress",
      amountSats: 100_000n,
      account: "bc1qsender",
      actionType: "supply-deposit",
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          txid,
          chain: "BTC",
          operation: "deposit",
        }),
      })
    );
  });

  test.each([
    {
      asset: "USDC",
      poolId: USDC_POOL_ID,
      poolRecord: createUsdcPoolRecord,
      ledgerCanisterId: CK_CANISTER_IDS.USDC.ledger,
    },
    {
      asset: "USDT",
      poolId: USDT_POOL_ID,
      poolRecord: createUsdtPoolRecord,
      ledgerCanisterId: CK_CANISTER_IDS.USDT.ledger,
    },
  ])(
    "executes ck$asset repayment with an ICRC wallet transfer",
    async ({ asset, poolId, poolRecord, ledgerCanisterId }) => {
      // given
      const txid = "42";
      vi.spyOn(Actor, "createActor")
        .mockReturnValueOnce({
          list_pools: vi.fn().mockResolvedValue([poolRecord()]),
        } as never)
        .mockReturnValueOnce(createOutstandingDebtPositionActor());
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const sendIcrcTransfer = vi.fn().mockResolvedValue(txid);
      const client = new LiquidiumClient({});

      // when
      const flow = await client.lending.supply({
        profileId: "aaaaa-aa",
        poolId,
        action: "repayment",
        chain: "ICP",
        amount: 1_000_000n,
        account: "icrc-sender",
        walletAdapter: {
          sendIcrcTransfer,
        },
      });

      // then
      expect(flow.txid).toBe(txid);
      expect(sendIcrcTransfer).toHaveBeenCalledWith({
        asset,
        account: "icrc-sender",
        actionType: "supply-repayment",
        chain: "ICP",
        transfer: {
          ledgerCanisterId,
          to: expect.objectContaining({
            type: "IcrcAccount",
            owner: poolId,
            address: flow.target.address,
          }),
          amount: 1_000_000n,
        },
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  test("executes ICP supply with an ICRC wallet transfer in native transfer mode", async () => {
    // given
    const txid = "123";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const sendIcrcTransfer = vi.fn().mockResolvedValue(txid);
    const client = new LiquidiumClient({});

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
      amount: 100_000_000n,
      account: "icp-sender",
      walletAdapter: {
        sendIcrcTransfer,
      },
    });

    // then
    expect(flow.txid).toBe(txid);
    expect(sendIcrcTransfer).toHaveBeenCalledWith({
      chain: "ICP",
      asset: "ICP",
      account: "icp-sender",
      actionType: "supply-deposit",
      transfer: {
        ledgerCanisterId: "ryjl3-tyaaa-aaaaa-aaaba-cai",
        to: expect.objectContaining({
          type: "IcrcAccount",
          owner: ICP_POOL_ID,
          address: flow.target.address,
        }),
        amount: 100_000_000n,
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("retries BTC inflow submission when the API temporarily fails", async () => {
    // given
    const txid = "retry-submit-txid";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_btc_address: vi.fn().mockResolvedValue("bc1qexampledepositaddress"),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: "An internal error occurred. Please contact support.",
        }),
        {
          status: 500,
          headers: {
            "content-type": "application/json",
          },
        }
      )
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ txid }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const sendBtcTransaction = vi.fn().mockResolvedValue(txid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
      amount: 100_000n,
      walletAdapter: {
        sendBtcTransaction,
      },
      account: "bc1qsender",
    });

    // then
    expect(flow.type).toBe("transfer");
    expect(flow.txid).toBe(txid);
    expect(sendBtcTransaction).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        body: JSON.stringify({
          txid,
          chain: "BTC",
          operation: "deposit",
        }),
      })
    );
  });

  test(
    "should return BTC txid when inflow registration fails after broadcast",
    async () => {
      // given
      const txid = "post-broadcast-registration-failed-txid";
      vi.spyOn(Actor, "createActor")
        .mockReturnValueOnce({
          list_pools: vi.fn().mockResolvedValue([
            {
              optimal_utilization_rate: 80n,
              principal: {
                toString: () => BTC_POOL_ID,
                toText: () => BTC_POOL_ID,
              },
              total_generated_interest_snapshot: 0n,
              supply_cap: [],
              same_asset_borrowing: [],
              asset: { BTC: null },
              rate_slope_before: 1n,
              borrow_cap: [],
              total_debt_at_last_sync: 0n,
              chain: { BTC: null },
              rate_slope_after: 2n,
              reserve_factor: 100n,
              last_updated: [],
              lending_index: 300n,
              protocol_liquidation_fee: 50n,
              borrow_index: 400n,
              base_rate: 5n,
              frozen: false,
              liquidation_bonus: 200n,
              liquidation_threshold: 7_500n,
              max_ltv: 7_000n,
              total_supply_at_last_sync: 50_000n,
            },
          ]),
        } as never)
        .mockReturnValueOnce({
          get_btc_address: vi
            .fn()
            .mockResolvedValue("bc1qexampledepositaddress"),
        } as never);
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            message: "Resource not found",
          }),
          {
            status: 503,
            headers: {
              "content-type": "application/json",
            },
          }
        )
      );
      const sendBtcTransaction = vi.fn().mockResolvedValue(txid);
      const client = new LiquidiumClient({
        apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      });

      // when
      const flow = await client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: BTC_POOL_ID,
        action: "deposit",
        chain: "BTC",
        amount: 100_000n,
        walletAdapter: {
          sendBtcTransaction,
        },
        account: "bc1qsender",
      });

      // then
      const EXPECTED_SUBMIT_ATTEMPTS = 4;
      expect(flow.type).toBe("transfer");
      expect(flow.txid).toBe(txid);
      expect(sendBtcTransaction).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(EXPECTED_SUBMIT_ATTEMPTS);
      expect(fetchSpy).toHaveBeenNthCalledWith(
        1,
        "https://app.liquidium.fi/api/sdk/v2/inflow",
        expect.objectContaining({
          body: JSON.stringify({
            txid,
            chain: "BTC",
            operation: "deposit",
          }),
        })
      );
    },
    LONG_RETRY_TEST_TIMEOUT_MS
  );

  test("auto-submits BTC repayment inflows with the REPAY submit type", async () => {
    // given
    const txid = "auto-repay-txid";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce(createOutstandingDebtPositionActor())
      .mockReturnValueOnce({
        get_btc_address: vi.fn().mockResolvedValue("bc1qexamplerepayaddress"),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid }), {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      })
    );
    const sendBtcTransaction = vi.fn().mockResolvedValue(txid);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const flow = await client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "repayment",
      chain: "BTC",
      amount: 100_000n,
      walletAdapter: {
        sendBtcTransaction,
      },
      account: "bc1qsender",
    });

    // then
    expect(flow.type).toBe("transfer");
    expect(flow.txid).toBe(txid);
    expect(sendBtcTransaction).toHaveBeenCalledTimes(1);
    expect(sendBtcTransaction).toHaveBeenCalledWith({
      chain: "BTC",
      toAddress: "bc1qexamplerepayaddress",
      amountSats: 100_000n,
      account: "bc1qsender",
      actionType: "supply-repayment",
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        body: JSON.stringify({
          txid,
          chain: "BTC",
          operation: "repayment",
        }),
      })
    );
  });

  test("throws when wallet-executed supply adapter cannot send BTC", async () => {
    // given
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([
          {
            optimal_utilization_rate: 80n,
            principal: {
              toString: () => BTC_POOL_ID,
              toText: () => BTC_POOL_ID,
            },
            total_generated_interest_snapshot: 0n,
            supply_cap: [],
            same_asset_borrowing: [],
            asset: { BTC: null },
            rate_slope_before: 1n,
            borrow_cap: [],
            total_debt_at_last_sync: 0n,
            chain: { BTC: null },
            rate_slope_after: 2n,
            reserve_factor: 100n,
            last_updated: [],
            lending_index: 300n,
            protocol_liquidation_fee: 50n,
            borrow_index: 400n,
            base_rate: 5n,
            frozen: false,
            liquidation_bonus: 200n,
            liquidation_threshold: 7_500n,
            max_ltv: 7_000n,
            total_supply_at_last_sync: 50_000n,
          },
        ]),
      } as never)
      .mockReturnValueOnce({
        get_btc_address: vi.fn().mockResolvedValue("bc1qexampledepositaddress"),
      } as never);
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when

    // then
    await expect(
      client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: BTC_POOL_ID,
        action: "deposit",
        chain: "BTC",
        amount: 100_000n,
        account: "bc1qsender",
        walletAdapter: {},
      })
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "BTC wallet adapter does not support transaction sending",
    });
  });

  test("rejects partial wallet fields instead of treating them as manual supply", async () => {
    // given
    const createActor = vi.spyOn(Actor, "createActor");
    const client = new LiquidiumClient({});
    const partialWalletRequest = {
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      action: "deposit",
      chain: "BTC",
      mechanism: "transfer",
      amount: 100_000n,
      account: "bc1qsender",
    } as never;

    // when
    const result = client.lending.supply(partialWalletRequest);

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Wallet-executed supply requires walletAdapter, account, and amount",
    });
    expect(createActor).not.toHaveBeenCalled();
  });

  test("rejects an unsupported supply mechanism before resolving the pool", async () => {
    // given
    const createActor = vi.spyOn(Actor, "createActor");
    const client = new LiquidiumClient({});
    const invalidMechanismRequest = {
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      action: "deposit",
      chain: "ETH",
      mechanism: "contractInteractions",
    } as never;

    // when
    const result = client.lending.supply(invalidMechanismRequest);

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Unsupported supply mechanism: contractInteractions",
    });
    expect(createActor).not.toHaveBeenCalled();
  });

  test.each([
    { case: "no position", positionResult: [] },
    { case: "a debt-free position", positionResult: [{ debt_native_now: 0n }] },
  ])(
    "rejects repayment with $case before broadcasting",
    async ({ positionResult }) => {
      // given
      const REPAYMENT_AMOUNT = 1_000_000n;
      const getPosition = vi.fn().mockResolvedValue(positionResult);
      vi.spyOn(Actor, "createActor")
        .mockReturnValueOnce({
          list_pools: vi.fn().mockResolvedValue([createUsdcPoolRecord()]),
        } as never)
        .mockReturnValueOnce({ get_position: getPosition } as never);
      const sendIcrcTransfer = vi.fn();
      const client = new LiquidiumClient({});

      // when
      const supplyPromise = client.lending.supply({
        profileId: "aaaaa-aa",
        poolId: USDC_POOL_ID,
        action: "repayment",
        chain: "ICP",
        walletAdapter: { sendIcrcTransfer },
        account: "aaaaa-aa",
        amount: REPAYMENT_AMOUNT,
      });

      // then
      await expect(supplyPromise).rejects.toMatchObject({
        code: LiquidiumErrorCode.NO_OUTSTANDING_DEBT,
      });
      expect(getPosition.mock.calls[0]?.[1]?.toText()).toBe(USDC_POOL_ID);
      expect(sendIcrcTransfer).not.toHaveBeenCalled();
    }
  );

  test("checks debt before requesting a repayment deposit address", async () => {
    // given
    const getDepositAddress = vi.fn();
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_position: vi.fn().mockResolvedValue([]),
      } as never)
      .mockReturnValueOnce({ get_deposit_address: getDepositAddress } as never);
    const client = new LiquidiumClient({});

    // when
    const supplyPromise = client.lending.supply({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      action: "repayment",
      chain: "ETH",
    });

    // then
    await expect(supplyPromise).rejects.toMatchObject({
      code: LiquidiumErrorCode.NO_OUTSTANDING_DEBT,
    });
    expect(getDepositAddress).not.toHaveBeenCalled();
  });

  test("posts best-effort partner attribution on ICP flow.submit when partner is set", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const BLOCK_INDEX = "987654";
    const PARTNER = "oisy";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: BLOCK_INDEX }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: PARTNER,
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });
    const result = await flow.submit({ txid: BLOCK_INDEX, chain: undefined });

    // then
    expect(result).toEqual({ txid: BLOCK_INDEX });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        headers: {
          "x-liquidium-partner": PARTNER,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          chain: "ICP",
          poolId: ICP_POOL_ID,
          operation: "deposit",
          txid: BLOCK_INDEX,
        }),
      })
    );
  });

  test("swallows partner attribution errors on ICP flow.submit", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const BLOCK_INDEX = "987655";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("network down")
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: "oisy",
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });
    const result = await flow.submit({ txid: BLOCK_INDEX, chain: undefined });

    // then
    expect(result).toEqual({ txid: BLOCK_INDEX });
  });

  test("posts best-effort partner attribution on ETH stablecoin transfer flow.submit when partner is set", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const TXID = `0x${"ab".repeat(32)}`;
    const PARTNER = "plug";
    vi.spyOn(Actor, "createActor")
      .mockReturnValueOnce({
        list_pools: vi.fn().mockResolvedValue([createUsdcPoolRecord()]),
      } as never)
      .mockReturnValueOnce({
        get_deposit_address: vi.fn().mockResolvedValue({
          Ok: "0x2222222222222222222222222222222222222222",
        }),
      } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ txid: TXID }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: PARTNER,
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: USDC_POOL_ID,
      action: "deposit",
      chain: "ETH",
    });
    const result = await flow.submit({ txid: TXID });

    // then
    expect(result).toEqual({ txid: TXID });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/inflow",
      expect.objectContaining({
        method: "POST",
        headers: {
          "x-liquidium-partner": PARTNER,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          chain: "ETH",
          operation: "deposit",
          txid: TXID,
        }),
      })
    );
  });

  test("does not post on ICP flow.submit when no partner is configured", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const BLOCK_INDEX = "987656";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });
    const result = await flow.submit({ txid: BLOCK_INDEX, chain: undefined });

    // then
    expect(result).toEqual({ txid: BLOCK_INDEX });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("does not post on ICP flow.submit when explicit blank partner header opts out", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const BLOCK_INDEX = "987657";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: "oisy",
      headers: { "X-Liquidium-Partner": "" },
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });
    const result = await flow.submit({ txid: BLOCK_INDEX });

    // then
    expect(result).toEqual({ txid: BLOCK_INDEX });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("does not block ICP flow.submit when partner hint fetch never settles", async () => {
    // given
    const PROFILE_ID = "aaaaa-aa";
    const BLOCK_INDEX = "987658";
    vi.spyOn(Actor, "createActor").mockReturnValueOnce({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
    } as never);
    const hangingFetch = vi.fn<typeof fetch>(
      () => new Promise<Response>(() => {})
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: "oisy",
      fetch: hangingFetch,
    });

    // when
    const flow = await client.lending.supply({
      profileId: PROFILE_ID,
      poolId: ICP_POOL_ID,
      action: "deposit",
      chain: "ICP",
    });
    const result = await flow.submit({ txid: BLOCK_INDEX });

    // then
    expect(result).toEqual({ txid: BLOCK_INDEX });
    expect(hangingFetch).toHaveBeenCalledTimes(1);
  });
});
