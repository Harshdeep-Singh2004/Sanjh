"""Idempotent AWS deployment script for Sanjh using boto3 (no AWS CLI required)."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

REPO_ROOT = Path(__file__).resolve().parent.parent
INFRA_DIR = REPO_ROOT / "infra"
ZIP_PATH = INFRA_DIR / "sanjh-backend.zip"
STATE_MACHINE_PATH = INFRA_DIR / "state_machine.json"
ENV_BACKEND_PATH = REPO_ROOT / ".env.backend"
FRONTEND_ENV_PATH = REPO_ROOT / "frontend" / ".env"


def load_env_backend() -> dict[str, str]:
    env: dict[str, str] = {}
    if ENV_BACKEND_PATH.exists():
        for line in ENV_BACKEND_PATH.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


def ensure_dynamodb(region: str, table_name: str) -> str:
    ddb = boto3.client("dynamodb", region_name=region)
    try:
        desc = ddb.describe_table(TableName=table_name)["Table"]
        print(f"[OK] DynamoDB table exists: {table_name}")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceNotFoundException":
            raise
        desc = ddb.create_table(
            TableName=table_name,
            KeySchema=[{"AttributeName": "trip_id", "KeyType": "HASH"}],
            AttributeDefinitions=[{"AttributeName": "trip_id", "AttributeType": "S"}],
            BillingMode="PAY_PER_REQUEST",
        )["TableDescription"]
        print(f"[CREATED] DynamoDB table: {table_name} (waiting for ACTIVE...)")
        ddb.get_waiter("table_exists").wait(TableName=table_name)

    try:
        ttl = ddb.describe_time_to_live(TableName=table_name)["TimeToLiveDescription"]
        if ttl.get("TimeToLiveStatus") not in {"ENABLED", "ENABLING"}:
            ddb.update_time_to_live(
                TableName=table_name,
                TimeToLiveSpecification={"Enabled": True, "AttributeName": "expires_at"},
            )
            print("[UPDATED] Enabled DynamoDB TTL on expires_at")
    except ClientError as exc:
        print(f"[WARN] TTL check skipped: {exc}")

    return desc["TableArn"]


def ensure_sns(region: str, emails: list[str]) -> str:
    sns = boto3.client("sns", region_name=region)
    topic_arn = sns.create_topic(Name="SanjhAlerts")["TopicArn"]
    print(f"[OK] SNS Topic: {topic_arn}")

    existing = {
        sub["Endpoint"]
        for sub in sns.list_subscriptions_by_topic(TopicArn=topic_arn).get("Subscriptions", [])
    }
    for email in emails:
        if email and email not in existing:
            sns.subscribe(TopicArn=topic_arn, Protocol="email", Endpoint=email)
            print(f"[SUBSCRIBED] {email} (check Gmail to confirm!)")
    return topic_arn


def ensure_role(name: str, service: str, inline_policy: dict) -> str:
    iam = boto3.client("iam")
    trust = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"Service": service},
                "Action": "sts:AssumeRole",
            }
        ],
    }
    try:
        role_arn = iam.get_role(RoleName=name)["Role"]["Arn"]
        print(f"[OK] IAM Role exists: {name}")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "NoSuchEntity":
            raise
        role_arn = iam.create_role(
            RoleName=name,
            AssumeRolePolicyDocument=json.dumps(trust),
        )["Role"]["Arn"]
        print(f"[CREATED] IAM Role: {name}")
        time.sleep(8)

    if service == "lambda.amazonaws.com":
        iam.attach_role_policy(
            RoleName=name,
            PolicyArn="arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
        )
    iam.put_role_policy(
        RoleName=name,
        PolicyName=f"{name}Policy",
        PolicyDocument=json.dumps(inline_policy),
    )
    return role_arn


def ensure_lambda(
    region: str,
    fn_name: str,
    handler: str,
    role_arn: str,
    zip_bytes: bytes,
    env_vars: dict[str, str],
    timeout: int = 15,
) -> str:
    lam = boto3.client("lambda", region_name=region)
    try:
        lam.get_function(FunctionName=fn_name)
        lam.update_function_code(FunctionName=fn_name, ZipFile=zip_bytes)
        lam.get_waiter("function_updated").wait(FunctionName=fn_name)
        resp = lam.update_function_configuration(
            FunctionName=fn_name,
            Handler=handler,
            Role=role_arn,
            Timeout=timeout,
            Environment={"Variables": env_vars},
        )
        lam.get_waiter("function_updated").wait(FunctionName=fn_name)
        print(f"[UPDATED] Lambda: {fn_name}")
        return resp["FunctionArn"]
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceNotFoundException":
            raise
        resp = lam.create_function(
            FunctionName=fn_name,
            Runtime="python3.12",
            Role=role_arn,
            Handler=handler,
            Code={"ZipFile": zip_bytes},
            Timeout=timeout,
            MemorySize=256,
            Environment={"Variables": env_vars},
        )
        lam.get_waiter("function_active_v2").wait(FunctionName=fn_name)
        print(f"[CREATED] Lambda: {fn_name}")
        return resp["FunctionArn"]


def ensure_function_url(region: str, fn_name: str) -> str:
    lam = boto3.client("lambda", region_name=region)
    # lambda_function.py emits full CORS headers for OPTIONS/GET/POST; do not duplicate on Function URL.
    try:
        url = lam.get_function_url_config(FunctionName=fn_name)["FunctionUrl"]
        lam.update_function_url_config(FunctionName=fn_name, AuthType="NONE", Cors={})
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceNotFoundException":
            raise
        url = lam.create_function_url_config(
            FunctionName=fn_name, AuthType="NONE"
        )["FunctionUrl"]

    try:
        lam.add_permission(
            FunctionName=fn_name,
            StatementId="FunctionURLAllowPublicAccess",
            Action="lambda:InvokeFunctionUrl",
            Principal="*",
            FunctionUrlAuthType="NONE",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceConflictException":
            raise
    try:
        lam.add_permission(
            FunctionName=fn_name,
            StatementId="FunctionURLInvokeFunction",
            Action="lambda:InvokeFunction",
            Principal="*",
            InvokedViaFunctionUrl=True,
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceConflictException":
            raise
    return url


def ensure_state_machine(
    region: str,
    role_arn: str,
    store_token_arn: str,
    escalation_arn: str,
    sns_topic_arn: str,
) -> str:
    sfn = boto3.client("stepfunctions", region_name=region)
    definition = (
        STATE_MACHINE_PATH.read_text(encoding="utf-8")
        .replace("${StoreTokenFunctionArn}", store_token_arn)
        .replace("${EscalationFunctionArn}", escalation_arn)
        .replace("${SnsTopicArn}", sns_topic_arn)
    )
    sm_name = "SanjhWorkflow"
    for sm in sfn.list_state_machines().get("stateMachines", []):
        if sm["name"] == sm_name:
            sfn.update_state_machine(
                stateMachineArn=sm["stateMachineArn"],
                definition=definition,
                roleArn=role_arn,
            )
            print(f"[UPDATED] Step Functions: {sm['stateMachineArn']}")
            return sm["stateMachineArn"]

    sm_arn = sfn.create_state_machine(
        name=sm_name,
        definition=definition,
        roleArn=role_arn,
        type="STANDARD",
    )["stateMachineArn"]
    print(f"[CREATED] Step Functions: {sm_arn}")
    return sm_arn


def main() -> None:
    if not ZIP_PATH.exists():
        raise FileNotFoundError(f"Missing {ZIP_PATH}. Run infra/package_lambdas.ps1 first.")

    env_cfg = load_env_backend()
    region = env_cfg.get("AWS_REGION") or "ap-south-1"
    table_name = env_cfg.get("DYNAMODB_TABLE") or "SanjhTrips"

    sts = boto3.client("sts", region_name=region)
    account_id = sts.get_caller_identity()["Account"]
    print(f"Deploying Sanjh to AWS Account {account_id} ({region})...")

    table_arn = ensure_dynamodb(region, table_name)
    sns_topic_arn = ensure_sns(
        region,
        [env_cfg.get("GUARDIAN_1_EMAIL", ""), env_cfg.get("GUARDIAN_2_EMAIL", "")],
    )

    store_role = ensure_role(
        "SanjhStoreTokenLambdaRole",
        "lambda.amazonaws.com",
        {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Action": ["dynamodb:GetItem", "dynamodb:UpdateItem"],
                    "Resource": table_arn,
                },
                {
                    "Effect": "Allow",
                    "Action": ["states:SendTaskSuccess"],
                    "Resource": "*",
                },
            ],
        },
    )
    esc_role = ensure_role(
        "SanjhEscalationLambdaRole",
        "lambda.amazonaws.com",
        {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Action": ["dynamodb:GetItem", "dynamodb:UpdateItem"],
                    "Resource": table_arn,
                },
                {
                    "Effect": "Allow",
                    "Action": ["bedrock:InvokeModel"],
                    "Resource": "*",
                },
            ],
        },
    )
    api_role = ensure_role(
        "SanjhApiLambdaRole",
        "lambda.amazonaws.com",
        {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
                    "Resource": table_arn,
                },
                {
                    "Effect": "Allow",
                    "Action": ["states:StartExecution", "states:SendTaskSuccess"],
                    "Resource": "*",
                },
                {
                    "Effect": "Allow",
                    "Action": ["sns:Publish"],
                    "Resource": sns_topic_arn,
                },
            ],
        },
    )

    zip_bytes = ZIP_PATH.read_bytes()
    store_arn = ensure_lambda(
        region,
        "sanjh-store-token",
        "backend.store_token.lambda_handler",
        store_role,
        zip_bytes,
        {"DYNAMODB_TABLE": table_name},
    )
    esc_arn = ensure_lambda(
        region,
        "sanjh-escalation",
        "backend.escalation.lambda_handler",
        esc_role,
        zip_bytes,
        {
            "DYNAMODB_TABLE": table_name,
            "GROQ_API_KEY": env_cfg.get("GROQ_API_KEY", ""),
            "GROQ_MODEL": env_cfg.get("GROQ_MODEL", "llama-3.1-8b-instant"),
            "BEDROCK_REGION": env_cfg.get("BEDROCK_REGION", "us-east-1"),
            "BEDROCK_MODEL_ID": env_cfg.get("BEDROCK_MODEL_ID", "amazon.nova-micro-v1:0"),
            "GEOAPIFY_API_KEY": env_cfg.get("GEOAPIFY_API_KEY", ""),
            "APP_BASE_URL": env_cfg.get("APP_BASE_URL", "https://localhost"),
        },
    )

    sfn_role = ensure_role(
        "SanjhStepFunctionsRole",
        "states.amazonaws.com",
        {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Action": ["lambda:InvokeFunction"],
                    "Resource": [store_arn, esc_arn],
                },
                {
                    "Effect": "Allow",
                    "Action": ["sns:Publish"],
                    "Resource": sns_topic_arn,
                },
            ],
        },
    )
    sm_arn = ensure_state_machine(region, sfn_role, store_arn, esc_arn, sns_topic_arn)

    api_env = {
        "DYNAMODB_TABLE": table_name,
        "GEOAPIFY_API_KEY": env_cfg.get("GEOAPIFY_API_KEY", ""),
        "STATE_MACHINE_ARN": sm_arn,
        "SNS_TOPIC_ARN": sns_topic_arn,
        "APP_BASE_URL": env_cfg.get("APP_BASE_URL", "https://main.d484azkd6ignu.amplifyapp.com"),
        "TEST_MODE": env_cfg.get("TEST_MODE", "true"),
    }
    ensure_lambda(
        region,
        "sanjh-api",
        "backend.lambda_function.lambda_handler",
        api_role,
        zip_bytes,
        api_env,
    )
    api_url = ensure_function_url(region, "sanjh-api")

    FRONTEND_ENV_PATH.write_text(
        f"VITE_API_BASE_URL={api_url.rstrip('/')}\n", encoding="utf-8"
    )
    print("\n=== DEPLOYMENT COMPLETE ===")
    print(f"SNS_TOPIC_ARN={sns_topic_arn}")
    print(f"STATE_MACHINE_ARN={sm_arn}")
    print(f"VITE_API_BASE_URL={api_url.rstrip('/')}")
    print(f"Wrote {FRONTEND_ENV_PATH}")


if __name__ == "__main__":
    main()
