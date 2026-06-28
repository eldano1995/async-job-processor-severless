# Async Job Processor on AWS

A small serverless, event-driven backend project built with AWS CDK and TypeScript.

The system accepts text-processing jobs through an HTTP API, stores the raw input payload in S3, queues the work in SQS, processes the job asynchronously with Lambda, stores job status and results in DynamoDB, and sends repeatedly failing jobs to a dead-letter queue.

## Architecture

```text
Client
  |
  v
API Gateway HTTP API
  |
  v
API Lambda
  |-- stores raw input payload --> S3
  |-- creates job record -------> DynamoDB
  |-- sends job message --------> SQS Main Queue

SQS Main Queue
  |
  v
Worker Lambda
  |-- reads input payload ------> S3
  |-- updates job status -------> DynamoDB
  |-- stores processing result -> DynamoDB

Failed messages
  |
  v
SQS Dead-Letter Queue

Observability
  |
  v
CloudWatch Logs + CloudWatch Alarms
```

A Mermaid version of the architecture diagram is available in [`docs/architecture.md`](docs/architecture.md).

## AWS services used

* API Gateway HTTP API as the public HTTP entry point
* Lambda for the API handler and asynchronous worker
* S3 for storing raw job input payloads
* SQS for decoupling job submission from background processing
* SQS dead-letter queue for repeated processing failures
* DynamoDB for job status, metadata, and processing results
* IAM roles and policies for least-privilege service access
* CloudWatch Logs for operational visibility
* CloudWatch Alarms for Lambda errors and DLQ messages
* AWS CDK with TypeScript for Infrastructure as Code

## API

### Submit a job

```http
POST /jobs
```

Request body:

```json
{
  "text": "hello from the async job processor"
}
```

Response:

```json
{
  "jobId": "generated-job-id",
  "status": "QUEUED"
}
```

### Check job status

```http
GET /jobs/{jobId}
```

Example completed response:

```json
{
  "jobId": "generated-job-id",
  "status": "COMPLETED",
  "inputS3Key": "inputs/generated-job-id.json",
  "result": {
    "characterCount": 35,
    "wordCount": 6,
    "uppercasePreview": "HELLO FROM THE ASYNC JOB PROCESSOR"
  },
  "createdAt": "2026-06-28T00:00:00.000Z",
  "updatedAt": "2026-06-28T00:00:02.000Z"
}
```

## Job lifecycle

Successful jobs move through this lifecycle:

```text
QUEUED -> PROCESSING -> COMPLETED
```

Failure-path jobs are retried by SQS and eventually moved to the dead-letter queue after the configured maximum receive count.

## Infrastructure

The infrastructure is defined with AWS CDK in TypeScript.

Main resources:

* S3 bucket with public access blocked
* DynamoDB table using `jobId` as the partition key
* SQS main queue
* SQS dead-letter queue
* API Lambda
* Worker Lambda
* HTTP API Gateway routes
* CloudWatch log groups
* CloudWatch alarms

## Security notes

* The S3 bucket blocks public access.
* Lambda functions use IAM roles.
* No AWS credentials are hardcoded in application code.
* The API Lambda has permission to write to S3, read/write DynamoDB job records, and send SQS messages.
* The Worker Lambda has permission to read from S3, consume SQS messages, and update DynamoDB job records.
* Permissions are granted through CDK resource grants instead of broad wildcard policies.

## Observability

This project uses CloudWatch Logs and CloudWatch Alarms for basic operational visibility.

Logs:

* API Lambda logs incoming API requests.
* Worker Lambda logs SQS message handling, job processing, completion, and intentional failures.

Alarms:

* DLQ messages alarm: triggers when the dead-letter queue has one or more visible messages.
* API Lambda errors alarm: triggers when the API Lambda reports errors.
* Worker Lambda errors alarm: triggers when the Worker Lambda reports errors.

### Failure metadata

When a Worker Lambda attempt fails, the job record is updated with:

- `attempts`
- `lastError`
- `lastFailedAt`

The Worker then rethrows the error so SQS can retry the message. This preserves normal SQS retry and DLQ behavior while still making failures visible through the job-status API.

A job is not marked as `FAILED` by the Worker because the Worker does not know whether SQS will retry again. A future improvement would be a DLQ processor Lambda that consumes DLQ messages and marks the related job as `FAILED`.

