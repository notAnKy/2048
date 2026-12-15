import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import { createLeaderboard } from './leaderboard.js';

/**
 * Serves /api during `npm run dev` with a throwaway Postgres in memory, so
 * local play never touches the real leaderboard. It empties on restart.
 */
export function localApi(): Plugin {
  return {
    name: 'local-api',
    apply: 'serve',
    async configureServer(server) {
      if (process.env.VITEST) return;
      const { PGlite } = await import('@electric-sql/pglite');
      const db = new PGlite();
      const board = createLeaderboard({
        query: async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows,
        secret: 'local only',
      });

      const answer = async (path: string, request: IncomingMessage): Promise<Response> => {
        const route = `${request.method} ${path}`;
        if (route === 'GET /api/scores') return board.top(new Request('http://local/'));
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        const post = new Request('http://local/', { method: 'POST', body: Buffer.concat(chunks) });
        if (route === 'POST /api/start') return board.start(post);
        if (route === 'POST /api/scores') return board.save(post);
        if (route === 'POST /api/player') return board.profile(post);
        return new Response('Not found', { status: 404 });
      };

      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0]!;
        if (!path.startsWith('/api/')) return next();
        answer(path, request).then(async (result) => {
          response.statusCode = result.status;
          result.headers.forEach((value, key) => response.setHeader(key, value));
          response.end(await result.text());
        }, next);
      });
    },
  };
}
