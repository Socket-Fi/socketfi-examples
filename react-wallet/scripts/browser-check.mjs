import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { Address, Keypair } from "@stellar/stellar-sdk";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage(),
  errors = [],
  artifacts = "/tmp/socketfi-client-wallet";
page.on("pageerror", (e) => errors.push(e.name));
await mkdir(artifacts, { recursive: true });
const account = Address.contract(Buffer.alloc(32, 1)).toString(),
  asset = Address.contract(Buffer.alloc(32, 2)).toString(),
  destination = Keypair.random().publicKey();
let authenticated = true,
  operations = [],
  config = {
    configured: true,
    appName: "Pocket",
    clientId: "browser-fixture",
    mode: "custom",
    network: "TESTNET",
    guardians: "",
    apiUrl: "https://fixture.invalid",
    authUrl: "https://fixture.invalid",
  };
await context.route("**/*", async (route) => {
  const url = new URL(route.request().url());
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) return route.abort();
  if (!url.pathname.startsWith("/api/")) return route.continue();
  let response = {},
    status = 200,
    data = route.request().postDataJSON();
  switch (url.pathname) {
    case "/api/config":
      response = { config };
      break;
    case "/api/session":
      response = {
        session: authenticated
          ? { account, network: "TESTNET", expiresAt: Date.now() + 3600000 }
          : null,
      };
      break;
    case "/api/logout":
      authenticated = false;
      response = { ok: true };
      break;
    case "/api/wallet":
      response = {
        assets: [
          {
            contract: asset,
            symbol: "XLM",
            decimals: 7,
            atomicBalance: "125000000",
            balance: "12.5",
            status: "available",
          },
        ],
      };
      break;
    case "/api/wallet/deposit":
      response = {
        account,
        network: "TESTNET",
        qr:
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="white"/><text x="50" y="150">UI test QR fixture</text></svg>',
          ),
      };
      break;
    case "/api/transactions":
      response = { operations };
      break;
    case "/api/contracts/read":
      response = { value: "125000000", simulated: true };
      break;
    case "/api/transactions/prepare":
      if (data.kind === "withdraw" && Number(data.amount) > 12.5) {
        status = 400;
        response = {
          error: "The amount is higher than your available balance.",
        };
        break;
      }
      operations.push({
        id: data.requestId,
        kind: data.kind,
        label:
          data.kind === "withdraw"
            ? `Withdraw ${data.amount} XLM`
            : `Call ${data.method}`,
        status: "prepared",
        createdAt: Date.now(),
        expiresAt: Date.now() + 300000,
        txHash: null,
        review: {
          contract: data.asset || data.contractId,
          method: data.kind === "withdraw" ? "transfer" : data.method,
          destination: data.destination,
          amount: data.amount,
          symbol: "XLM",
          args: data.args || [],
        },
      });
      response = { operation: operations.at(-1) };
      break;
    default:
      if (url.pathname.endsWith("/cancel")) {
        operations.at(-1).status = "cancelled";
        response = { operation: operations.at(-1) };
      } else {
        status = 404;
        response = { error: "UI fixture does not submit transactions." };
      }
  }
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(response),
  });
});
async function capture(name) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    `${name}: viewport overflow`,
  );
  await page.screenshot({ path: `${artifacts}/${name}.png`, fullPage: true });
}
try {
  await page.goto(process.env.TEMPLATE_URL || "http://localhost:5180");
  await page.getByRole("button", { name: "Withdraw", exact: true }).waitFor();
  await capture("wallet-desktop-fixture");
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByLabel("Destination address").fill(destination);
  await page.getByRole("textbox", { name: "Amount" }).fill("13");
  await page.getByRole("button", { name: "Review withdrawal" }).click();
  await page.getByRole("dialog").getByRole("alert").waitFor();
  await page.getByRole("textbox", { name: "Amount" }).fill("1.5");
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.getByRole("button", { name: "Review withdrawal" }).click();
  await page.getByRole("button", { name: "Confirm transaction" }).waitFor();
  await capture("withdraw-review-fixture");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByLabel("Contract address").fill(asset);
  await page
    .getByRole("textbox", { name: "Function", exact: true })
    .fill("balance");
  await page
    .getByRole("button", { name: "+ Add argument", exact: true })
    .click();
  await page.getByLabel("Argument 1 value").fill(account);
  await page
    .getByRole("button", { name: "Read contract", exact: true })
    .click();
  await page.getByRole("heading", { name: "Contract response" }).waitFor();
  await capture("contract-desktop-fixture");
  await page.getByRole("button", { name: "Make a transaction" }).click();
  await page
    .getByRole("button", { name: "Review transaction", exact: true })
    .click();
  await page.getByRole("button", { name: "Confirm transaction" }).waitFor();
  assert.ok((await page.getByRole("dialog").innerText()).includes(account));
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await capture(`contract-${width}-fixture`);
    await page.getByRole("button", { name: "Wallet", exact: true }).click();
    await capture(`wallet-${width}-fixture`);
    assert.ok(
      await page
        .locator(".contract-callout div")
        .evaluate((el) => el.getBoundingClientRect().width > 170),
      "Mobile callout text must not collapse into narrow columns",
    );
    await page.getByRole("button", { name: "Deposit", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await capture(`deposit-${width}-fixture`);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await capture(`activity-${width}-fixture`);
    await page.getByRole("button", { name: "Contracts", exact: true }).click();
  }
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("button", { name: "Create wallet", exact: false })
    .waitFor();
  await capture("welcome-mobile");
  assert.deepEqual(errors, []);
  console.log(
    "Browser fixture checks passed: desktop, 390px, 320px, withdraw validation/review, contract read/write review, deposits, activity and sign-out. No live wallet actions.",
  );
} finally {
  await browser.close();
}
