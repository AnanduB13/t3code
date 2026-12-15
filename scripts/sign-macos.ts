import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

export default async function sign(options: SignOptions): Promise<void> {
  const localIdentity = process.env.T3CODE_MAC_LOCAL_SIGN_IDENTITY?.trim();
  if (options.type === "development" && !localIdentity) {
    throw new Error("Local macOS signing requires T3CODE_MAC_LOCAL_SIGN_IDENTITY.");
  }
  await signApplication({
    ...options,
    ...(options.type === "development" && localIdentity
      ? {
          identity: localIdentity,
          identityValidation: false,
          preAutoEntitlements: false,
          timestamp: "none",
        }
      : {}),
    batchCodesignCalls: true,
  });
}
