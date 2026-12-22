import { describe, expect, it } from "vite-plus/test";
import { detectComposerSecrets, detectSecretPaste, variableNameError } from "./secretPaste.ts";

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

describe("keys pasted into a message box", () => {
  const split = (text: string) => detectComposerSecrets(text)!;
  const plain = (text: string) => split(text).secrets.map((secret) => secret.text);

  it("keeps ordinary lines in the draft and gives each key its own entry", () => {
    const { text, secrets } = split(
      'Set up the app\nAPI_KEY="first-example"\nNODE_ENV=development\nDB_PASSWORD=second-example',
    );
    expect(text).toBe("Set up the app\nNODE_ENV=development\n");
    expect(secrets).toEqual([
      { name: "API_KEY", value: "first-example", text: 'API_KEY="first-example"' },
      { name: "DB_PASSWORD", value: "second-example", text: "DB_PASSWORD=second-example" },
    ]);
  });

  it("removes repeated values from prose without removing unrelated text", () => {
    const { text, secrets } = split("Use first-example here.\nAPP_TOKEN=first-example");
    expect(text).toBe("Use  here.\n");
    expect(secrets).toHaveLength(1);
  });

  it("keeps multiline keys and quoted assignments out of a Windows-style draft", () => {
    const pem = "-----BEGIN PRIVATE KEY-----\r\ndemo\r\n-----END PRIVATE KEY-----";
    const paste = "export APP_TOKEN='demo-key'\r\n" + pem + "\r\nRun this";
    expect(split(paste).text).toBe("Run this");
    expect(plain(paste)).toEqual(["export APP_TOKEN='demo-key'", pem]);
  });

  it("names a known key by its format and counts a copy of it in the prose once", () => {
    const key = "ghp_" + "aB3dEF7h".repeat(5).slice(0, 36);
    const { text, secrets } = split(`Try ${key} first\n${key}\nDB_PASSWORD=second-example`);
    expect(text).toBe("Try  first\n");
    expect(secrets.map((secret) => secret.name)).toEqual(["GITHUB_TOKEN", "DB_PASSWORD"]);
  });

  it("leaves ordinary text alone", () => {
    expect(detectComposerSecrets("normal text")).toBeNull();
  });
});
