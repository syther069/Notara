// Only the ephemeral sandbox validator and newly generated keys are used here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Account, JsonRpcProvider, KeyPair } from "near-api-js";
import { Sandbox } from "near-sandbox";

const sandbox = await Sandbox.start({ version: "2.15.0" });
try {
  assert.equal(new URL(sandbox.rpcUrl).hostname, "127.0.0.1");
  const provider = new JsonRpcProvider({ url: sandbox.rpcUrl });
  const validator = JSON.parse(readFileSync(join(sandbox.homeDir, "validator_key.json"), "utf8"));
  const owner = new Account(validator.account_id, provider, validator.secret_key);

  async function deploy(name, args) {
    const key = KeyPair.fromRandom("ed25519");
    const contractId = name + "." + owner.accountId;
    const crate = "agentspend_" + name;
    const code = readFileSync(new URL(`../target/near/${crate}/${crate}.wasm`, import.meta.url));
    await owner.createSubAccount({
      accountOrPrefix: contractId, publicKey: key.getPublicKey().toString(), nearToTransfer: 10n ** 25n,
    });
    const contract = new Account(contractId, provider, key.toString());
    await contract.deployContract(code);
    await contract.callFunction({ contractId, methodName: "new", args: { owner: owner.accountId, ...args } });
    return contract;
  }

  const registry = await deploy("registry", {});
  const vault = await deploy("vault", {
    agent: registry.accountId,
    signer_public_key: KeyPair.fromRandom("ed25519").getPublicKey().toString(),
    near_per_tx_cap: "100", near_daily_cap: "500",
  });
  async function checkOwnerOnly(outsider, request, read) {
    assert.equal(await read(), false);
    await assert.rejects(outsider.callFunction(request), /Only the owner can do this/);
    assert.equal(await read(), false);
    await owner.callFunction(request);
    assert.equal(await read(), true);
    console.log(request.methodName, "rejected non-owner and persisted owner change");
  }
  const verifier = { account_id: vault.accountId };
  await checkOwnerOnly(vault,
    { contractId: registry.accountId, methodName: "add_verifier", args: verifier },
    () => provider.callFunction({ contractId: registry.accountId, method: "is_verifier", args: verifier }));
  await checkOwnerOnly(registry,
    { contractId: vault.accountId, methodName: "set_paused", args: { paused: true } },
    async () => (await provider.callFunction({ contractId: vault.accountId, method: "get_config", args: {} })).paused);
} finally {
  await sandbox.tearDown();
}
