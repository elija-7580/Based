// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Read only. Keep user, group and account identifiers out of public CI logs.
import { sign } from "node:crypto";

const { APPLE_API_KEY: kid, APPLE_API_ISSUER: iss, APPLE_API_KEY_P8: key, BASED_IOS_BUILD: version } = process.env;
if (!kid || !iss || !key || !/^\d{1,4}(?:\.\d{1,2}){0,3}$/.test(version ?? "")) {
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
const [candidates, groups] = await Promise.all([
  read("builds", { "filter[app]": apps[0].id, "filter[version]": version }),
  read("apps/" + apps[0].id + "/betaGroups", { limit: "200" }),
]);
const group = groups.find(({ attributes: g }) => g.isInternalGroup && g.name === "Intern");
console.log("Internal group", Boolean(group), "automatic", group?.attributes.hasAccessToAllBuilds,
  "Apple silicon", group?.attributes.iosBuildsAvailableForAppleSiliconMac);
// Apple can expose an upload, including processing errors, before a build exists.
const builds = [];
for (const build of candidates) {
  const release = await read("builds/" + build.id + "/preReleaseVersion");
  if (release.attributes.platform === "IOS" && build.attributes.version === version) builds.push(build);
}
if (builds.length !== 1) {
  const uploads = await read("apps/" + apps[0].id + "/buildUploads", { limit: "200" });
  const matches = uploads.filter(({ attributes: a }) => a.platform === "IOS" && a.cfBundleVersion === version);
  for (const { attributes: { state } } of matches) {
    console.log("Upload", version, state?.state);
    for (const error of state?.errors ?? []) {
      const message = String(error.description ?? error.message ?? error.detail ?? "")
        .replace(/[\w.+-]+@[\w.-]+|[A-Z0-9]{10,}|[0-9a-f-]{32,}/g, "[redacted]")
        .replace(/[\r\n]/g, " ").slice(0, 500);
      console.log("Validation", error.code, message);
    }
  }
  console.log("Matching iOS uploads", matches.length, "matching iOS builds", builds.length);
  throw new Error("Expected one matching iOS build.");
}
const { id, attributes } = builds[0];
console.log("Build", version, "processing", attributes.processingState, "expired", attributes.expired);
const detail = await read("builds/" + id + "/buildBetaDetail");
console.log("Internal testing", detail.attributes.internalBuildState);
if (!group || attributes.expired || attributes.processingState !== "VALID" ||
    detail.attributes.internalBuildState !== "IN_BETA_TESTING") process.exitCode = 1;
