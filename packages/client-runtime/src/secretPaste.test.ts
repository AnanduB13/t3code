import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";
import { detectSecretPaste, variableNameError } from "./secretPaste.ts";

describe("secret paste", () => {
  it("replaces repeated credentials in prose, keeping selection content and whitespace", () => {
    const token = "sk-or-v1-" + "abc123".repeat(7);
    const paste = detectSecretPaste("Use " + token + " and " + token + ".\n")!;
    expect(paste.entries.map((entry) => entry.name)).toEqual(["OPENROUTER_API_KEY"]);
    expect(JSON.stringify(paste)).not.toContain(token);
    expect(paste.references(["ROUTER_KEY"])).toBe("Use $ROUTER_KEY and $ROUTER_KEY.\n");
  });

  it("redacts unlabelled copies of assigned values too", () => {
    const paste = detectSecretPaste("Use test-value-123\nAWS_SECRET_ACCESS_KEY=test-value-123")!;
    expect(paste.entries.map((entry) => entry.name)).toEqual(["AWS_SECRET_ACCESS_KEY"]);
    expect(paste.references(["AWS_SECRET_ACCESS_KEY"])).toBe(
      "Use $AWS_SECRET_ACCESS_KEY\nAWS_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY",
    );
  });

  it("handles quoted assignments, private keys and multiple secrets before folding", () => {
    const paste = detectSecretPaste(
      'export DB_PASSWORD="two words"\nSERVICE_TOKEN=example-credential\n' +
        "-----BEGIN RSA PRIVATE KEY-----\n" +
        "X".repeat(33000) +
        "\n-----END RSA PRIVATE KEY-----",
    )!;
    expect(paste.entries.map((entry) => entry.name)).toEqual([
      "DB_PASSWORD",
      "SERVICE_TOKEN",
      "PRIVATE_KEY",
    ]);
    expect(paste.references(["DB_PASSWORD", "SERVICE_TOKEN", "PRIVATE_KEY"])).toBe(
      'export DB_PASSWORD="$DB_PASSWORD"\nSERVICE_TOKEN=$SERVICE_TOKEN\n$PRIVATE_KEY',
    );
  });

  it.each([
    ["Authorization: Bearer test-token-example", "ACCESS_TOKEN"],
    ["APP_TOKEN: Bearer test-token-example", "APP_TOKEN"],
    ["postgres://user:pw@host/db", "DATABASE_URL"],
    ["ghp_abcdef1234567890", "GITHUB_TOKEN"],
    ["API key: example-credential", "API_KEY"],
    ["APP_PASSWORD=$abc!234", "APP_PASSWORD"],
    ["gsk_abcdef1234567890", "GROQ_API_KEY"],
    ["sk-ant-api03-abcdef1234567890", "ANTHROPIC_API_KEY"],
    ["AbcDefGhIjklMnoPqrstUVwxYz12345678", "API_KEY"],
  ])("suggests a name for %s", (text, name) => {
    expect(detectSecretPaste(text)?.entries[0]?.name).toBe(name);
  });

  it.each([
    "normal text",
    "DB_PASSWORD=$DB_PASSWORD",
    "api_key: process.env.API_KEY",
    "a".repeat(50000),
    "const token = null;",
  ])("leaves ordinary text and references alone", (text) => {
    expect(detectSecretPaste(text)).toBeNull();
  });

  it("corrects every occurrence without re-detecting or disclosing the replacement", () => {
    const source = "APP_TOKEN=first-example and first-example\nDB_PASSWORD=second-example";
    const paste = detectSecretPaste(source)!;
    expect(paste.plainText()).toBe(source);
    const edited = paste.withValue(0, Redacted.make("changed!"));
    expect(edited.plainText()).toBe("APP_TOKEN=changed! and changed!\nDB_PASSWORD=second-example");
    expect(edited.references(["APP_TOKEN", "DB_PASSWORD"])).toBe(
      "APP_TOKEN=$APP_TOKEN and $APP_TOKEN\nDB_PASSWORD=$DB_PASSWORD",
    );
    expect(JSON.stringify(edited)).not.toContain("changed!");
    expect(edited.entries[0]?.mask).toBe("••••••••");
    expect(edited.withValue(0, Redacted.make("abc-long-example-1234")).entries[0]?.mask).toBe(
      "abc••••••••1234",
    );
  });

  it("rejects collisions and process controls", () => {
    expect(variableNameError(["FOO_KEY", "FOO_KEY"])).toBeTruthy();
    expect(variableNameError(["NODE_OPTIONS"])).toBeTruthy();
    expect(variableNameError(["T3_MCP_BEARER_TOKEN"])).toBeTruthy();
    expect(variableNameError(["FOO_KEY", "EXAMPLE_TOKEN"])).toBeNull();
  });
});
