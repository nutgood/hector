import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildOpenApi } from '../services/api/src/openapi/document';
import { routeSpecs } from '../services/api/src/routes/index';

const root = dirname(import.meta.dir);
const target = join(root, 'docs', 'api', 'openapi.json');
const document = buildOpenApi(routeSpecs, { title: 'Hector API', version: '0.0.0' });

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
console.log(`wrote ${target}`);
