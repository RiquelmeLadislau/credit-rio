import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../src/server/app.js';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__path');

  if (rewrittenPath !== null) {
    parsed.searchParams.delete('__path');
    const cleanSubpath = rewrittenPath.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanSubpath}${qs ? `?${qs}` : ''}`;
  } else if (parsed.pathname.startsWith('/api/index')) {
    const qs = parsed.searchParams.toString();
    req.url = `/api${qs ? `?${qs}` : ''}`;
  }

  return app(req, res);
}
