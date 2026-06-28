# Resume and LinkedIn Wording

## Resume bullet

Built an AWS event-driven async job processor using API Gateway, Lambda, S3, SQS, DynamoDB, IAM, CloudWatch, and a dead-letter queue, then rebuilt the infrastructure with AWS CDK and TypeScript to make deployment reproducible and reduce manual configuration drift.

## Short LinkedIn project description

Built a serverless async job-processing backend on AWS using API Gateway, Lambda, S3, SQS, DynamoDB, IAM, CloudWatch, and a dead-letter queue.

The system accepts text-processing jobs through an HTTP API, stores raw payloads in S3, queues work in SQS, processes jobs asynchronously with Lambda, stores status and results in DynamoDB, and routes repeated failures to a DLQ. I first completed the project manually through the AWS Console, then rebuilt it with AWS CDK and TypeScript to make the infrastructure reproducible and easier to reason about.

## Interview one-liner

I built and deployed a serverless async job processor on AWS, then rebuilt it with CDK so I could understand both the service-level architecture and the infrastructure-as-code deployment model.
