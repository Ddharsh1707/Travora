#!/usr/bin/env node
// Creates the Web Push (VAPID) key pair for Trapple notifications.
// Run once:   node scripts/generate-vapid-keys.mjs
// It prints two values; nothing is written to disk. See docs/NOTIFICATIONS.md.
//   VAPID_KEYS_JSON       -> GitHub secret (private: never commit, never put in a VITE_ variable)
//   VITE_VAPID_PUBLIC_KEY -> AWS Amplify environment variable (public: safe in the website)
import { webcrypto } from "node:crypto";

const { subtle } = webcrypto;
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

const clean = ({ kty, crv, x, y, d }) => (d ? { kty, crv, x, y, d } : { kty, crv, x, y });
const publicKey = clean(await subtle.exportKey("jwk", pair.publicKey));
const privateKey = clean(await subtle.exportKey("jwk", pair.privateKey));
const raw = Buffer.from(await subtle.exportKey("raw", pair.publicKey)).toString("base64url");

console.log("VAPID_KEYS_JSON (GitHub secret, keep private):");
console.log(JSON.stringify({ publicKey, privateKey }));
console.log("");
console.log("VITE_VAPID_PUBLIC_KEY (Amplify environment variable, public):");
console.log(raw);
