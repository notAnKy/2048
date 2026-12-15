import { leaderboard } from '../server/live.js';

export const POST = (request: Request) => leaderboard().profile(request);
