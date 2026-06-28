import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import type { SQSEvent } from "aws-lambda";
import type { Readable } from "stream";

const s3 = new S3Client({});
const ddb = new DynamoDBClient({});

const INPUT_BUCKET_NAME = process.env.INPUT_BUCKET_NAME;
const JOBS_TABLE_NAME = process.env.JOBS_TABLE_NAME;

type JobMessage = {
  jobId: string;
  inputS3Key: string;
};

type JobInput = {
  jobId: string;
  text: string;
  createdAt: string;
};

type JobResult = {
  characterCount: number;
  wordCount: number;
  uppercasePreview: string;
};

async function recordJobFailureAttempt(jobId: string, error: unknown): Promise<void> {
  if (!JOBS_TABLE_NAME) {
    throw new Error("Missing JOBS_TABLE_NAME environment variable");
  }

  const now = new Date().toISOString();
  const message = error instanceof Error ? error.message : String(error);

  await ddb.send(
    new UpdateItemCommand({
      TableName: JOBS_TABLE_NAME,
      Key: { jobId: { S: jobId } },
      UpdateExpression: [
        "SET #lastError = :lastError",
        "#lastFailedAt = :lastFailedAt",
        "#updatedAt = :updatedAt",
        "ADD #attempts :inc",
      ].join(" "),
      ExpressionAttributeNames: {
        "#lastError": "lastError",
        "#lastFailedAt": "lastFailedAt",
        "#updatedAt": "updatedAt",
        "#attempts": "attempts",
      },
      ExpressionAttributeValues: {
        ":lastError": { S: message },
        ":lastFailedAt": { S: now },
        ":updatedAt": { S: now },
        ":inc": { N: "1" },
      },
    }),
  );
}

async function streamToString(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf-8");
}

async function updateJob(
  jobId: string,
  status: "PROCESSING" | "COMPLETED" | "FAILED",
  extra: { resultJson?: JobResult; error?: string } = {},
): Promise<void> {
  if (!JOBS_TABLE_NAME) {
    throw new Error("Missing JOBS_TABLE_NAME environment variable");
  }

  const now = new Date().toISOString();

  const expressionNames: Record<string, string> = {
    "#status": "status",
    "#updatedAt": "updatedAt",
  };

  const expressionValues: Record<string, { S: string }> = {
    ":status": { S: status },
    ":updatedAt": { S: now },
  };

  const setParts = ["#status = :status", "#updatedAt = :updatedAt"];

  if (extra.resultJson) {
    expressionNames["#resultJson"] = "resultJson";
    expressionValues[":resultJson"] = { S: JSON.stringify(extra.resultJson) };
    setParts.push("#resultJson = :resultJson");
  }

  if (extra.error) {
    expressionNames["#error"] = "error";
    expressionValues[":error"] = { S: extra.error };
    setParts.push("#error = :error");
  }

  await ddb.send(
    new UpdateItemCommand({
      TableName: JOBS_TABLE_NAME,
      Key: { jobId: { S: jobId } },
      UpdateExpression: `SET ${setParts.join(", ")}`,
      ExpressionAttributeNames: expressionNames,
      ExpressionAttributeValues: expressionValues,
    }),
  );
}

function processText(text: string): JobResult {
  const words = text.trim().split(/\s+/).filter(Boolean);

  return {
    characterCount: text.length,
    wordCount: words.length,
    uppercasePreview: text.toUpperCase().slice(0, 80),
  };
}

export const handler = async (event: SQSEvent): Promise<void> => {
  if (!INPUT_BUCKET_NAME || !JOBS_TABLE_NAME) {
    console.error("missing environment variables", {
      hasBucketName: Boolean(INPUT_BUCKET_NAME),
      hasTableName: Boolean(JOBS_TABLE_NAME),
    });

    throw new Error("Worker configuration error");
  }

  console.log("received records", {
    recordCount: event.Records.length,
  });

  for (const record of event.Records) {
    const message = JSON.parse(record.body) as JobMessage;
    const { jobId, inputS3Key } = message;

    console.log("processing job", { jobId, inputS3Key });

    try {
      await updateJob(jobId, "PROCESSING");

      const object = await s3.send(
        new GetObjectCommand({
          Bucket: INPUT_BUCKET_NAME,
          Key: inputS3Key,
        }),
      );

      if (!object.Body) {
        throw new Error(`S3 object body is empty for job ${jobId}`);
      }

      const raw = await streamToString(object.Body as Readable);
      const input = JSON.parse(raw) as JobInput;
      const text = input.text;

      if (text.trim().toUpperCase() === "FAIL") {
        console.error("intentional failure", { jobId });

        throw new Error(`Intentional failure for job ${jobId}`);
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));

      const result = processText(text);

      await updateJob(jobId, "COMPLETED", { resultJson: result });

      console.log("completed job", { jobId, result });
    } catch (error) {
      console.error("job processing failed", {
        jobId,
        inputS3Key,
        error: error instanceof Error ? error.message : String(error),
      });

      await recordJobFailureAttempt(jobId, error);

      throw error;
    }
  }
};
