import { describe, expect, test } from "vitest";
import { connectAppearance } from "@/lib/connect/connectAppearance";

describe("registered Connect appearance", () => {
  test.each([
    ["pontix_chrome", "chrome_extension", "pontix"],
    ["pontix_chrome_reader_test", "chrome_extension", "pontix"],
    ["audiofilms_server", "server_web_app", "audiofilms"],
    ["audiofilms_web", "server_web_app", "audiofilms"],
    ["audiofilms_chrome", "chrome_extension", undefined],
    ["audiofilms_web", "chrome_extension", undefined],
    ["pontix_chrome", "server_web_app", undefined],
    ["custom_client", "server_web_app", undefined],
  ])("selects the appearance for %s (%s)", (client, type, appearance) => {
    expect(connectAppearance(client, type)).toBe(appearance);
  });
});
