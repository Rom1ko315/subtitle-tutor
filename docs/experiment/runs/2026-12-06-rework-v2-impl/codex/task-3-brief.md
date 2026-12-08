### Task 3: Quiet mode (step 1)

Spec: rework plan step 1. Everything behind flags in `server/config.json → features`:

```json
"features": {
  "companionMode": false,
  "proactive": false,
  "assessment": false,
  "recheck": false,
  "quiz": false,
  "evalTracking": false,
  "dualSubtitles": false
}
```

The panel reads them from `GET /settings` (merged config). Requirements:
- Default panel mode `quiet` (`sidepanel.js DEFAULTS.mode`); if a stored setting says `companion`
  while `features.companionMode` is false → treat as quiet. The 🔔/🔕 button `#btnHush` and
  `#hushChip` are hidden when `companionMode` is false. `/proactive` is never called when
  `features.proactive` is false (also guard server-side: `/proactive` returns `{skipped:true}`).
- No first-run assessment banner, no resume-test banner, no recheck / due / fullTest / change
  banners or 🎉 messages when `assessment`/`recheck` are false (guard in `learning-panel.js
  renderBanners` and server `GET [путь вне проекта]` returns `recheck: null` when recheck is off).
  Level: if there is no profile, the server silently creates a self profile with choice `subs`
  («смотрю с субтитрами») on first `GET [путь вне проекта]`; settings get one select «Мой уровень:
  простое / с субтитрами / без субтитров» that posts `[путь вне проекта]` (this is the only level UI).
- `#btnQuiz` hidden and `quiz()` no-op when `quiz` is false.
- `evalTracking` false → the chat system prompt does not contain the `[LEARNER PROFILE]`/`eval`
  instruction (`prompts.learnerSection` not appended), `REPLY_SCHEMA.eval` not requested,
  `passive.recordEval` / `noteUtterance` not called, `levelNote` recheck hints and `REASSESS_RE`
  forced `open_assessment` disabled.
- `dualSubtitles` false → translation lines under each transcript line are off by default (the
  `paneTrans` default becomes off; an explicit user toggle still works). Translate one line on
  click on the line (existing click handler if any; otherwise add: click on `.ln` text with Alt or a
  small «⇄» on hover → `[путь вне проекта]` for that one line, shown under it for 5 s).
- Unit tests (`server/test/quiet.test.js`): prompt built with `evalTracking:false` has no
  `"eval"`/`LEARNER PROFILE`; `[путь вне проекта]` (call the route handler or start the app module
  in-process with a temp DB) returns `recheck:null` and auto-creates the `subs` profile;
  `/proactive` returns skipped.

Acceptance: tests pass; grep shows every old feature still present in code (not deleted).

