"""Builds the signed update.pkg that installed copies of Shotlink look at.

Raise "version" in shotlink/plugin.json, run this, then commit and push.
The private key is not in this repository: ~/.shotlink/signing-key.pem
"""
import json, pathlib, sys
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent / "shotlink")
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else pathlib.Path(__file__).parent / "update.pkg")
files = {f: (root / f).read_bytes().decode("utf-8") for f in ("backend/main.lua", ".millennium/Dist/index.js", "plugin.json")}
version = json.loads(files["plugin.json"])["version"]
payload = json.dumps({"id": "shotlink", "version": version, "files": files}, ensure_ascii=False)
key = serialization.load_pem_private_key((pathlib.Path.home() / ".shotlink/signing-key.pem").read_bytes(), None)
signature = key.sign(payload.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256()).hex()
out.write_bytes(f"{signature}\n{payload}".encode("utf-8"))
print(f"{out}: {version}")
