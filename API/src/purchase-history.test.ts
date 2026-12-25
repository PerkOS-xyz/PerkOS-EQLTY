import { afterEach, expect, it, vi } from "vitest";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  numberToHex,
  parseAbi,
  type AbiEvent,
} from "viem";
import { loadConfig } from "./config.js";
import { eqltyVaultAbi } from "./eqlty-vault-abi.js";
import { PurchaseHistoryService } from "./purchase-history.js";

const node = "https://node.example";
const address = (digit: string) => `0x${digit.repeat(40)}` as const;
const [owner, vault, token] = [address("1"), address("2"), address("3")];
const hash = `0x${"4".repeat(64)}` as const;

afterEach(() => vi.unstubAllGlobals());

it("lists a purchase and asks only its own node, whatever the token answers", async () => {
  const event = eqltyVaultAbi.find(
    (item) => item.type === "event" && item.name === "TradeExecuted",
  ) as AbiEvent;
  const values: Record<string, unknown> = { strategyId: 7n, nonce: 0n, router: address("5") };
  const valueOf = ({ name, type }: { name?: string; type: string }) =>
    values[name ?? ""] ?? (type === "bytes32" ? hash : 1_000n);
  const log = {
    address: vault,
    blockHash: hash,
    blockNumber: "0x1",
    data: encodeAbiParameters(
      event.inputs.filter((input) => !input.indexed),
      event.inputs.filter((input) => !input.indexed).map(valueOf),
    ),
    logIndex: "0x0",
    removed: false,
    topics: encodeEventTopics({
      abi: [event],
      args: Object.fromEntries(event.inputs.filter((input) => input.indexed).map((input) => [input.name, valueOf(input)])),
    }),
    transactionHash: hash,
    transactionIndex: "0x0",
  };
  const strategy = [owner, address("6"), address("7"), token, address("5"), 1n, 1n, 0n, 1n, 100, false, false, hash] as const;
  const elsewhere = encodeErrorResult({
    abi: parseAbi(["error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)"]),
    args: [token, ["https://elsewhere.example/{data}"], "0x", "0x00000000", "0x"],
  });
  const called = new Set<string>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    called.add(new URL(url).origin);
    const { id, method, params } = JSON.parse(String(init.body ?? "{}"));
    const answer = {
      eth_chainId: () => ({ result: numberToHex(4663) }),
      eth_getCode: () => ({ result: "0x01" }),
      eth_getLogs: () => ({ result: [log] }),
      eth_getBlockByNumber: () => ({ result: { number: "0x1", timestamp: "0x1", transactions: [] } }),
      eth_call: () =>
        params[0].to === vault
          ? { result: encodeFunctionResult({ abi: eqltyVaultAbi, functionName: decodeFunctionData({ abi: eqltyVaultAbi, data: params[0].data }).functionName as "strategies", result: strategy }) }
          : { error: { code: 3, message: "execution reverted", data: elsewhere } },
    }[method as "eth_call"]();
    return Response.json({ jsonrpc: "2.0", id, ...answer });
  });

  const history = await new PurchaseHistoryService(
    loadConfig({
      EQLTY_VAULT_ADDRESS: vault,
      EQLTY_VAULT_DEPLOYMENT_BLOCK: "1",
      ROBINHOOD_MAINNET_RPC_URL: node,
    }),
  ).list(owner);

  expect(history.entries).toMatchObject([{ strategyId: "7", outputToken: token, outputDecimals: undefined }]);
  expect([...called]).toEqual([node]);
});
