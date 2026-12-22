"""CI only: run the same local GoTrue image with Phone + signed Hook enabled.

CLI 3.1 disables phone when no commercial SMS provider is configured, even with
Send SMS Hook. Keep its managed container untouched; this isolated Auth instance
shares the disposable DB/JWT configuration and has NO external SMS provider.
Never run against a remote Docker daemon or a deployed database.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from urllib.parse import urlparse


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("DOCKER_HOST", "").startswith(("tcp:", "ssh:")):
    raise SystemExit("Phone Auth harness is restricted to isolated GitHub Actions")
record = json.loads(docker("inspect", sys.argv[1]))[0]
if not record["Name"].startswith("/supabase_auth_") or "supabase/gotrue" not in record["Config"]["Image"]:
    raise SystemExit("Expected a disposable CLI-managed GoTrue container")
values = dict(value.split("=", 1) for value in record["Config"]["Env"])
db_host = urlparse(values.get("GOTRUE_DB_DATABASE_URL", "")).hostname or ""
if not db_host.startswith("supabase_db_"):
    raise SystemExit("Auth DB must be the isolated local Supabase container")
networks = list(record["NetworkSettings"]["Networks"])
if len(networks) != 1 or not networks[0].startswith("supabase_network_"):
    raise SystemExit("Unexpected Auth container network")
values.update({
    "GOTRUE_EXTERNAL_PHONE_ENABLED": "true",
    "GOTRUE_HOOK_SEND_SMS_ENABLED": "true",
    "GOTRUE_HOOK_SEND_SMS_URI": "http://host.docker.internal:4173/api/auth/send-sms",
    "GOTRUE_HOOK_SEND_SMS_SECRETS": os.environ["SUPABASE_SEND_SMS_HOOK_SECRET"],
    "GOTRUE_SMS_PROVIDER": "",
    "GOTRUE_SMS_AUTOCONFIRM": "false",
    "GOTRUE_SMS_OTP_EXP": "180",
    "GOTRUE_SMS_MAX_FREQUENCY": "1m",
})
# Do not print the inherited DB/JWT credentials. The file is private and ephemeral.
with tempfile.NamedTemporaryFile(mode="w", prefix="qitaa-ci-auth-", delete=True) as env_file:
    for key, value in values.items():
        if "\n" in value:
            raise SystemExit("Unsupported multiline local Auth environment")
        env_file.write(f"{key}={value}\n")
    env_file.flush()
    args = ["run", "-d", "--name", "qitaa_phone_auth_test", "--network", networks[0],
            "--env-file", env_file.name, "-p", "127.0.0.1:54330:9999"]
    extra_hosts = record["HostConfig"].get("ExtraHosts") or []
    for host in extra_hosts:
        args.extend(["--add-host", host])
    if not any(host.startswith("host.docker.internal:") for host in extra_hosts):
        args.extend(["--add-host", "host.docker.internal:host-gateway"])
    args.append(record["Config"]["Image"])
    docker(*args)
for _ in range(60):
    try:
        with urllib.request.urlopen("http://127.0.0.1:54330/health", timeout=1) as response:
            if response.status == 200:
                print("PASS isolated native Auth has Phone and signed SMS Hook enabled; no external SMS provider")
                break
    except Exception:
        time.sleep(0.5)
else:
    raise SystemExit("Isolated native Phone Auth did not become healthy")
