# Task 11 report (Claude implementer)

Checklist (paths under subtitle-tutor/):
- channel_fit table, IF NOT EXISTS, own module init: server/learning/progress.js `init`; called from server/learning/db.js after pool init.
- saveFit (one row per video, latest verdict): progress.js `saveFit`; [путь вне проекта] stores verdict when body has videoId: server/learning/routes.js (/fit); panel sends videoId/channelId/channel: extension/learning-panel.js fitTick.
- Tiles (EN hours total/week, share week/all, reading hours, channels+topics, mark density per 10 min EN video 30 d, pool active/retired): progress.js `stats`; panel: learning-panel.js `openProgress`.
- Background/reading count as English time (watch_log lang='en'); reading has own tile.
- Pool retired: pool.js `counts()` now {active,total,retired}; pool.test.js updated.
- «возвращался N дней»: reuses review.js `channelDays` (extracted from buildContext, exported); plurals: progress.js `daysWord`, panel `backWord`.
- Per-channel verdict-word line (no advice texts): panel `fitLines`; markdown `journalMarkdown` in routes.js; [путь вне проекта] returns `journal`.
- CEFR chart/history/level tile behind features.assessment (already); also words/mistakes blocks gated behind assessment.
- i18n ru+en: pr_en_hours, pr_share, pr_reading, pr_topics, pr_density(_note), pr_pool(_note), pr_channels, pr_back.
- Export markdown gains «Журнал» section.

Tests: server/test/progress.test.js (9 tests); npm test: 334 pass / 0 fail. e2e: see final message.
Commit: «Волна C, задача 11: журнал «Мой прогресс» (часы, доля, плотность меток, пул) и лог соответствия каналов»

Concerns:
- videoFit needs a profile (adapt.profileFor); with assessment off and no profile, no verdicts are produced/logged, and the panel's fit chip also requires state.profile. Pre-existing coupling.
- Mark density filters marks by kind='video' and lang empty or en*.
- Channels in the journal list = top 10 by revisit days over 60 days; fit counts attached by channel name.

## Fix round
Tests written first; before the fixes 3 failed as expected (density with empty-lang Russian mark, fit join after rename, export without assessment); the other new coverage tests passed immediately.
1. routes.js `markdown()`: level, skill table, history, Практика (words), mistakes gated by `features.assessment`; journal section always.
2. progress.js: empty-lang mark counts only if its video_id has English video watch time.
3. review.js `channelDays` also returns channel_id; progress.js joins fits by channel_id, falls back to name.
4. learning-panel.js fit chip title = verdict word only.
5. Added tests: no data, only reading, only Russian, 60-day boundary, assessment off -> /profile -> /fit row, export gate; removed `assert.ok(routes)`.
Results: progress.test.js 17 pass; npm test 342 pass / 0 fail; e2e see final message.
