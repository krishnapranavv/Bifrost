import { parsePort } from './config.js';

const port = parsePort(process.env.PORT);
console.log(`Bifrost configured for port ${port}`);
