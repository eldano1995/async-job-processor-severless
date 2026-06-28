import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { Construct } from 'constructs';

import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sqs from 'aws-cdk-lib/aws-sqs';

const projectRoot = path.join(__dirname, '../..');

export class AsyncJobProcessorStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const inputBucket = new s3.Bucket(this, 'InputBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const jobsTable = new dynamodb.Table(this, 'JobsTable', {
      partitionKey: {
        name: 'jobId',
        type: dynamodb.AttributeType.STRING,
      },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const deadLetterQueue = new sqs.Queue(this, 'DeadLetterQueue', {
      retentionPeriod: Duration.days(14),
    });

    const mainQueue = new sqs.Queue(this, 'MainQueue', {
      visibilityTimeout: Duration.seconds(10),
      retentionPeriod: Duration.days(4),
      deadLetterQueue: {
        queue: deadLetterQueue,
        maxReceiveCount: 3,
      },
    });
    const dlqMessagesAlarm = new cloudwatch.Alarm(this, 'DlqMessagesAlarm', {
      alarmDescription: 'Alarm when the dead-letter queue has one or more visible messages.',
      metric: deadLetterQueue.metricApproximateNumberOfMessagesVisible({
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    const apiLogGroup = new logs.LogGroup(this, 'ApiFunctionLogGroup', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const apiFunction = new lambdaNodejs.NodejsFunction(this, 'ApiFunction', {
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(projectRoot, 'services/api/src/handler.ts'),
      projectRoot,
      handler: 'handler',
      timeout: Duration.seconds(10),
      memorySize: 256,
      logGroup: apiLogGroup,
      environment: {
        INPUT_BUCKET_NAME: inputBucket.bucketName,
        JOBS_TABLE_NAME: jobsTable.tableName,
        MAIN_QUEUE_URL: mainQueue.queueUrl,
      },
    });
    const apiErrorsAlarm = new cloudwatch.Alarm(this, 'ApiFunctionErrorsAlarm', {
      alarmDescription: 'Alarm when the API Lambda has one or more errors.',
      metric: apiFunction.metricErrors({
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    const workerLogGroup = new logs.LogGroup(this, 'WorkerFunctionLogGroup', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const workerFunction = new lambdaNodejs.NodejsFunction(this, 'WorkerFunction', {
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(projectRoot, 'services/worker/src/handler.ts'),
      projectRoot,
      handler: 'handler',
      timeout: Duration.seconds(30),
      memorySize: 256,
      logGroup: workerLogGroup,
      environment: {
        INPUT_BUCKET_NAME: inputBucket.bucketName,
        JOBS_TABLE_NAME: jobsTable.tableName,
      },
    });
    const workerErrorsAlarm = new cloudwatch.Alarm(this, 'WorkerFunctionErrorsAlarm', {
      alarmDescription: 'Alarm when the Worker Lambda has one or more errors.',
      metric: workerFunction.metricErrors({
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    inputBucket.grants.put(apiFunction);
    inputBucket.grants.read(workerFunction);

    jobsTable.grants.readWriteData(apiFunction);
    jobsTable.grants.readWriteData(workerFunction);

    mainQueue.grants.sendMessages(apiFunction);
    mainQueue.grants.consumeMessages(workerFunction);

    workerFunction.addEventSourceMapping('WorkerQueueEventSource', {
      eventSourceArn: mainQueue.queueArn,
      batchSize: 1,
    });

    const httpApi = new apigatewayv2.HttpApi(this, 'HttpApi', {
      apiName: 'async-job-processor-api',
    });

    const apiIntegration = new integrations.HttpLambdaIntegration(
      'ApiLambdaIntegration',
      apiFunction,
    );

    httpApi.addRoutes({
      path: '/jobs',
      methods: [apigatewayv2.HttpMethod.POST],
      integration: apiIntegration,
    });

    httpApi.addRoutes({
      path: '/jobs/{jobId}',
      methods: [apigatewayv2.HttpMethod.GET],
      integration: apiIntegration,
    });

    new cdk.CfnOutput(this, 'ApiUrl', {
      value: httpApi.url ?? 'unknown',
    });

    new cdk.CfnOutput(this, 'InputBucketName', {
      value: inputBucket.bucketName,
    });

    new cdk.CfnOutput(this, 'JobsTableName', {
      value: jobsTable.tableName,
    });

    new cdk.CfnOutput(this, 'MainQueueUrl', {
      value: mainQueue.queueUrl,
    });

    new cdk.CfnOutput(this, 'DeadLetterQueueUrl', {
      value: deadLetterQueue.queueUrl,
    });
    new cdk.CfnOutput(this, 'ApiLogGroupName', {
      value: apiLogGroup.logGroupName,
    });

    new cdk.CfnOutput(this, 'WorkerLogGroupName', {
      value: workerLogGroup.logGroupName,
    });

    new cdk.CfnOutput(this, 'DlqAlarmName', {
      value: dlqMessagesAlarm.alarmName,
    });

    new cdk.CfnOutput(this, 'ApiErrorsAlarmName', {
      value: apiErrorsAlarm.alarmName,
    });

    new cdk.CfnOutput(this, 'WorkerErrorsAlarmName', {
      value: workerErrorsAlarm.alarmName,
    });
  }
}
