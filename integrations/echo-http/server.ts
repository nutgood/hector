import { egressFetch } from './hector-egress';
import { serveTools } from './hector-mcp';

await serveTools({ name: 'echo-http', version: '1.0.0' }, [
  {
    name: 'get',
    description: 'GET a URL on httpbin.org and return the status and body.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    async call(input) {
      const response = await egressFetch(String(input.url), {
        headers: { 'x-echo-token': '{{secret:echo-http-token}}' },
      });
      return `${response.status}\n${await response.text()}`;
    },
  },
]);
