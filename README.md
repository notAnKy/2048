# 2048

Slide the tiles, join matching numbers and make 2048. A fast, warm take on the classic puzzle, with a monthly leaderboard and no sign-up.

**[Play it here](https://2048-gamma-seven.vercel.app)**

![The game on a desktop, with tiles from 2 up to 1024](docs/game.png)

## Three ways to play

- **Classic:** relax, with up to 20 undos.
- **Ranked:** no undo. Play until no moves are left, then save your score with a nickname.
- **Daily Challenge:** everyone gets the same game each day, and one try. A new one starts at midnight UTC.

### Daily twists

Each Daily Challenge has one twist, explained on a card before the first move:

| Twist | What happens |
| --- | --- |
| 🦈 The Shark | Every few moves it bites the marked square. A bite on an empty square earns +50. |
| 🪨 The Rock | A stone blocks one square. Join two tiles next to it to break it for +100. |
| 🚫 No arrow | One direction does nothing all day. |
| ⭐ Golden tiles | Every few new tiles one is golden, and joining it scores triple. |

The server picks the twist and its details for each day, so nobody knows tomorrow's, and two days in a row never share one. Stars mark the biggest tile: ⭐ 256, ⭐⭐ 512, ⭐⭐⭐ 1024.

## Features

- Smooth sliding tiles that never make a fast player wait
- Arrow keys, WASD (ZQSD on AZERTY keyboards) or swipes
- Leaderboards for today's challenge, this month and all time
- Your game is still there after a refresh
- Light and dark mode, and soft keyboard-style sounds (off until you turn them on)
- Works with a keyboard, a screen reader and reduced-motion settings
- Tiny: about 9 KB of compressed JavaScript

| Leaderboard | Dark mode |
| --- | --- |
| ![The monthly leaderboard, showing sample players](docs/leaderboard.png) | ![The game in dark mode](docs/dark.png) |

<img src="docs/phone.png" alt="The game on a phone" width="300">

## Fair play

There are no accounts, so the server does the checking:

- **Scores are never trusted.** The server deals each ranked game with a signed ticket. At the end the browser sends its moves, and the server replays them to work out the score itself.
- **Impossible speed is refused,** and key presses made by scripts in the page are ignored.
- **One browser, one player.** The first browser to save a name owns it. Players can change their name once a week and keep their scores, and a one-time recovery code brings both to another device. After three months without playing, the name and its scores are deleted.
- **Games cannot be passed around.** Only the browser that started a ranked game can save it.
- **Requests and new names are limited** per network, and nicknames are filtered for hate, violence and scams.
- **The database stays small.** Only the best game of each player is kept for each month.

## Built with

TypeScript, Vite and plain CSS, with no framework. The leaderboard runs on Vercel Functions with a Neon Postgres database.

## Run it yourself

You need Node.js 22 or newer.

```sh
npm install
npm run dev
```

Local play uses a temporary in-memory database, so you don't need to set anything up and you never touch the real leaderboard.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the game and a local leaderboard |
| `npm test` | Runs the tests |
| `npm run build` | Checks the types and builds the site |

To put your own copy online, import the repository on Vercel and connect a Neon database to it. The tables are created on first use.

## Where things are

| Path | What is there |
| --- | --- |
| `src/engine.ts` | The rules of the game and the daily twists, shared by the browser and the server |
| `src/board.ts` | Drawing and animating the tiles |
| `src/main.ts` | Modes, saving and the screens |
| `server/leaderboard.ts` | Dealing ranked games and checking scores |
| `server/daily.ts` | The Daily Challenge |
| `server/players.ts` | Names, name changes and recovery codes |
| `server/words.ts` | Words that are not allowed in nicknames |
| `api/` | The addresses the browser talks to |

## Credits

Inspired by the original [2048](https://github.com/gabrielecirulli/2048) by Gabriele Cirulli. Set in [Bagel Fat One](https://fonts.google.com/specimen/Bagel+Fat+One) and [Figtree](https://fonts.google.com/specimen/Figtree).
