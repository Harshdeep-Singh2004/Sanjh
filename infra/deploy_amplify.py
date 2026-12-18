"""Deploy frontend/dist directly to AWS Amplify Hosting over HTTPS using boto3."""

from __future__ import annotations

import io
import time
import urllib.request
import zipfile
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

REPO_ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = REPO_ROOT / "frontend" / "dist"
REGION = "ap-south-1"
APP_NAME = "sanjh-web"
BRANCH_NAME = "main"


def zip_dist_bytes() -> bytes:
    if not DIST_DIR.exists():
        raise FileNotFoundError(f"Missing {DIST_DIR}. Run npm run build first.")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in DIST_DIR.rglob("*"):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(DIST_DIR).as_posix())
    return buf.getvalue()


def ensure_amplify_app(amp) -> tuple[str, str]:
    apps = amp.list_apps().get("apps", [])
    for app in apps:
        if app["name"] == APP_NAME:
            app_id = app["appId"]
            default_domain = app["defaultDomain"]
            print(f"[OK] Amplify app exists: {app_id} ({default_domain})")
            return app_id, default_domain

    created = amp.create_app(
        name=APP_NAME,
        customRules=[
            {
                "source": "</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json)$)([^.]+$)/>",
                "target": "/index.html",
                "status": "200",
            }
        ],
    )["app"]
    print(f"[CREATED] Amplify app: {created['appId']} ({created['defaultDomain']})")
    return created["appId"], created["defaultDomain"]


def ensure_branch(amp, app_id: str) -> None:
    try:
        amp.get_branch(appId=app_id, branchName=BRANCH_NAME)
        print(f"[OK] Branch exists: {BRANCH_NAME}")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "NotFoundException":
            raise
        amp.create_branch(appId=app_id, branchName=BRANCH_NAME)
        print(f"[CREATED] Branch: {BRANCH_NAME}")


def update_escalation_app_url(https_url: str) -> None:
    lam = boto3.client("lambda", region_name=REGION)
    cfg = lam.get_function_configuration(FunctionName="sanjh-escalation")
    env_vars = dict((cfg.get("Environment") or {}).get("Variables") or {})
    env_vars["APP_BASE_URL"] = https_url
    lam.update_function_configuration(
        FunctionName="sanjh-escalation",
        Environment={"Variables": env_vars},
    )
    print(f"[UPDATED] sanjh-escalation APP_BASE_URL={https_url}")


def main() -> None:
    amp = boto3.client("amplify", region_name=REGION)
    app_id, default_domain = ensure_amplify_app(amp)
    ensure_branch(amp, app_id)

    zip_bytes = zip_dist_bytes()
    dep = amp.create_deployment(appId=app_id, branchName=BRANCH_NAME)
    job_id = dep["jobId"]
    upload_url = dep["zipUploadUrl"]

    req = urllib.request.Request(upload_url, data=zip_bytes, method="PUT")
    with urllib.request.urlopen(req, timeout=60) as resp:
        if resp.status not in (200, 201):
            raise RuntimeError(f"Upload failed with status {resp.status}")

    amp.start_deployment(appId=app_id, branchName=BRANCH_NAME, jobId=job_id)
    print(f"[DEPLOYING] Job {job_id} started...")

    for _ in range(30):
        job = amp.get_job(appId=app_id, branchName=BRANCH_NAME, jobId=job_id)["job"]
        status = job["summary"]["status"]
        if status == "SUCCEED":
            https_url = f"https://{BRANCH_NAME}.{default_domain}"
            update_escalation_app_url(https_url)
            print(f"\n=== AMPLIFY LIVE HTTPS URL ===\n{https_url}")
            return
        if status in {"FAILED", "CANCELLED"}:
            raise RuntimeError(f"Amplify deployment {status}")
        time.sleep(3)

    raise TimeoutError("Amplify deployment timed out")


if __name__ == "__main__":
    main()
