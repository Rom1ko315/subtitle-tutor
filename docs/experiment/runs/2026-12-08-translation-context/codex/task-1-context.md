Raw E4B output with the CURRENT prompt (controller's reproduction, 2026-12-08), input = 6 Whisper-style lines without punctuation, target first:
[6 lines from the reported video, Whisper style; the source text is not published — only short fragments: 1. «…school however was different it was a fully» 2. «public school as opposed to private school or academy…» 3–6: the next lines of the same passage]
Model answer (only 3 numbers came back):
1. Проходя математику, они понимали, что такое треугольник в школе, однако она была другой - это была полностью
[строка из ролика скрыта при публикации]
[строка из ролика скрыта при публикации]
Use these as BAD cases in the check tests (lines 2 and 3 must be flagged as long, 4-6 as empty; line 1 must NOT be flagged). Note line 2's answer is ~2x its source and line 2's source has "over a hundred" in words, not digits.
