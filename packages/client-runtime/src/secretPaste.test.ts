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

  it("reviews standalone tokens alongside known keys without consuming assignment names", () => {
    const token = "AbcDefGhIjklMnoPqrstUVwxYz12345678";
    const source = `  ${token}  \r\nghp_abcdef1234567890\n${token}9==\nSERVICE_KEY=${token}`;
    const paste = detectSecretPaste(source)!;
    expect(paste.entries.map((entry) => entry.name)).toEqual([
      "SERVICE_KEY",
      "GITHUB_TOKEN",
      "API_KEY",
    ]);
    expect(paste.references(["SERVICE_KEY", "GITHUB_TOKEN", "OTHER_KEY"])).toBe(
      "  $SERVICE_KEY  \r\n$GITHUB_TOKEN\n$OTHER_KEY\nSERVICE_KEY=$SERVICE_KEY",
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

  it("rejects collisions and process controls", () => {
    expect(variableNameError(["FOO_KEY", "FOO_KEY"])).toBeTruthy();
    expect(variableNameError(["NODE_OPTIONS"])).toBeTruthy();
    expect(variableNameError(["T3_MCP_BEARER_TOKEN"])).toBeTruthy();
    expect(variableNameError(["FOO_KEY", "EXAMPLE_TOKEN"])).toBeNull();
  });
});
