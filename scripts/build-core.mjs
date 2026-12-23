// Builds crates/payment-core into crates/payment-core/pkg for the server (Node, CommonJS). Not committed: `npm test`
// and the Vercel build run this first. Everything downloaded is pinned: the Rust version, and tools by checksum.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const RUST = "1.95.0"; // same as CI
const BINDGEN = "0.2.130"; // must equal the crate version in Cargo.lock
const RUSTUP = ["https://static.rust-lang.org/rustup/archive/1.29.4/x86_64-unknown-linux-gnu/rustup-init", "dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13"];
const CLI = {
  "linux-x64": ["x86_64-unknown-linux-musl", "9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f"],
  "win32-x64": ["x86_64-pc-windows-msvc", "844d23f1b56097549b936dd2e0d561fadebc1e8c9e985d5068b6b919654104ad"],
  "darwin-arm64": ["aarch64-apple-darwin", "b90ddb9357f584b1af897d58ad77e4cce2b48fc17e2a967bc249a87f72809444"],
};

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const tools = "target/tools";
const pkg = "crates/payment-core/pkg";
mkdirSync(tools, { recursive: true });
const run = (cmd, args, stdio = "inherit") => execFileSync(cmd, args, { stdio, encoding: "utf8" });

function download([url, sha256], file) {
  run("curl", ["-fsSL", "--retry", "3", "-o", file, url]);
  const got = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (got !== sha256) throw new Error(`${url} has checksum ${got}, expected ${sha256}`);
}

try {
  run("rustup", ["--version"], "ignore");
} catch {
  // Vercel's build machine may have no Rust. Never install it on someone's own computer without asking.
  if (!process.env.VERCEL || process.platform !== "linux" || process.arch !== "x64") throw new Error("Building the payment core needs Rust. Install it from https://rustup.rs and run this again.");
  const init = join(tools, "rustup-init");
  download(RUSTUP, init);
  run("chmod", ["+x", init]);
  run(init, ["-y", "--profile", "minimal", "--default-toolchain", "none", "--no-modify-path"]);
  process.env.PATH = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin") + delimiter + process.env.PATH;
}
const target = "wasm32-unknown-unknown";
let installed = "";
try {
  installed = run("rustup", ["target", "list", "--installed", "--toolchain", RUST], "pipe");
} catch {}
if (!installed.includes(target)) run("rustup", ["toolchain", "install", RUST, "--profile", "minimal", "--target", target]);

const cli = CLI[`${process.platform}-${process.arch}`];
if (!cli) throw new Error(`No pinned wasm-bindgen ${BINDGEN} for ${process.platform}-${process.arch}. Add its checksum to scripts/build-core.mjs.`);
const name = `wasm-bindgen-${BINDGEN}-${cli[0]}`;
const bin = join(tools, name, process.platform === "win32" ? "wasm-bindgen.exe" : "wasm-bindgen");
if (!existsSync(bin)) {
  const archive = join(tools, "wasm-bindgen.tar.gz");
  download([`https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${BINDGEN}/${name}.tar.gz`, cli[1]], archive);
  run("tar", ["-xzf", archive, "-C", tools]);
}

rmSync(pkg, { recursive: true, force: true }); // a failed build must not leave an old one behind
run("rustup", ["run", RUST, "cargo", "build", "--quiet", "--release", "--locked", "--lib", "-p", "notara-payment-core", "--target", target, "--target-dir", "target"]);
run(bin, ["--target", "nodejs", "--no-typescript", "--out-dir", pkg, `target/${target}/release/notara_payment_core.wasm`]);
writeFileSync(join(pkg, "package.json"), '{ "type": "commonjs" }\n'); // the repository itself is ESM
const wasm = readFileSync(join(pkg, "notara_payment_core_bg.wasm"));
console.log(`Built the payment core: ${(wasm.length / 1024).toFixed(0)} KB, sha256 ${createHash("sha256").update(wasm).digest("hex").slice(0, 16)}`);
