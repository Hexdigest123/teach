# Golden set

`example.json` shows the format and has eight illustrative attempts. It is not the golden set
of docs/07. That set needs at least sixty attempts for approved statements, written by people,
in five kinds: `correct`, `correct_unusual`, `false_step` (with `firstFalseStep`), `gap` and
`wrong_conclusion`. Keep it in the repository next to this file as `course.json` once it
exists, and run it with `bun run lean:golden packages/lean/golden/course.json --record`.
