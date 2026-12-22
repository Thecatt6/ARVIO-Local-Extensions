import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { generatePublisher, stampScript, signRelease } from "./publish-update.mjs";

test("publisher stamps and signs a release verifiable by the Android protocol", () => {
    const keys = generatePublisher();
    const stamped = stampScript("module.exports.getStreams = async () => [];", "test.addon", 2,
        "https://updates.example/feed.json", keys.publicHex);
    const release = signRelease(Buffer.from(stamped), "test.addon", 2, "js",
        "https://updates.example/provider.js", keys.privatePem);
    const message = ["ARVIO-LOCAL-UPDATE-V1", release.id, String(release.version), release.format,
        release.packageUrl, release.sha256].join("\n");
    const publicKey = createPublicKey({key:Buffer.from(keys.publicHex,"hex"),type:"spki",format:"der"});
    assert.equal(verify("sha256", Buffer.from(message), publicKey, Buffer.from(release.signature,"hex")), true);
    assert.equal(verify("sha256", Buffer.from(message+"x"), publicKey, Buffer.from(release.signature,"hex")), false);
});
test("reject incorrect identity and foreign origin during publishing", () => {
    const keys = generatePublisher();
    const stamped = Buffer.from(stampScript("code", "test.addon", 2, "https://updates.example/feed.json", keys.publicHex));
    assert.throws(() => signRelease(stamped, "test.addon", 3, "js", "https://updates.example/provider.js", keys.privatePem));
    assert.throws(() => signRelease(stamped, "test.addon", 2, "js", "https://other.example/provider.js", keys.privatePem));
    assert.throws(() => stampScript("code", "test.addon", 1, "http://updates.example/feed.json", keys.publicHex));
});
