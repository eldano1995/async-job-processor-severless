# Interview Explanation

I built a small serverless async job-processing backend on AWS and then rebuilt it with Infrastructure as Code using AWS CDK and TypeScript.

The system exposes an HTTP API with API Gateway. When a client submits a text-processing job, the API Lambda validates the request, writes the raw payload to S3, creates a job record in DynamoDB with status `QUEUED`, and sends a message to SQS. A separate Worker Lambda is triggered by SQS, reads the input from S3, processes the text, and updates the DynamoDB record to `COMPLETED` with the result.

The main backend pattern I wanted to practice was decoupling synchronous API submission from asynchronous background processing. The API returns quickly after queueing the job, while the worker processes it independently. This mirrors common production systems where long-running work should not block an HTTP request.

I also implemented a failure path. If the input text is `FAIL`, the Worker Lambda throws intentionally. SQS retries the message, and after the configured maximum receive count, the message is moved to a dead-letter queue. I verified the failed message in the DLQ and checked Worker Lambda error logs in CloudWatch.

The infrastructure includes least-privilege IAM permissions. The API Lambda can write to S3, write/read DynamoDB records, and send SQS messages. The Worker Lambda can read from S3, consume SQS messages, and update DynamoDB. No AWS credentials are hardcoded.

For observability, I added CloudWatch Logs for both Lambdas and CloudWatch alarms for API Lambda errors, Worker Lambda errors, and DLQ visible messages.

The main thing I learned was how AWS services fit together in an event-driven backend: API Gateway for ingress, Lambda for compute, S3 for object storage, SQS for decoupling and retries, DynamoDB for job state, IAM for permissions, CloudWatch for operations, and CDK for repeatable infrastructure.
