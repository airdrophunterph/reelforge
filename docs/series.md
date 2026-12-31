# Series

One topic, told over several videos that continue each other. The rules come from the owner's own series: Kuwentong Kanto (one story over four episodes), and NEGOSYO, NEGOSYO 2.0 and Gutom Chronicles (a new problem every day, and the end shows the next one).

## Two kinds

- **One story that continues**: every episode breaks off on something somebody says, finds or sees. The next one starts with the direct answer.
- **A new problem each time**: every episode solves its own problem, and its last seconds show the next one.

## From topic to episodes

1. **Plan.** On Create, choose a number under Episodes. The AI decides once who and where stay the same, what question carries the series, and for each episode what it opens with, what happens, what it solves and what it leaves open. The plan can be changed until an episode has started.
2. **Write.** Each episode is an ordinary video. Its writer gets the plan and the real narration of the earlier episodes, not only their plan, so it also follows text a person changed. The first line answers the last line of the episode before. There is no greeting and no recap. The last episode closes the story.
3. **Draw.** Colours and people come from the first episodes, whatever the AI proposes. A scene copies its characters from the finished animation of an earlier episode in the same style.
4. **Settings** (voice, subtitles, length, styles) come from the episode before.

"Make all" makes one episode after another. It stops when one fails or is stopped, and carries on when that one is finished. A video that is already written can become episode 1 (Continue as a series). A finished series can get more episodes. Deleting a series keeps its videos.

If an episode changes after the next one was written, the series page says so and does not rewrite anything by itself.

## In the code

`api/series.go`, tables `series` and `episodes` (`api/migrations/003_series.sql`), `web/components/Series.tsx`, `web/components/Continue.tsx`. Limits: 20 episodes in one request, 60 in one series. An episode can be written only after the one before it has a script.
