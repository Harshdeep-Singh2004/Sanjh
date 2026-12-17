"""Race-condition-safe Step Functions waitForTaskToken callback Lambda."""

from __future__ import annotations

import json
import os
from typing import Any

import boto3
from botocore.exceptions import ClientError


def store_task_token(
    trip_id: str,
    task_token: str,
    table_name: str | None = None,
    region_name: str | None = None,
) -> dict[str, Any]:
    """Save task_token unless trip is already COMPLETED; if COMPLETED, finish SFN task."""
    tbl_name = table_name or os.environ.get("DYNAMODB_TABLE", "SanjhTrips")
    aws_region = region_name or os.environ.get("AWS_REGION", "ap-south-1")

    dynamodb = boto3.resource("dynamodb", region_name=aws_region)
    table = dynamodb.Table(tbl_name)

    resp = table.get_item(Key={"trip_id": trip_id})
    item = resp.get("Item") or {}
    status = str(item.get("status") or "").upper()

    if status == "COMPLETED":
        sfn = boto3.client("stepfunctions", region_name=aws_region)
        try:
            sfn.send_task_success(
                taskToken=task_token,
                output=json.dumps({"event": "COMPLETED", "trip_id": trip_id}),
            )
        except ClientError:
            pass
        return {"stored": False, "completed_immediately": True, "trip_id": trip_id}

    table.update_item(
        Key={"trip_id": trip_id},
        UpdateExpression="SET task_token = :tt",
        ExpressionAttributeValues={":tt": task_token},
    )
    return {"stored": True, "completed_immediately": False, "trip_id": trip_id}


def lambda_handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    """AWS Lambda entrypoint invoked by Step Functions WaitForHeartbeat."""
    trip_id = str(event.get("trip_id") or "")
    task_token = str(event.get("task_token") or "")
    if not trip_id or not task_token:
        raise ValueError("Missing trip_id or task_token")
    return store_task_token(trip_id=trip_id, task_token=task_token)
