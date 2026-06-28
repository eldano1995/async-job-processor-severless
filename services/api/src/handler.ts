import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient, PutItemCommand, GetItemCommand } from "@aws-sdk/client-dynamodb";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import crypto from "crypto";

const s3 = new S3Client({});
const ddb = new DynamoDBClient({});
const sqs = new SQSClient({});

const INPUT_BUCKET_NAME = process.env.INPUT_BUCKET_NAME;
const JOBS_TABLE_NAME = process.env.JOBS_TABLE_NAME;
const MAIN_QUEUE_URL = process.env.MAIN_QUEUE_URL;



function response(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const handler = async (event: any) => {
  console.log("request", JSON.stringify({
    routeKey: event.routeKey,
    rawPath: event.rawPath,
  }));

  if (!INPUT_BUCKET_NAME || !JOBS_TABLE_NAME || !MAIN_QUEUE_URL) {
    console.error("missing environment variables", {
      hasBucketName: Boolean(INPUT_BUCKET_NAME),
      hasTableName: Boolean(JOBS_TABLE_NAME),
      hasQueueUrl: Boolean(MAIN_QUEUE_URL),
    });

    return response(500, { error: "Server configuration error" });
  }

  const routeKey = event.routeKey;
  if (routeKey === "POST /jobs") {
    let body: any;

    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return response(400, { error: "Request body must be valid JSON" });
    }

    if (!body.text || typeof body.text !== "string") {
      return response(400, { error: "Expected JSON body with string field: text" });
    }

    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();
    const inputS3Key = `inputs/${jobId}.json`;

    const inputObject = {
      jobId,
      text: body.text,
      createdAt: now,
    };

    await s3.send(new PutObjectCommand({
      Bucket: INPUT_BUCKET_NAME,
      Key: inputS3Key,
      Body: JSON.stringify(inputObject),
      ContentType: "application/json",
    }));

    await ddb.send(new PutItemCommand({
      TableName: JOBS_TABLE_NAME,
      Item: {
        jobId: { S: jobId },
        status: { S: "QUEUED" },
        inputS3Key: { S: inputS3Key },
        createdAt: { S: now },
        updatedAt: { S: now },
      },
      ConditionExpression: "attribute_not_exists(jobId)",
    }));

    await sqs.send(new SendMessageCommand({
      QueueUrl: MAIN_QUEUE_URL,
      MessageBody: JSON.stringify({ jobId, inputS3Key }),
      MessageAttributes: {
        jobId: {
          DataType: "String",
          StringValue: jobId,
        },
      },
    }));
    console.log("job queued", {
      jobId,
      inputS3Key,
    });

    return response(202, { jobId, status: "QUEUED" });
  }

  if (routeKey === "GET /jobs/{jobId}") {
    const jobId = event.pathParameters?.jobId;

    if (!jobId) {
      return response(400, { error: "Missing jobId" });
    }

    const result = await ddb.send(new GetItemCommand({
      TableName: JOBS_TABLE_NAME,
      Key: {
        jobId: { S: jobId },
      },
    }));

    if (!result.Item) {
      return response(404, { error: "Job not found" });
    }

    const item = result.Item;
    console.log("job fetched", {
      jobId,
      status: item.status.S,
    });

    return response(200, {
      jobId: item.jobId.S,
      status: item.status.S,
      inputS3Key: item.inputS3Key?.S,
      result: item.resultJson?.S ? JSON.parse(item.resultJson.S) : undefined,
      error: item.error?.S,
      attempts: item.attempts?.N ? Number(item.attempts.N) : undefined,
      lastError: item.lastError?.S,
      lastFailedAt: item.lastFailedAt?.S,
      createdAt: item.createdAt?.S,
      updatedAt: item.updatedAt?.S,
    });
  }

  return response(404, { error: "Not found" });
};
