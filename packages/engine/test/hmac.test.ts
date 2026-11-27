import { createHash, createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hmacSha256, sha256, signWebhook, toHex, verifyWebhook } from "../src/hmac.js";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("sha256", () => {
  it("matches the published vectors", () => {
    expect(toHex(sha256(bytes("")))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(toHex(sha256(bytes("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(toHex(sha256(bytes("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")))).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("matches node:crypto for any input", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (text) => {
        expect(toHex(sha256(bytes(text)))).toBe(createHash("sha256").update(text).digest("hex"));
      }),
    );
  });
});

describe("hmacSha256", () => {
  it("matches RFC 4231 test case 2", () => {
    expect(hmacSha256("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("matches node:crypto, including keys longer than a block", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 150 }), fc.string({ maxLength: 200 }), (key, message) => {
        expect(hmacSha256(key, message)).toBe(
          createHmac("sha256", key).update(message).digest("hex"),
        );
      }),
    );
  });
});

describe("webhook signatures", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ eventId: "e1", type: "deal.updated", dealId: "D-1001" });

  it("accepts a genuine, fresh signature", () => {
    expect(verifyWebhook(secret, signWebhook(secret, 1_000, body), body, 2_000, 60_000)).toBe("ok");
  });

  it("refuses a changed body, a wrong secret, an old timestamp or no header", () => {
    const header = signWebhook(secret, 1_000, body);
    expect(verifyWebhook(secret, header, body.replace("D-1001", "D-1002"), 2_000, 60_000)).toBe(
      "mismatch",
    );
    expect(verifyWebhook("whsec_other", header, body, 2_000, 60_000)).toBe("mismatch");
    expect(verifyWebhook(secret, header, body, 1_000 + 120_000, 60_000)).toBe("expired");
    expect(verifyWebhook(secret, undefined, body, 2_000, 60_000)).toBe("missing");
    expect(verifyWebhook(secret, "nonsense", body, 2_000, 60_000)).toBe("malformed");
  });
});
