/**
 * Eine Engine zum Testen: startet wie `llama-server`, füllt aber nur das
 * gewünschte Formular aus. Was sie in ein Feld schreibt, verrät der Wunsch.
 */
import http from 'node:http';

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const key = process.env.LLAMA_API_KEY;
const startedAt = Date.now();

if (process.env.FAKE_LLAMA_GPU === 'broken' && !args.includes('--device')) {
  process.exit(3);
}

function fill(schema, root = schema) {
  if (schema.$ref) {
    return fill(root.$defs[schema.$ref.split('/').pop()], root);
  }
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  const option = (schema.anyOf ?? schema.oneOf)?.[0];
  if (option) return fill(option, root);
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([name, value]) => [
          name,
          fill(value, root),
        ]),
      );
    case 'array':
      return Array.from({ length: schema.minItems ?? 0 }, () =>
        fill(schema.items, root),
      );
    case 'string':
      return 'Testlauf';
    case 'integer':
    case 'number':
      return schema.minimum ?? 0;
    case 'boolean':
      return false;
    default:
      return null;
  }
}

http
  .createServer((request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.url === '/health') {
      const isUp = Date.now() - startedAt > 300;
      send(isUp ? 200 : 503, { status: isUp ? 'ok' : 'loading model' });
      return;
    }
    if (request.headers.authorization !== `Bearer ${key}`) {
      send(401, { error: 'Schlüssel fehlt' });
      return;
    }
    const parts = [];
    request.on('data', (part) => parts.push(part));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(parts).toString());
      const { schema } = body.response_format.json_schema;
      const said = JSON.stringify(body.messages.at(-1));
      const form = fill(schema);
      // „ruhiger“ im Satz kreuzt „calmer“ an, so wie ein echtes Modell.
      if (Array.isArray(form.changes) && /ruhiger/.test(said)) {
        form.changes = ['calmer'];
      }
      setTimeout(
        () => {
          send(200, {
            choices: [{ message: { content: JSON.stringify(form) } }],
          });
        },
        Number(process.env.FAKE_LLAMA_DELAY ?? 400),
      );
    });
  })
  .listen(Number(option('--port')), option('--host'));
