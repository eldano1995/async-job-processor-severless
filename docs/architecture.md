# Architecture

```mermaid
flowchart TD
    Client[Client] --> ApiGateway[API Gateway HTTP API]
    ApiGateway --> ApiLambda[API Lambda]

    ApiLambda --> S3Bucket[(S3 Input Bucket)]
    ApiLambda --> DynamoDBTable[(DynamoDB Jobs Table)]
    ApiLambda --> MainQueue[SQS Main Queue]

    MainQueue --> WorkerLambda[Worker Lambda]
    WorkerLambda --> S3Bucket
    WorkerLambda --> DynamoDBTable

    MainQueue -. failed after retries .-> DLQ[SQS Dead-Letter Queue]

    ApiLambda --> ApiLogs[CloudWatch API Logs]
    WorkerLambda --> WorkerLogs[CloudWatch Worker Logs]

    DLQ --> DlqAlarm[CloudWatch DLQ Alarm]
    WorkerLambda --> WorkerAlarm[CloudWatch Worker Error Alarm]
    ApiLambda --> ApiAlarm[CloudWatch API Error Alarm]
```
