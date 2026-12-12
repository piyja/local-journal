import { createInterface } from "node:readline/promises";

const baseUrl =
  process.env.STILLNOTE_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3001"}`;
const terminal = createInterface({
  input: process.stdin,
  output: process.stdout,
});
const username = (
  (
    process.env.STILLNOTE_USER ??
    (await terminal.question("Username [user1]: "))
  ).trim() || "user1"
).toLowerCase();
terminal.close();

try {
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username }),
  });
  const loginResult = await login.json().catch(() => ({}));
  const cookie = login.headers.get("set-cookie")?.split(";", 1)[0];
  if (!login.ok || !cookie)
    throw new Error(loginResult.error ?? `Sign-in failed (${login.status}).`);
  const seed = await fetch(`${baseUrl}/api/demo/seed`, {
    method: "POST",
    headers: { Cookie: cookie },
  });
  const result = await seed.json().catch(() => ({}));
  if (!seed.ok)
    throw new Error(result.error ?? `Demo seeding failed (${seed.status}).`);
  console.log(
    `Seeded ${result.count} fictional demo entries in ${username}'s journal.`,
  );
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Could not seed the demo.",
  );
  process.exitCode = 1;
}
