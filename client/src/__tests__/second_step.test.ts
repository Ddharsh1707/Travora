import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { cleanCode, decideSecondStep, formatSecret, qrImageSrc } from "../lib/data/secondStep.ts";

describe("Second sign-in step", () => {
  test("only Director / Travel Desk who have not done it yet are asked", () => {
    assert.deepEqual(decideSecondStep(null, []), { kind: "none" });
    assert.deepEqual(decideSecondStep({ required: false, done: false }, []), { kind: "none" });
    assert.deepEqual(decideSecondStep({ required: true, done: true }, ["f1"]), { kind: "none" });
  });
  test("asks for the code when an authenticator app is set up, else shows the set-up", () => {
    assert.deepEqual(decideSecondStep({ required: true, done: false }, ["f1", "f2"]), { kind: "verify", factorId: "f1" });
    assert.deepEqual(decideSecondStep({ required: true, done: false }, []), { kind: "enroll" });
  });
  test("codes: six digits, spaces allowed", () => {
    assert.deepEqual(cleanCode("123 456"), { code: "123456" });
    assert.deepEqual(cleanCode(" 654321 "), { code: "654321" });
    for (const bad of ["", "12345", "1234567", "12a456", "------"]) assert.ok("error" in cleanCode(bad), bad);
  });
  test("set-up key is grouped in fours", () => {
    assert.equal(formatSecret("ABCDEFGHIJKLMNOP"), "ABCD EFGH IJKL MNOP");
    assert.equal(formatSecret("ABCD EFGH IJ"), "ABCD EFGH IJ");
  });
  test("QR code becomes a safe image address", () => {
    assert.equal(qrImageSrc("data:image/svg+xml;utf-8,<svg></svg>"), "data:image/svg+xml;utf-8,<svg></svg>");
    assert.ok(qrImageSrc("<svg xmlns='http://www.w3.org/2000/svg'></svg>").startsWith("data:image/svg+xml;utf8,%3Csvg"));
    assert.equal(qrImageSrc("javascript:alert(1)"), "");
  });
});
