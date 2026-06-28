export const handler = async (event: unknown) => {
  console.log('Worker Lambda placeholder received event:', JSON.stringify(event));

  return {
    statusCode: 200,
  };
};
