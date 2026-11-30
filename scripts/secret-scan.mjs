import { spawnSync } from "node:child_process";

const excluded = spawnSync("git", ["log", "--all", "--format=%h", "--", "DOC-20261130-WA0000.docx", ".env"], { encoding: "utf8" });
if (excluded.status !== 0 || excluded.stdout.trim()) throw new Error("Excluded artifact detected or Git history unavailable");
const pattern = "(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16})";
const args = ["grep", "-I", "-l", "-E"];
if (process.argv.includes("--cached")) args.push("--cached");
const result = spawnSync("git", [...args, pattern], { encoding: "utf8" });
if (result.status !== 1) {
  if (result.stdout) console.error(result.stdout);
  throw new Error("Credential pattern detected or Git scan failed");
}
console.log("Tracked file and common credential pattern checks passed.");