## Local prerequisites

* Node.js
* npm
* AWS CLI configured with an authenticated AWS account
* AWS CDK
* AWS account bootstrapped for CDK in the target region

Check AWS identity:

```bash
aws sts get-caller-identity
```

Set default region:

```bash
aws configure set region eu-west-1
```

## Install dependencies

From the project root:

```bash
npm install
```

From the infrastructure folder:

```bash
cd infra
npm install
```

## Deploy

From the `infra` folder:

```bash
npx cdk synth
npx cdk deploy
```

After deployment, CDK outputs values such as:

* API URL
* S3 bucket name
* DynamoDB table name
* SQS main queue URL
* SQS dead-letter queue URL
* CloudWatch log group names
* CloudWatch alarm names

## Test the happy path

Set the API URL from CDK output:

```bash
export API_URL="https://your-api-id.execute-api.eu-west-1.amazonaws.com"
```

Submit a job:

```bash
curl -s "$API_URL/jobs" \
  -X POST \
  -H "content-type: application/json" \
  -d '{"text":"hello from the async job processor running on aws"}'
```

Copy the returned `jobId`:

```bash
export JOB_ID="paste-job-id-here"
```

Check job status:

```bash
curl -s "$API_URL/jobs/$JOB_ID"
```

After a short delay, the job should return `COMPLETED` with a processing result.

## Test validation

Invalid request:

```bash
curl -i "$API_URL/jobs" \
  -X POST \
  -H "content-type: application/json" \
  -d '{}'
```

Expected response:

```json
{
  "error": "Expected JSON body with string field: text"
}
```

Invalid JSON:

```bash
curl -i "$API_URL/jobs" \
  -X POST \
  -H "content-type: application/json" \
  -d '{bad json'
```

Expected response:

```json
{
  "error": "Request body must be valid JSON"
}
```

## Test the failure path

Submit a job designed to fail:

```bash
curl -s "$API_URL/jobs" \
  -X POST \
  -H "content-type: application/json" \
  -d '{"text":"FAIL"}'
```

The Worker Lambda intentionally throws an error when the input text is `FAIL`.

Expected behavior:

1. The API creates the job and sends a message to SQS.
2. The Worker Lambda receives the message.
3. The Worker Lambda updates the job to `PROCESSING`.
4. The Worker Lambda throws an intentional error.
5. SQS retries the message.
6. After the configured maximum receive count, SQS moves the message to the dead-letter queue.
7. CloudWatch logs show the Worker Lambda errors.
8. CloudWatch alarms detect Worker errors and DLQ messages.

Check DLQ message count:

```bash
aws sqs get-queue-attributes \
  --queue-url "$DLQ_URL" \
  --attribute-names ApproximateNumberOfMessages
```

Inspect a DLQ message:

```bash
aws sqs receive-message \
  --queue-url "$DLQ_URL" \
  --max-number-of-messages 1 \
  --visibility-timeout 5 \
  --attribute-names All \
  --message-attribute-names All
```

## Cleanup

To delete the deployed infrastructure:

```bash
cd infra
npx cdk destroy
```

This project uses `RemovalPolicy.DESTROY` and auto-delete settings for learning convenience. Those settings make cleanup easier, but they should be used carefully in production environments.

## What I learned

* How to model AWS infrastructure with CDK and TypeScript
* How to connect API Gateway, Lambda, S3, SQS, DynamoDB, IAM, CloudWatch, and a DLQ
* How asynchronous backend workflows are structured on AWS
* How SQS decouples job submission from background processing
* How Lambda can be triggered by SQS
* How DynamoDB can be used as a simple job-status store
* How to apply least-privilege IAM permissions with CDK grants
* How to inspect logs, errors, metrics, and alarms in CloudWatch
* How DLQ behavior works when messages fail repeatedly
* How to rebuild manually created cloud infrastructure as reproducible Infrastructure as Code

## Future improvements

Possible next steps:

* Add a DLQ processor Lambda that marks jobs as `FAILED` after retries are exhausted.
* Add attempt count and last error tracking
* Add API authentication
* Add request correlation IDs across API and Worker logs
* Add CI/CD deployment through GitHub Actions
* Add a containerized version using ECS Fargate and an Application Load Balancer
* Store large results in S3 instead of DynamoDB
* Add integration tests for the deployed API
* Add replay tooling for DLQ messages.
