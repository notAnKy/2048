import { leaderboard } from '../server/live.js';

export const GET = (request: Request) => leaderboard().top(request);
export const POST = (request: Request) => leaderboard().save(request);
