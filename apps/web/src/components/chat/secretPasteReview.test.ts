import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";
import { plainKeyText, replacePendingKey, splitSecretPaste } from "./secretPasteReview";

let id = 0;
const split = (text: string) => splitSecretPaste(text, () => String(++id))!;

describe("pasted key chips", () => {
  it("keeps ordinary lines in the draft and puts each key in its own chip", () => {
    const source =
      'Set up the app\nAPI_KEY="first-example"\nNODE_ENV=development\nDB_PASSWORD=second-example';
    const { text, keys } = split(source);
    expect(text).toBe("Set up the app\nNODE_ENV=development\n");
    expect(keys.map((key) => key.name)).toEqual(["API_KEY", "DB_PASSWORD"]);
    expect(JSON.stringify(keys)).not.toContain("first-example");
    expect(plainKeyText({ ...keys[0]!, value: Redacted.make("edited") })).toBe('API_KEY="edited"');
    expect(plainKeyText(keys[1]!)).toBe("DB_PASSWORD=second-example");
  });

  it("removes repeated values from prose without removing unrelated text", () => {
    const { text, keys } = split("Use first-example here.\nAPP_TOKEN=first-example");
    expect(text).toBe("Use  here.\n");
    expect(keys).toHaveLength(1);
  });

  it("keeps multiline keys and quoted assignments out of a Windows-style draft", () => {
    const pem = "-----BEGIN PRIVATE KEY-----\r\ndemo\r\n-----END PRIVATE KEY-----";
    const { keys, text } = split("export APP_TOKEN='demo-key'\r\n" + pem + "\r\nRun this");
    expect(text).toBe("Run this");
    expect(keys.map(plainKeyText)).toEqual(["export APP_TOKEN='demo-key'", pem]);
  });

  it("replaces only the chosen pending duplicate and keeps separate pastes in order", () => {
    const first = split("APP_TOKEN=first-example\nDB_PASSWORD=sample");
    const second = split("APP_TOKEN=second-example");
    const keys = replacePendingKey([...first.keys, ...second.keys], second.keys[0]!);
    expect(keys.map(plainKeyText)).toEqual(["DB_PASSWORD=sample", "APP_TOKEN=second-example"]);
  });
});
