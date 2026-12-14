# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""Kurzlebiges Apple-Distribution-Zertifikat und App-Store-Profil für einen CI-Lauf (mobile.yml, TestFlight).

Warum nicht „Cloud signing“ von Xcode: Der Name im Zertifikat enthält ein „Á“. Beim Signieren in der Cloud landet
er zerlegt (NFD, „A“ + Akzent) im designated requirement, das Zertifikat selbst trägt ihn zusammengesetzt; codesign
meldet „does not satisfy its designated Requirement“ und App Store Connect „Invalid Signature“ (Läufe vom 13.12.2026).
Lokal mit codesign signiert stimmt beides überein.

  setup   legt Schlüssel, Zertifikat und Profil an, importiert sie in einen eigenen Schlüsselbund und schreibt
          IOS_SIGN_IDENTITY, IOS_PROFILE_PATH, IOS_CERT_ID, IOS_PROFILE_ID und IOS_KEYCHAIN nach $GITHUB_ENV.
  cleanup widerruft das Zertifikat und löscht das Profil wieder (Bauten in TestFlight bleiben gültig).

Braucht APPLE_API_KEY, APPLE_API_ISSUER, APPLE_API_KEY_PATH (Schlüssel mit Rolle Admin) und BUNDLE_ID.
"""

import base64
import hashlib
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

API = "https://api.appstoreconnect.apple.com/v1"


def token() -> str:
    with open(os.environ["APPLE_API_KEY_PATH"], "rb") as f:
        key = f.read()
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["APPLE_API_ISSUER"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
        key,
        algorithm="ES256",
        headers={"kid": os.environ["APPLE_API_KEY"], "typ": "JWT"},
    )


def call(method: str, path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        API + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token()}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req) as res:
            raw = res.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"App Store Connect {method} {path}: {e.code} {e.read().decode(errors='replace')}")


def run(*args: str) -> None:
    subprocess.run(args, check=True)


def put_env(**values: str) -> None:
    with open(os.environ["GITHUB_ENV"], "a") as f:
        for k, v in values.items():
            f.write(f"{k}={v}\n")


def setup() -> None:
    bundle_id = os.environ["BUNDLE_ID"]
    run_id = os.environ.get("GITHUB_RUN_ID", str(int(time.time())))
    temp = os.environ.get("RUNNER_TEMP", "/tmp")

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    csr = (
        x509.CertificateSigningRequestBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Based CI {run_id}")]))
        .sign(key, hashes.SHA256())
    )
    cert_res = call(
        "POST",
        "/certificates",
        {
            "data": {
                "type": "certificates",
                "attributes": {
                    "certificateType": "DISTRIBUTION",
                    "csrContent": csr.public_bytes(serialization.Encoding.PEM).decode(),
                },
            }
        },
    )["data"]
    cert_id = cert_res["id"]
    put_env(IOS_CERT_ID=cert_id)
    cert_der = base64.b64decode(cert_res["attributes"]["certificateContent"])
    cert = x509.load_der_x509_certificate(cert_der)

    bundles = call("GET", f"/bundleIds?filter[identifier]={bundle_id}&limit=200")["data"]
    bundle = next((b for b in bundles if b["attributes"]["identifier"] == bundle_id), None)
    if bundle is None:
        sys.exit(f"Kennung {bundle_id} ist in App Store Connect nicht registriert.")

    profile_res = call(
        "POST",
        "/profiles",
        {
            "data": {
                "type": "profiles",
                "attributes": {"name": f"Based CI {run_id}", "profileType": "IOS_APP_STORE"},
                "relationships": {
                    "bundleId": {"data": {"type": "bundleIds", "id": bundle["id"]}},
                    "certificates": {"data": [{"type": "certificates", "id": cert_id}]},
                },
            }
        },
    )["data"]
    put_env(IOS_PROFILE_ID=profile_res["id"])
    profile_path = os.path.join(temp, "based-appstore.mobileprovision")
    with open(profile_path, "wb") as f:
        f.write(base64.b64decode(profile_res["attributes"]["profileContent"]))

    # Schlüsselbund nur für diesen Lauf; PKCS#12 im alten Format, das der macOS-Schlüsselbund lesen kann.
    password = secrets.token_hex(16)
    p12 = pkcs12.serialize_key_and_certificates(
        b"based-ci",
        key,
        cert,
        None,
        serialization.PrivateFormat.PKCS12.encryption_builder()
        .kdf_rounds(50000)
        .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC)
        .hmac_hash(hashes.SHA1())
        .build(password.encode()),
    )
    p12_path = os.path.join(temp, "based-dist.p12")
    with open(p12_path, "wb") as f:
        f.write(p12)
    keychain = os.path.join(temp, "based-signing.keychain-db")
    run("security", "create-keychain", "-p", password, keychain)
    run("security", "set-keychain-settings", "-lut", "3600", keychain)
    run("security", "unlock-keychain", "-p", password, keychain)
    run("security", "import", p12_path, "-k", keychain, "-P", password, "-T", "/usr/bin/codesign")
    run("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", password, keychain)
    existing = subprocess.run(
        ["security", "list-keychains", "-d", "user"], check=True, capture_output=True, text=True
    ).stdout.split()
    run("security", "list-keychains", "-d", "user", "-s", keychain, *[k.strip('"') for k in existing])
    os.remove(p12_path)

    # Signieren über den SHA-1 des Zertifikats, nicht über den Namen (der hat das „Á“).
    put_env(
        IOS_SIGN_IDENTITY=hashlib.sha1(cert_der).hexdigest().upper(),
        IOS_PROFILE_PATH=profile_path,
        IOS_KEYCHAIN=keychain,
    )
    print(f"Zertifikat {cert_id} und Profil {profile_res['id']} angelegt.")


def cleanup() -> None:
    # Jeder Schritt für sich: scheitert einer, laufen die anderen trotzdem.
    for name, var, path in (("Profil", "IOS_PROFILE_ID", "/profiles/"), ("Zertifikat", "IOS_CERT_ID", "/certificates/")):
        if ident := os.environ.get(var):
            try:
                call("DELETE", path + ident)
                print(f"{name} {ident} entfernt.")
            except SystemExit as e:
                print(e, file=sys.stderr)
    if kc := os.environ.get("IOS_KEYCHAIN"):
        subprocess.run(["security", "delete-keychain", kc], check=False)


if __name__ == "__main__":
    {"setup": setup, "cleanup": cleanup}[sys.argv[1]]()
