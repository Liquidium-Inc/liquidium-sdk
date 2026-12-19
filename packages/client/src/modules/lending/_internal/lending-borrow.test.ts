import { encodeIcrcAccount } from "@icp-sdk/canisters/ledger/icrc";
import { Actor } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { mainnet } from "viem/chains";
import { afterEach, describe, expect, test, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import {
  Chain,
  type EvmReadClient,
  LiquidiumClient,
  LiquidiumErrorCode,
} from "../../../index";
import {
  BTC_POOL_ID,
  CHECKSUM_EVM_OUTFLOW_ADDRESS,
  createBtcPoolRecord,
  createEthPoolRecord,
  createIcpPoolRecord,
  createUsdcPoolRecord,
  createUsdtPoolRecord,
  ETH_POOL_ID,
  ICP_POOL_ID,
  LOWERCASE_EVM_OUTFLOW_ADDRESS,
  USDC_POOL_ID,
  USDT_POOL_ID,
  VALID_BTC_OUTFLOW_ADDRESS,
  VALID_IC_PRINCIPAL,
} from "./test-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function createNoDeployedBytecodeFetch(): typeof fetch {
  return vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify({ hasDeployedBytecode: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
  ) as typeof fetch;
}

describe("LendingModule borrow", () => {
  test("creates a native ETH borrow at the 0.005 ETH minimum", async () => {
    // given
    const MINIMUM_ETH_AMOUNT_WEI = 5_000_000_000_000_000n;
    const getNonce = vi.fn().mockResolvedValue(17n);
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-eth",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: MINIMUM_ETH_AMOUNT_WEI,
        receiver: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      get_nonce: getNonce,
      borrow_assets: borrowAssets,
    } as never);
    const evmPublicClient = mockDeep<Required<EvmReadClient>>();
    evmPublicClient.chain.id = mainnet.id;
    evmPublicClient.getCode.mockResolvedValue(undefined);
    const client = new LiquidiumClient({
      evmPublicClient,
      fetch: createNoDeployedBytecodeFetch(),
    });

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      amount: MINIMUM_ETH_AMOUNT_WEI,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    await borrowAction.submit({ signature: "0xsigned", chain: "ETH" });

    // then
    expect(borrowAction.data.receiver).toEqual({
      type: "ChainAddress",
      address: CHECKSUM_EVM_OUTFLOW_ADDRESS,
    });
    expect(evmPublicClient.getCode).toHaveBeenCalledWith({
      address: CHECKSUM_EVM_OUTFLOW_ADDRESS,
    });
    expect(evmPublicClient.getCode).toHaveBeenCalledTimes(2);
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        amount: MINIMUM_ETH_AMOUNT_WEI,
        account: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
  });

  test("rejects a contract destination that deploys after borrow preparation", async () => {
    // given
    const MINIMUM_ETH_AMOUNT_WEI = 5_000_000_000_000_000n;
    const borrowAssets = vi.fn();
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ hasDeployedBytecode: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ hasDeployedBytecode: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ) as typeof globalThis.fetch;
    const client = new LiquidiumClient({ fetch });
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      amount: MINIMUM_ETH_AMOUNT_WEI,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // when
    const result = borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.CONTRACT_DESTINATION_UNSUPPORTED,
    });
    expect(borrowAssets).not.toHaveBeenCalled();
  });

  test("revalidates the prepared borrow destination after public action data is mutated", async () => {
    // given
    const MINIMUM_ETH_AMOUNT_WEI = 5_000_000_000_000_000n;
    const MUTATED_EVM_ADDRESS = "0xde709f2102306220921060314715629080e2fb77";
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-eth",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: MINIMUM_ETH_AMOUNT_WEI,
        receiver: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const evmPublicClient = mockDeep<Required<EvmReadClient>>();
    evmPublicClient.chain.id = mainnet.id;
    evmPublicClient.getCode.mockResolvedValue(undefined);
    const client = new LiquidiumClient({
      evmPublicClient,
    });
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      amount: MINIMUM_ETH_AMOUNT_WEI,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    const publicReceiver = borrowAction.data.receiver;
    if (typeof publicReceiver === "string" || !("address" in publicReceiver)) {
      throw new Error("Expected a typed borrow receiver");
    }
    publicReceiver.address = MUTATED_EVM_ADDRESS;

    // when
    await borrowAction.submit({ signature: "0xsigned", chain: "ETH" });

    // then
    expect(evmPublicClient.getCode).toHaveBeenLastCalledWith({
      address: CHECKSUM_EVM_OUTFLOW_ADDRESS,
    });
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        account: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
  });

  test("rejects a native ETH borrow below 0.005 ETH before signing", async () => {
    // given
    const BELOW_MINIMUM_ETH_AMOUNT_WEI = 4_999_999_999_999_999n;
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      amount: BELOW_MINIMUM_ETH_AMOUNT_WEI,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message:
        "Borrow amount must be at least 5000000000000000 base units for ETH",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an invalid native ETH destination before signing", async () => {
    // given
    const MINIMUM_ETH_AMOUNT_WEI = 5_000_000_000_000_000n;
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createEthPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ETH_POOL_ID,
      amount: MINIMUM_ETH_AMOUNT_WEI,
      chain: Chain.ETH,
      receiver: "not-an-evm-address",
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Address must be a valid EVM address",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("creates and submits a borrow action with a custom outflow account", async () => {
    // given
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    const profileId = "aaaaa-aa";
    const poolId = "rrkah-fqaaa-aaaaa-aaaaq-cai";
    const getNonce = vi.fn().mockResolvedValue(17n);
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-1",
        txid: ["txid-1"],
        outflow_type: { Borrow: null },
        outflow_ref: ["ref-1"],
        amount: 50_000n,
        receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord(poolId)]),
      get_nonce: getNonce,
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId,
      poolId,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: {
        address: VALID_BTC_OUTFLOW_ADDRESS,
        type: "ChainAddress",
      },
      signerWalletAddress: "0xsigner",
    });
    const outflow = await borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    expect(getNonce).toHaveBeenCalledWith("0xsigner");
    expect(borrowAction.kind).toBe("create-borrow");
    expect(borrowAction.executionKind).toBe("sign-message");
    expect(borrowAction.actionType).toBe("create-borrow");
    expect(borrowAction.account).toBe("0xsigner");
    expect(borrowAction.data).toMatchObject({
      profileId,
      poolId,
      amount: 50_000n,
      receiver: {
        address: VALID_BTC_OUTFLOW_ADDRESS,
        type: "ChainAddress",
      },
      signerWalletAddress: "0xsigner",
    });
    expect(borrowAction.data).not.toHaveProperty("receiverAccount");
    expect(borrowAction.message).toBe(`Liquidium: Borrow Assets

Action: Borrow from pool
Pool ID: rrkah-fqaaa-aaaaa-aaaaq-cai
Amount: 50000
Address:${VALID_BTC_OUTFLOW_ADDRESS}
Expires: 1775001900
Nonce: 17`);
    expect(borrowAssets).toHaveBeenCalledTimes(1);
    expect(borrowAssets.mock.calls[0]?.[0]).toEqual(
      Principal.fromText(profileId)
    );
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        expiry_timestamp: 1775001900n,
        account: { External: VALID_BTC_OUTFLOW_ADDRESS },
        pool_id: Principal.fromText(poolId),
        amount: 50_000n,
      },
      signature_info: {
        Wallet: {
          signature: "0xsigned",
          chain: { ETH: null },
          account: "0xsigner",
        },
      },
    });
    expect(outflow).toEqual({
      id: "outflow-1",
      outflowType: "borrow",
      outflowRef: "ref-1",
      txid: "txid-1",
      amount: 50_000n,
      receiver: {
        type: "ChainAddress",
        address: VALID_BTC_OUTFLOW_ADDRESS,
      },
      status: {
        operation: "borrow",
        state: "confirming",
        confirmations: null,
        requiredConfirmations: null,
      },
    });
  });

  test("rejects a BTC borrow receiver that uses an IC principal before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: {
        address: VALID_IC_PRINCIPAL,
        type: "IcPrincipal",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an auto-detected IC principal borrow receiver for a BTC pool before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: VALID_IC_PRINCIPAL,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("creates an ICP borrow action to an ICRC destination", async () => {
    // given
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    const ICRC_SUBACCOUNT = new Uint8Array(32).fill(5);
    const ICRC_ACCOUNT = encodeIcrcAccount({
      owner: Principal.fromText(VALID_IC_PRINCIPAL),
      subaccount: ICRC_SUBACCOUNT,
    });
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-icp-icrc",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 100_000_000n,
        receiver: {
          Icrc: {
            owner: Principal.fromText(VALID_IC_PRINCIPAL),
            subaccount: [ICRC_SUBACCOUNT],
          },
        },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      amount: 100_000_000n,
      chain: Chain.ICP,
      receiver: {
        address: ICRC_ACCOUNT,
        type: "IcrcAccount",
      },
      signerWalletAddress: "0xsigner",
    });
    await borrowAction.submit({ signature: "0xsigned", chain: "ETH" });

    // then
    expect(borrowAction.message).toContain(`Icrc:${ICRC_ACCOUNT}`);
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        account: {
          Icrc: {
            owner: Principal.fromText(VALID_IC_PRINCIPAL),
            subaccount: [ICRC_SUBACCOUNT],
          },
        },
      },
    });
  });

  test("rejects an ETH stablecoin borrow receiver that uses an ICRC account before fetching a nonce", async () => {
    // given
    const ICRC_SUBACCOUNT = new Uint8Array(32).fill(7);
    const ICRC_ACCOUNT = encodeIcrcAccount({
      owner: Principal.fromText(VALID_IC_PRINCIPAL),
      subaccount: ICRC_SUBACCOUNT,
    });
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      amount: 1_000_000n,
      chain: Chain.ETH,
      receiver: {
        address: ICRC_ACCOUNT,
        type: "IcrcAccount",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("creates an ETH USDC borrow action for ICP delivery to an IC principal", async () => {
    // given
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-ck-usdc",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 2_000_000n,
        receiver: { Native: Principal.fromText(VALID_IC_PRINCIPAL) },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createUsdcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: USDC_POOL_ID,
      amount: 2_000_000n,
      chain: Chain.ICP,
      receiver: {
        address: VALID_IC_PRINCIPAL,
        type: "IcPrincipal",
      },
      signerWalletAddress: "0xsigner",
    });
    await borrowAction.submit({ signature: "0xsigned", chain: "ETH" });

    // then
    expect(borrowAction.message).toContain(`Principal:${VALID_IC_PRINCIPAL}`);
    expect(borrowAction.data).toMatchObject({
      chain: Chain.ICP,
      receiver: {
        address: VALID_IC_PRINCIPAL,
        type: "IcPrincipal",
      },
    });
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        account: { Native: Principal.fromText(VALID_IC_PRINCIPAL) },
      },
    });
  });

  test("rejects a BTC borrow receiver that uses an ICRC account before fetching a nonce", async () => {
    // given
    const ICRC_SUBACCOUNT = new Uint8Array(32).fill(8);
    const ICRC_ACCOUNT = encodeIcrcAccount({
      owner: Principal.fromText(VALID_IC_PRINCIPAL),
      subaccount: ICRC_SUBACCOUNT,
    });
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: {
        address: ICRC_ACCOUNT,
        type: "IcrcAccount",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an invalid hinted IC principal borrow receiver before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: {
        address: "not a principal",
        type: "IcPrincipal",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Invalid IcPrincipal outflow destination",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an invalid hinted ICRC borrow receiver before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      amount: 100_000_000n,
      chain: Chain.ICP,
      receiver: {
        address: VALID_BTC_OUTFLOW_ADDRESS,
        type: "IcrcAccount",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Invalid IcrcAccount outflow destination",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an invalid hinted ICP account identifier borrow receiver before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      amount: 100_000_000n,
      chain: Chain.ICP,
      receiver: {
        address: "not-an-account-identifier",
        type: "IcpAccountIdentifier",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Invalid IcpAccountIdentifier outflow destination",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects a chain-address borrow receiver for an ICP pool before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      amount: 100_000_000n,
      chain: Chain.ICP,
      receiver: {
        address: VALID_BTC_OUTFLOW_ADDRESS,
        type: "ChainAddress",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an ETH L1 borrow receiver for an ICP pool before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createIcpPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: ICP_POOL_ID,
      amount: 100_000_000n,
      chain: Chain.ETH,
      receiver: {
        address: CHECKSUM_EVM_OUTFLOW_ADDRESS,
        type: "ChainAddress",
      },
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Target pool does not support this address type",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("maps an ICRC receiver returned by a lending outflow", async () => {
    // given
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    const profileId = "aaaaa-aa";
    const poolId = "rrkah-fqaaa-aaaaa-aaaaq-cai";
    const ICRC_SUBACCOUNT = new Uint8Array(32).fill(9);
    const getNonce = vi.fn().mockResolvedValue(17n);
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-icrc",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 50_000n,
        receiver: {
          Icrc: {
            owner: Principal.fromText(profileId),
            subaccount: [ICRC_SUBACCOUNT],
          },
        },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord(poolId)]),
      get_nonce: getNonce,
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId,
      poolId,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    const outflow = await borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    expect(outflow.receiver).toEqual({
      type: "IcrcAccount",
      owner: profileId,
      subaccount: ICRC_SUBACCOUNT,
      address: encodeIcrcAccount({
        owner: Principal.fromText(profileId),
        subaccount: ICRC_SUBACCOUNT,
      }),
    });
  });

  test("maps an account identifier receiver returned by a lending outflow", async () => {
    // given
    vi.setSystemTime(new Date("2026-04-01T00:00:00.000Z"));
    const profileId = "aaaaa-aa";
    const poolId = "rrkah-fqaaa-aaaaa-aaaaq-cai";
    const ACCOUNT_IDENTIFIER =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-account-id",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 50_000n,
        receiver: { AccountIdentifier: ACCOUNT_IDENTIFIER },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord(poolId)]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId,
      poolId,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    const outflow = await borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    expect(outflow.receiver).toEqual({
      type: "IcpAccountIdentifier",
      address: ACCOUNT_IDENTIFIER,
    });
  });

  test("creates and executes a borrow request directly", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(31n),
      borrow_assets: vi.fn().mockResolvedValue({
        Ok: {
          id: "outflow-3",
          txid: [],
          outflow_type: { Borrow: null },
          outflow_ref: [],
          amount: 12_000n,
          receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
        },
      }),
    } as never);
    const signMessage = vi.fn().mockResolvedValue("0xsigned");
    const client = new LiquidiumClient({});

    // when
    const outflow = await client.lending.borrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 12_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
      signerChain: "ETH",
      signerWalletAdapter: { signMessage },
    });

    // then
    expect(outflow.outflowType).toBe("borrow");
    expect(signMessage).toHaveBeenCalledWith({
      actionType: "create-borrow",
      chain: "ETH",
      message: expect.stringContaining("Liquidium: Borrow Assets"),
      account: "0xsigner",
    });
  });

  test("should submit eth borrow with a checksummed signer address", async () => {
    // given
    const LOWERCASE_SIGNER_ADDRESS =
      "0xa5789280df0d6e3f5bc9a00358379768e391bea9";
    const EXPECTED_CHECKSUM_SIGNER_ADDRESS =
      "0xA5789280dF0D6E3F5BC9a00358379768e391BEA9";
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-4",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 12_000n,
        receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
      },
    });
    const getNonce = vi.fn().mockResolvedValue(31n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
      borrow_assets: borrowAssets,
    } as never);
    const signMessage = vi.fn().mockResolvedValue("0xsigned");
    const client = new LiquidiumClient({});

    // when
    await client.lending.borrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 12_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: LOWERCASE_SIGNER_ADDRESS,
      signerChain: "ETH",
      signerWalletAdapter: { signMessage },
    });

    // then
    expect(getNonce).toHaveBeenCalledWith(EXPECTED_CHECKSUM_SIGNER_ADDRESS);
    expect(signMessage).toHaveBeenCalledWith(
      expect.objectContaining({ account: EXPECTED_CHECKSUM_SIGNER_ADDRESS })
    );
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      signature_info: {
        Wallet: {
          account: EXPECTED_CHECKSUM_SIGNER_ADDRESS,
        },
      },
    });
  });

  test("should submit eth borrow signatures without the 0x prefix", async () => {
    // given
    const SIGNATURE_WITH_PREFIX =
      "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1b";
    const EXPECTED_SIGNATURE =
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1b";
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-4",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 12_000n,
        receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(31n),
      borrow_assets: borrowAssets,
    } as never);
    const signMessage = vi.fn().mockResolvedValue(SIGNATURE_WITH_PREFIX);
    const client = new LiquidiumClient({});

    // when
    await client.lending.borrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 12_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
      signerChain: "ETH",
      signerWalletAdapter: { signMessage },
    });

    // then
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      signature_info: {
        Wallet: {
          signature: EXPECTED_SIGNATURE,
          chain: { ETH: null },
          account: "0xsigner",
        },
      },
    });
  });

  test("maps protocol errors for createBorrow submission", async () => {
    // given
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(19n),
      borrow_assets: vi.fn().mockResolvedValue({
        Err: { BorrowingDisabled: null },
      }),
    } as never);
    const BTC_SIGNATURE_BASE64 = "AQID/v8=";
    const client = new LiquidiumClient({});

    // when

    // then
    await expect(
      client.lending
        .prepareBorrow({
          profileId: "aaaaa-aa",
          poolId: BTC_POOL_ID,
          amount: 50_000n,
          chain: Chain.BTC,
          receiver: VALID_BTC_OUTFLOW_ADDRESS,
          signerWalletAddress: "bc1qsigner",
        })
        .then((borrowAction) =>
          borrowAction.submit({
            signature: BTC_SIGNATURE_BASE64,
            chain: "BTC",
          })
        )
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.BORROWING_DISABLED,
    });
  });

  test("validates createBorrow inputs", async () => {
    // given
    const client = new LiquidiumClient({});

    // when

    // then
    await expect(
      client.lending.prepareBorrow({
        profileId: "p1",
        poolId: "aaaaa-aa",
        amount: 50_000n,
        chain: Chain.BTC,
        receiver: "   ",
        signerWalletAddress: "0xsigner",
      })
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Borrow requires a custom outflow account",
    });
    await expect(
      client.lending.prepareBorrow({
        profileId: "p1",
        poolId: "aaaaa-aa",
        amount: 50_000n,
        chain: Chain.BTC,
        receiver: VALID_BTC_OUTFLOW_ADDRESS,
        signerWalletAddress: "  ",
      })
    ).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Borrow requires a signer account",
    });
  });

  test("rejects a BTC borrow below the asset minimum before signing", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 5_099n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Borrow amount must be at least 5100 base units for BTC",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects disabled same-asset borrowing at the dust threshold before fetching a nonce", async () => {
    // given
    const DUST_THRESHOLD_SATS = 100n;
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([
        {
          ...createBtcPoolRecord(),
          same_asset_borrowing: [false],
          same_asset_borrowing_dust_threshold: DUST_THRESHOLD_SATS,
        },
      ]),
      get_position: vi.fn().mockResolvedValue([
        {
          lending_index_now: 300n,
          interest_since_snapshot: 0n,
          asset: { BTC: null },
          total_debt_interest: 0n,
          borrow_index_snapshot: 400n,
          debt_native_now: 0n,
          borrow_index_now: 400n,
          lending_index_snapshot: 300n,
          debt_scaled: 0n,
          total_earned_interest: 0n,
          deposit_scaled: DUST_THRESHOLD_SATS,
          earned_since_snapshot: 0n,
          deposited_native_now: DUST_THRESHOLD_SATS,
          pool_id: Principal.fromText(BTC_POOL_ID),
          last_update: 0n,
          user_profile: Principal.fromText("aaaaa-aa"),
        },
      ]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: `Same asset borrowing not allowed for pool ${BTC_POOL_ID}`,
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("maps a same-asset position canister failure before fetching a nonce", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([
        {
          ...createBtcPoolRecord(),
          same_asset_borrowing: [false],
        },
      ]),
      get_position: vi.fn().mockRejectedValue(new Error("canister timeout")),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.CANISTER_REJECTED,
      message: "Canister call failed: get_position",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects an ETH stablecoin borrow below the asset minimum before signing", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      amount: 999_999n,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.VALIDATION_ERROR,
      message: "Borrow amount must be at least 1000000 base units for USDT",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects a borrow with an invalid BTC receiver address", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 50_000n,
      chain: Chain.BTC,
      receiver: "not-a-btc-address",
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Address must be a valid mainnet BTC address",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("rejects a borrow with an invalid EVM receiver address", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      get_nonce: getNonce,
    } as never);
    const client = new LiquidiumClient({});

    // when
    const result = client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      amount: 1_000_000n,
      chain: Chain.ETH,
      receiver: "not-an-evm-address",
      signerWalletAddress: "0xsigner",
    });

    // then
    await expect(result).rejects.toMatchObject({
      code: LiquidiumErrorCode.INVALID_ADDRESS,
      message: "Address must be a valid EVM address",
    });
    expect(getNonce).not.toHaveBeenCalled();
  });

  test("normalizes an EVM borrow receiver address", async () => {
    // given
    const getNonce = vi.fn().mockResolvedValue(17n);
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: "outflow-evm",
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 1_000_000n,
        receiver: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createUsdtPoolRecord()]),
      get_nonce: getNonce,
      borrow_assets: borrowAssets,
    } as never);
    const client = new LiquidiumClient({
      evmPublicClient: {
        getCode: vi.fn().mockResolvedValue(undefined),
        readContract: vi.fn(),
      } as never,
      fetch: createNoDeployedBytecodeFetch(),
    });

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: USDT_POOL_ID,
      amount: 1_000_000n,
      chain: Chain.ETH,
      receiver: LOWERCASE_EVM_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    await borrowAction.submit({ signature: "0xsigned", chain: "ETH" });

    // then
    expect(borrowAction.data.receiver).toMatchObject({
      address: CHECKSUM_EVM_OUTFLOW_ADDRESS,
    });
    expect(borrowAction.message).toContain(
      `Address:${CHECKSUM_EVM_OUTFLOW_ADDRESS}`
    );
    expect(borrowAssets.mock.calls[0]?.[1]).toMatchObject({
      data: {
        account: { External: CHECKSUM_EVM_OUTFLOW_ADDRESS },
      },
    });
  });

  test("posts best-effort partner outflow attribution after borrow when partner is set", async () => {
    // given
    const OUTFLOW_ID = "outflow-partner-borrow";
    const PARTNER = "oisy";
    const borrowAssets = vi.fn().mockResolvedValue({
      Ok: {
        id: OUTFLOW_ID,
        txid: [],
        outflow_type: { Borrow: null },
        outflow_ref: [],
        amount: 10_000n,
        receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
      },
    });
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: borrowAssets,
    } as never);
    const customFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ outflowId: OUTFLOW_ID }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: PARTNER,
      fetch: customFetch,
    });

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 10_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    const result = await borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    expect(result.id).toBe(OUTFLOW_ID);
    expect(customFetch).toHaveBeenCalledWith(
      "https://app.liquidium.fi/api/sdk/v2/outflow",
      expect.objectContaining({
        method: "POST",
        headers: {
          "x-liquidium-partner": PARTNER,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          outflowId: OUTFLOW_ID,
          operation: "borrow",
        }),
      })
    );
  });

  test("does not fail borrow when partner outflow attribution request fails", async () => {
    // given
    const OUTFLOW_ID = "outflow-partner-borrow-fail";
    vi.spyOn(Actor, "createActor").mockReturnValue({
      list_pools: vi.fn().mockResolvedValue([createBtcPoolRecord()]),
      get_nonce: vi.fn().mockResolvedValue(17n),
      borrow_assets: vi.fn().mockResolvedValue({
        Ok: {
          id: OUTFLOW_ID,
          txid: [],
          outflow_type: { Borrow: null },
          outflow_ref: [],
          amount: 10_000n,
          receiver: { External: VALID_BTC_OUTFLOW_ADDRESS },
        },
      }),
    } as never);
    const customFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("attribution unavailable"));
    const client = new LiquidiumClient({
      apiBaseUrl: "https://app.liquidium.fi/api/sdk",
      partner: "oisy",
      fetch: customFetch,
    });

    // when
    const borrowAction = await client.lending.prepareBorrow({
      profileId: "aaaaa-aa",
      poolId: BTC_POOL_ID,
      amount: 10_000n,
      chain: Chain.BTC,
      receiver: VALID_BTC_OUTFLOW_ADDRESS,
      signerWalletAddress: "0xsigner",
    });
    const result = await borrowAction.submit({
      signature: "0xsigned",
      chain: "ETH",
    });

    // then
    expect(result.id).toBe(OUTFLOW_ID);
    expect(customFetch).toHaveBeenCalledTimes(1);
  });
});
