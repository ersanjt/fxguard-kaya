"""Sign CI candidates with the pinned, persistent key. No credential output."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


def run(args, check=True):
    result = subprocess.run([str(a) for a in args], capture_output=True, text=True)
    if check and result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} failed (exit {result.returncode})")
    return result


def inspect_package(aapt, apk):
    text = run([aapt, "dump", "badging", apk]).stdout
    match = re.search(r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", text)
    if not match:
        raise RuntimeError("APK package/version metadata unavailable")
    return {"applicationId": match[1], "versionCode": int(match[2]), "versionName": match[3]}


def validate_package(info, identity):
    if info["applicationId"] != identity["applicationId"]:
        raise RuntimeError("Unexpected application identity; legacy APK must not be replaced")
    if info["versionCode"] < identity["minimumVersionCode"]:
        raise RuntimeError("APK version is below the supported release floor")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--metadata", required=True, type=Path)
    args = parser.parse_args()
    identity = json.loads((Path(__file__).resolve().parents[1] / "release-identity.json").read_text())
    sdk = Path(os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])
    build_tools = sorted((sdk / "build-tools").iterdir(), key=lambda p: tuple(int(n) for n in re.findall(r"\d+", p.name)))[-1]
    aapt = build_tools / ("aapt.exe" if os.name == "nt" else "aapt")
    signer = build_tools / ("apksigner.bat" if os.name == "nt" else "apksigner")
    keytool = Path(os.environ["JAVA_HOME"]) / "bin" / ("keytool.exe" if os.name == "nt" else "keytool")
    keystore = Path(os.environ["KAYA_ANDROID_KEYSTORE"])
    if not os.environ.get("KAYA_ANDROID_STORE_PASSWORD"):
        raise RuntimeError("Persistent signing password is required")
    if args.input.resolve() == args.output.resolve() or args.output.exists() or args.metadata.exists():
        raise RuntimeError("Use fresh output paths; existing releases must not be overwritten")
    info = inspect_package(aapt, args.input)
    validate_package(info, identity)
    if run([signer, "verify", args.input], check=False).returncode == 0:
        raise RuntimeError("Expected an unsigned CI candidate")
    certificate = subprocess.run([str(keytool), "-exportcert", "-keystore", str(keystore),
        "-storepass:env", "KAYA_ANDROID_STORE_PASSWORD", "-alias", identity["keyAlias"]], capture_output=True)
    if certificate.returncode or hashlib.sha256(certificate.stdout).hexdigest() != identity["signerSha256"]:
        raise RuntimeError("Keystore does not match the pinned release certificate")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    run([signer, "sign", "--ks", keystore, "--ks-key-alias", identity["keyAlias"],
        "--ks-pass", "env:KAYA_ANDROID_STORE_PASSWORD", "--key-pass", "env:KAYA_ANDROID_STORE_PASSWORD",
        "--out", args.output, args.input])
    verification = run([signer, "verify", "--print-certs", args.output]).stdout
    digests = re.findall(r"certificate SHA-256 digest: ([0-9a-fA-F]+)", verification)
    if digests != [identity["signerSha256"]] or inspect_package(aapt, args.output) != info:
        raise RuntimeError("Signed APK identity verification failed; do not publish")
    info.update(signerSha256=identity["signerSha256"], sha256=hashlib.sha256(args.output.read_bytes()).hexdigest(),
        signed=True, migrationMode="parallel-install", legacyApplicationId=identity["legacyApplicationId"])
    args.metadata.write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(info))


if __name__ == "__main__":
    main()
