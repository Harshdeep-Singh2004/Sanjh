# Sanjh Least-Privilege IAM Policy Notes

This guide lists the minimal IAM permissions needed for each AWS role in Step 8. Replace `<REGION>`, `<ACCOUNT_ID>`, and resource names with your own values.

---

## 1. `SanjhApiLambdaRole` (attached to `lambda_function.py`)
Used by the Lambda Function URL router to read/write `SanjhTrips`, start Step Functions executions, and send heartbeat callbacks.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDBTripAccess",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/SanjhTrips"
    },
    {
      "Sid": "StepFunctionsStartAndCallback",
      "Effect": "Allow",
      "Action": [
        "states:StartExecution",
        "states:SendTaskSuccess"
      ],
      "Resource": "*"
    }
  ]
}
```
*(Plus AWS managed policy `AWSLambdaBasicExecutionRole` for CloudWatch Logs.)*

---

## 2. `SanjhStoreTokenLambdaRole` (attached to `store_token.py`)
Used by the Step Functions `WaitForHeartbeat` callback Lambda to save `task_token` or immediately complete already-finished trips.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDBReadAndSaveToken",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/SanjhTrips"
    },
    {
      "Sid": "StepFunctionsCallbackOnCompleted",
      "Effect": "Allow",
      "Action": [
        "states:SendTaskSuccess"
      ],
      "Resource": "*"
    }
  ]
}
```
*(Plus `AWSLambdaBasicExecutionRole`.)*

---

## 3. `SanjhEscalationLambdaRole` (attached to `escalation.py`)
Used by the `EscalateWithBedrock` Lambda to read the trip, generate a Bedrock briefing, and save `briefing` + `shared_shelters`.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDBReadAndSaveBriefing",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/SanjhTrips"
    },
    {
      "Sid": "BedrockConverseNovaMicro",
      "Effect": "Allow",
      "Action": [
        "bedrock:InvokeModel"
      ],
      "Resource": "*"
    }
  ]
}
```
*(Plus `AWSLambdaBasicExecutionRole`.)*

---

## 4. `SanjhStepFunctionsRole` (attached to Step Functions State Machine)
Used by the Standard Step Functions workflow to invoke `store_token` and `escalation` Lambdas and publish alerts to `SanjhAlerts` SNS topic.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "InvokeSanjhLambdas",
      "Effect": "Allow",
      "Action": [
        "lambda:InvokeFunction"
      ],
      "Resource": [
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:sanjh-store-token",
        "arn:aws:lambda:<REGION>:<ACCOUNT_ID>:function:sanjh-escalation"
      ]
    },
    {
      "Sid": "PublishGuardianAlert",
      "Effect": "Allow",
      "Action": [
        "sns:Publish"
      ],
      "Resource": "arn:aws:sns:<REGION>:<ACCOUNT_ID>:SanjhAlerts"
    }
  ]
}
```
