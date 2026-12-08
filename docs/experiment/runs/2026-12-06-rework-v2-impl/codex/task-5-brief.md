### Task 5: Watch-time journal without the panel (step 3)

Spec: rework plan step 3 + owner decision 1.

Server:
- New table in `learning/db.js`:
  `watch_log(day TEXT, kind TEXT, site TEXT, channel_id TEXT, channel TEXT, video_id TEXT,
  title TEXT, lang TEXT, seconds REAL, PRIMARY KEY(day, kind, site, channel_id, video_id, lang))`
  (`kind` = `video` | `reading`; for non-English rows `video_id` and `title` are stored as `''` —
  only duration and channel). Old `practice` table untouched (and no longer written by new code).
- `POST [путь вне проекта] {items:[{kind, site, channelId, channel, videoId, title, lang, seconds,
  day?}]}` — upsert-add seconds (clamp each item to 0..900); `day` defaults to local date
  (YYYY-MM-DD, local time). Excluded channels: `config.journal.excludeChannels` (array of channel
  ids or names, case-insensitive) → stored with `lang='excluded'`. Music category handled by the
  client (sends `lang:'excluded'`).
- `GET [путь вне проекта]` → `{totalHours, enHours, weekHours, weekEnHours, enShare, weekEnShare,
  byChannel:[{channel, lang, hours}] (last 30 days, top 20)}`; `enShare` = en seconds / all
  non-excluded seconds.
- Unit tests `server/test/journal.test.js` (temp DB): upsert accumulation, clamp, exclusion by
  name and by id, non-English rows stored without video/title, summary math incl. week window.

Extension:
- `yt_main.js`: on every player response (initial + `yt-navigate-finish`) post
  `window.postMessage({__subtitleTutor:'yt-meta', videoId, audioLang, channelId, channel, title,
  category})` — channelId/channel/title/category from `videoDetails` and
  `microformat.playerMicroformatRenderer`; `audioLang` from the existing `audioLang(pr)`
  (fall back to `null`). Independent from the transcript fetch.
- `extension/lib/watch.js` (pure, tested from node): `createWatchAccumulator()` with
  `tick({nowMs, playing, muted, volume, rate, visible})` → adds real elapsed seconds only when
  playing && !muted && volume>0 && rate>0; ignores gaps >5 s between ticks (sleep / throttled
  tabs); `drain()` returns and resets accumulated seconds. Plus `classifyLang(meta, cfg)` →
  `'excluded'` for category `Music` or excluded channel, else normalized 2-letter audio lang, else
  `'unknown'`.
- `content.js`: in the frame owning the main video, every 1 s call `tick` (independent of the
  panel — it must work with the panel closed); every 30 s and on video change/pagehide send
  `{type:'cs:watch', item}` to background. On YouTube use the latest `yt-meta` (top frame) for
  channel/lang; elsewhere `site = location.hostname`, channel = hostname, lang = `<html lang>`
  2-letter or `'unknown'`.
- `background.js`: on `cs:watch` check the sender tab is not muted (`tab.mutedInfo.muted`) → if
  muted drop; append items to a queue in `chrome.storage.session` immediately (the worker may die
  any moment) and flush with `POST [путь вне проекта]` from a `chrome.alarms` alarm every 1 min (add the
  `alarms` permission) and opportunistically when the queue has ≥10 items; on failure keep the
  queue. content.js also flushes on `pause`, `visibilitychange` (hidden) and `pagehide`.
- Panel: a single line at the top of «Мой прогресс» and in the panel footer:
  «Английский: N ч всего · M ч за неделю · доля K%» from `[путь вне проекта]` (refresh every 5 min).
- Node tests `server/test/watch-lib.test.js` for `extension/lib/watch.js` (pause, mute, volume 0,
  gap >5 s ignored, rate 1.25 counts wall-clock seconds, Music excluded, excluded channel).

Acceptance: unit tests pass; manual check left for the owner (video of known length → minute
accuracy; 5-min pause → no time; music channel → not counted).

