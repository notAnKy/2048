import { leaderboard } from '../server/live.js';

export const GET = () => leaderboard().top();
export const POST = (request: Request) => leaderboard().save(request);
