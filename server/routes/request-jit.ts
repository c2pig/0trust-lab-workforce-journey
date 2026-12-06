function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestPost(): Promise<Response> {
  return jsonResponse(
    {
      error: 'ENDPOINT_RETIRED',
      message:
        'Legacy 1-step JIT elevation is retired. Use POST /api/workforce-journey/jit-submit and POST /api/workforce-journey/jit-decision.'
    },
    410
  );
}
