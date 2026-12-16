// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Read only. Keep user, group and account identifiers out of public CI logs.
import { sign } from "node:crypto";

const { APPLE_API_KEY: kid, APPLE_API_ISSUER: iss, APPLE_API_KEY_P8: key, BASED_IOS_BUILD: version } = process.env;
if (!kid || !iss || !key || !/^\d{1,4}(?:\.\d{1,2}){0,2}$/.test(version ?? "")) {
  throw new Error("Missing App Store Connect credentials or invalid build number.");
}
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const iat = Math.floor(Date.now() / 1000);
const payload = encode({ alg: "ES256", kid, typ: "JWT" }) + "." +
  encode({ iss, iat, exp: iat + 180, aud: "appstoreconnect-v1" });
const signature = sign("sha256", Buffer.from(payload), { key, dsaEncoding: "ieee-p1363" });
const authorization = "Bearer " + payload + "." + signature.toString("base64url");

async function read(path, params = {}) {
  const url = new URL("https://api.appstoreconnect.apple.com/v1/" + path);
  url.search = new URLSearchParams(params).toString();
  const res = await fetch(url, { headers: { authorization }, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("App Store Connect returned HTTP " + res.status + " for " + path.split("/")[0]);
  return (await res.json()).data;
}

const apps = await read("apps", { "filter[bundleId]": "com.friedrich-ulrich.based.next" });
if (apps.length !== 1) throw new Error("Expected one Based app.");
const [builds, groups] = await Promise.all([
  read("builds", { "filter[app]": apps[0].id, "filter[version]": version, "filter[preReleaseVersion.platform]": "IOS" }),
  read("apps/" + apps[0].id + "/betaGroups", { limit: "200" }),
]);
const group = groups.find(({ attributes: g }) => g.isInternalGroup && g.name === "Intern");
console.log("Internal group", Boolean(group), "automatic", group?.attributes.hasAccessToAllBuilds,
  "Apple silicon", group?.attributes.iosBuildsAvailableForAppleSiliconMac);
if (builds.length !== 1) throw new Error("Expected one matching iOS build.");
const { id, attributes } = builds[0];
console.log("Build", version, "processing", attributes.processingState, "expired", attributes.expired);
const detail = await read("builds/" + id + "/buildBetaDetail");
console.log("Internal testing", detail.attributes.internalBuildState);
if (!group || attributes.expired || attributes.processingState !== "VALID" ||
    detail.attributes.internalBuildState !== "IN_BETA_TESTING") process.exitCode = 1;
