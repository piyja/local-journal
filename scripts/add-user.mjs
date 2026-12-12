import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const accountsPath = path.resolve(
  projectRoot,
  process.env.STILLNOTE_ACCOUNTS_FILE ?? "data/accounts.json",
);
const username = (process.argv[2] ?? "").trim().toLowerCase();
if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(username)) {
  console.error(
    "Usage: npm run user:add -- <username> (lowercase letters/numbers; no spaces)",
  );
  process.exit(1);
}

try {
  const accounts = existsSync(accountsPath)
    ? JSON.parse(readFileSync(accountsPath, "utf8"))
    : {};
  if (Object.hasOwn(accounts, username)) {
    console.error(`User ${username} already exists.`);
    process.exit(1);
  }
  accounts[username] = { createdAt: new Date().toISOString() };
  mkdirSync(path.dirname(accountsPath), { recursive: true, mode: 0o700 });
  const temporaryPath = `${accountsPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(accounts, null, 2)}\n`, {
    mode: 0o600,
  });
  renameSync(temporaryPath, accountsPath);
  console.log(
    `Created ${username}. Its private Relate store will be created on first sign-in.`,
  );
  console.log("Restart Stillnote if it is already running.");
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Could not create the user.",
  );
  process.exitCode = 1;
}
