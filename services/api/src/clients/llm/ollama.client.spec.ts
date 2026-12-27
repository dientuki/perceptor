// This suite runs the client against a real local server because every way it can
// go wrong is silent: a missing num_ctx lets Ollama cut the prompt and translate without the rules,
// a client that gives up before our own timeout makes every slow array read as an unreachable
// server, and a retry on the wrong cause repeats a hopeless call for minutes. None of those raises
// an error anywhere, and a mocked transport would agree with all of them.
import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import { LlmChatRequest, OllamaClient } from './ollama.client';

type Handler = (
  res: ServerResponse,
  body: string,
  req: IncomingMessage,
) => void;

const ok = (content: string, doneReason = 'stop'): Handler => {
  return (res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        message: { role: 'assistant', content },
        done_reason: doneReason,
      }),
    );
  };
};

const status = (code: number): Handler => {
  return (res) => {
    res.writeHead(code);
    res.end('{"error":"nope"}');
  };
};

describe('OllamaClient', () => {
  const client = new OllamaClient();
  let server: Server;
  let baseUrl: string;
  let handler: Handler;
  let bodies: string[];
  let paths: string[];

  beforeEach(async () => {
    bodies = [];
    paths = [];
    handler = ok('[]');
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        bodies.push(body);
        paths.push(req.url ?? '');
        handler(res, body, req);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const request = (over: Partial<LlmChatRequest> = {}): LlmChatRequest => ({
    baseUrl,
    model: 'gemma',
    system: 'rules',
    texts: ['Hola', 'Adiós'],
    timeoutMs: 2000,
    retries: 2,
    backoffMs: 1,
    ...over,
  });

  it('sends the numbered texts, the context window, temperature 0, no thinking and a schema', async () => {
    handler = ok('[{"n":1,"t":"a"}]');

    await expect(
      client.chat(request({ baseUrl: `${baseUrl}/` })),
    ).resolves.toEqual({ answer: '[{"n":1,"t":"a"}]', cut: false });

    const sent = JSON.parse(bodies[0]);
    expect(paths[0]).toBe('/api/chat');
    expect(sent).toMatchObject({
      model: 'gemma',
      stream: false,
      think: false,
      options: { temperature: 0, num_ctx: 8192 },
      format: { type: 'array', items: { required: ['n', 't'] } },
    });
    expect(sent.messages).toEqual([
      { role: 'system', content: 'rules' },
      {
        role: 'user',
        content: '[{"n":1,"t":"Hola"},{"n":2,"t":"Adiós"}]',
      },
    ]);
  });

  it('reports an answer cut by the length limit as cut', async () => {
    handler = ok('[{"n":1,', 'length');

    await expect(client.chat(request())).resolves.toEqual({
      answer: '[{"n":1,',
      cut: true,
    });
  });

  it('maps 404 to model_not_found without retrying', async () => {
    handler = status(404);

    await expect(client.chat(request())).rejects.toMatchObject({
      key: 'error.subtitleTranslation.model_not_found',
      retryable: false,
    });
    expect(bodies).toHaveLength(1);
  });

  it.each([
    ['a 500', status(500)],
    ['a redirect', status(302)],
    ['a body that is not JSON', ((res) => res.end('<html>')) as Handler],
    [
      'JSON that is not an Ollama answer',
      ((res) => res.end('{"ok":true}')) as Handler,
    ],
    ['a dropped connection', ((res) => res.destroy()) as Handler],
  ])(
    'retries %s within its budget, then provider_unavailable',
    async (_, h) => {
      handler = h;

      await expect(client.chat(request())).rejects.toMatchObject({
        key: 'error.subtitleTranslation.provider_unavailable',
        retryable: true,
      });
      expect(bodies).toHaveLength(3);
    },
  );

  it('answers when a retry succeeds', async () => {
    handler = (res, body, req) =>
      (bodies.length === 1 ? status(500) : ok('[]'))(res, body, req);

    await expect(client.chat(request())).resolves.toEqual({
      answer: '[]',
      cut: false,
    });
    expect(bodies).toHaveLength(2);
  });

  it('maps a refused connection to provider_unavailable', async () => {
    await expect(
      client.chat(request({ baseUrl: 'http://127.0.0.1:1', retries: 0 })),
    ).rejects.toMatchObject({
      key: 'error.subtitleTranslation.provider_unavailable',
    });
  });

  it('waits for late headers up to its own timeout and no global client is involved', async () => {
    const spy = jest.spyOn(global, 'fetch');
    handler = (res, body, req) => {
      setTimeout(() => ok('[]')(res, body, req), 300);
    };

    await expect(client.chat(request())).resolves.toMatchObject({
      cut: false,
    });
    await expect(
      client.chat(request({ timeoutMs: 100, retries: 0 })),
    ).rejects.toMatchObject({
      key: 'error.subtitleTranslation.provider_unavailable',
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('counts the timeout up to the last byte, not only the headers', async () => {
    handler = (res) => {
      res.writeHead(200);
      res.write('{"message":');
    };

    await expect(
      client.chat(request({ timeoutMs: 100, retries: 0 })),
    ).rejects.toMatchObject({
      key: 'error.subtitleTranslation.provider_unavailable',
    });
  });
});
