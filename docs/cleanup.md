# Cleanup

To destroy the deployed AWS resources:

```bash
cd infra
npx cdk destroy
```

This removes the CloudFormation stack and the resources managed by CDK.

Important notes:
- The S3 bucket is configured with autoDeleteObjects: true for learning convenience.
- The stack uses RemovalPolicy.DESTROY for easier cleanup.
- These settings are appropriate for a disposable learning project, but not for production data.
- If messages remain in the SQS queues, they will be removed when the stack is destroyed.
- If CloudWatch log groups are configured with RemovalPolicy.DESTROY, they will also be deleted.
