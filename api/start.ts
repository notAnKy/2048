import { leaderboard } from '../server/live.js';

export const POST = () => leaderboard().start();
