# Roadmap

## Working

**The four question types** — vocab reading, kanji writing, fill in the blank,
listening — over a shared `QuizFrame`. A definition per type lives in
`src/quizzes/definitions.tsx`, so a screen can mix them.

**One way to study.** Practice is the front door and the app opens on it. A
round is what the schedule says is due, most overdue first, then new material at
the ration the pacer has set, then, once both run out, words already met rather
than a screen saying there is nothing to do. The question type alternates
throughout, and each question arrives exactly as it would have in its own mode,
with the same scheduling behind it and the same interval after it. It opens on a
count rather than a question, and ends on what the round did to the ration. A
silent variant drops listening, for a bus or a shared room.

Unseen material only ever enters through the ration. The tail of a round is
drilling, not introduction, and letting it introduce words would make the ration
decorative. `src/domain/practiceQueue.ts` is where that is enforced and argued.

This replaced Today's Session, which stopped dead when the schedule was clear
and so offered eight items a day against a real backlog, and Random, which kept
going but ignored the schedule. They were one screen described from two ends.

**Three input methods**, behind one interface that hands the quiz a string and
tells it nothing about how the string was made: keyboard, handwriting, and
multiple choice with distractors scored for confusability.

**Adaptive scheduling.** FSRS with per-review-mode weights fitted from a review
log, held-out-validated so a bad fit is never adopted, and response-time
thresholds learnt per question type and input method. `Tools → Scheduler` shows
the calibration curve. A year of studying is simulated in the test suite
against a learner who forgets on a curve FSRS does not assume — because the
scheduler's real job is a feedback loop, and a loop can be wrong in ways no
single call is.

**The old CLI's scores**, imported once from `scores.txt` — 6,328 real streaks
out of 16,769 stored numbers (37.7%), with nothing invented for the rest. The
figure here used to say 1,117, which was measured from a stale export before
the real one turned up; regenerating the seed and counting says 6,328.

**Progress.** Per-level bars — the CLI's startup dashboard — measured by
stability rather than by a count of correct answers, so a full bar means "you
would still know this next month" rather than "you have answered this a lot".
Plus streaks and an eight-week activity strip.

**Browse, with the schedule on it.** Every kanji and word by level, each row
carrying when it is next coming round — the soonest of the memories an item
has, since a word is scheduled separately for reading and for producing it.

**About & credits**, carrying the attribution the licences require to the
people actually using the app, plus a plain statement of what is stored where.

**Its own look.** The palette is measured from the icon — washi paper
`#faf4ea`, sumi ink `#121f2e`, a vermilion seal `#d74030` — and every piece of
text on every screen is checked against WCAG AA by `npm run ui`, in both
themes, rather than by eye.

**Reachable on a phone.** The answer field, the primary button and "I don't
know" travel together in one dock that clears the on-screen keyboard, measured
from `visualViewport` for the browsers that do not resize their layout viewport
when an IME opens.

**A miss costs a rehearsal.** The answer has to be written out once before the
question is left behind — marked by the same function that marked the question,
so it can never be stricter, and recorded nowhere, because it is rehearsal
rather than evidence.

**A session that grows.** The new-item ration is earned from finishing sessions
accurately rather than measured from throughput, which cannot work: throughput
is measured from the reviews you did and the session decides how many you were
offered, so the loop's input was its own output and eight was a fixed point.

**Rationed sticking points.** Items failed often relative to how often they
have come up are capped at three a session, so the tail of things you cannot
learn stops crowding out the things you can, and Progress names them. Not
suspended: this corpus is the JLPT lists, and burying a word would be burying
the syllabus.

**Handwriting for every character in the corpus.** 2,211 of 2,211. Kanji
Canvas publishes 2,006; the rest are generated from KanjiVG at build time, and
41 of the published ones are corrected from it where their stroke count was
wrong. Measured over the whole corpus against ideal strokes: the right
character comes first 96.7% of the time and is offered at all 99.9% — 乙 and 肉
are the two it cannot find, and the "type it instead" button is there for
them.

**Updates that arrive.** A new build installs and waits rather than taking
control mid-quiz; the page offers it and "Later" means later. `npm run offline`
drives that hand-off end to end — offered, waiting, applied, old cache dropped
— because a worker that deliberately does not take over on its own leaves
someone on a stale bundle indefinitely if the offer is broken, and nothing says
so.

**Offline, checked.** 3.65 MB precached: the bundle (0.93), the decks (1.14),
the sentence packs (1.35) and the icons. Handwriting's 1.61 MB of patterns is
deliberately *not* precached and is cached on first use instead. `npm run offline` proves it by starting a server,
priming the cache, **stopping the server** and reloading — Playwright's own
offline emulation does not apply to service-worker fetches, so a check built on
it passes while proving nothing.

**The CLI retired.** `kanji-practice-app`'s README now opens with a notice
pointing here; `pip install pjapp` still works and the repository stays up.

**Common words first.** Every word carries a commonness tier from JMdict
(`data/commonness.json`); new words are introduced common-before-obscure; the
unscheduled practice draw is weighted by tier and by how shaky a memory is
instead of uniform; 338 everyday words were added (`data/Vocab-extra.csv`) and 26
poor entries left out. The measurements and reasoning are in
[WORD-SELECTION.md](WORD-SELECTION.md).

**The backlog buffer and Nexo's plan (2026-12-11).** After a three-month
break the queue read 5,628 due. `src/domain/backlog.ts` turns that into a day:
vocabulary twins (reading and writing of one word) are offered one side at a
time; memories more than 60 days overdue with recall under 0.2 are parked and
come back through the new-item ration, N5 first; the rest above three days of
work is held and released at a daily rate (Nexo's `maxItems` when it sets a
plan, else the falls-due rate clamped to 30 to 120), N5 first, kanji before
vocabulary, most stable first. No FSRS state is touched, and the release is
computed from `settings/kanjibaBuffer` rather than written into due dates.
Every count, the practice queue and pacing read the buffered day. Practice
obeys `eco/plan` and shows a calm "Today's plan done" with a way to keep going;
Progress has a Backlog section with Undo. The Nexo summary carries the
contract's v1.1 fields (CONTRACT section 10).

**Sticking points (2026-12-24).** Each row on Progress opens a study sheet: the
item, what it gets mixed up with side by side, its parts, words and sentences,
and a memory note. "Fix these" drills up to eight of them, each with one thing it
is mixed up with, and brings a miss back three questions later, twice at most.
`src/domain/confusions.ts` finds the mix-ups, `src/domain/lookalikes.ts` says
where two kanji differ, `src/domain/fixDrill.ts` builds the round. It is extra
practice like the drill of the misses: same calls, no say in the ration, and
parked items are never asked. Notes are one document,
`settings/kanjibaNotes`, one read when it is opened. The review log does not
hold the text of an answer, so the wrong answers behind "You answered this" are
kept in localStorage on the device that saw them (`src/storage/wrongAnswers.ts`)
and start from that day. `public/lookalikes/kanji.json` is precached, 126 kB.

## Next

- **Kana-only words.** 1,196 words from the JLPT list the deck came from are
  written in kana only (あっさり, ドラマ). The reading question cannot be asked
  of them, so they need a quiz change before they can come in. Plan: [KANA-WORDS-PLAN.md](KANA-WORDS-PLAN.md).
- **A better bank source.** JMdict's bands are newspaper-shaped, which is why only
  338 of 1,072 candidates survived review. Jiten's frequency lists (CC BY-SA 4.0)
  are drawn from anime, drama and novels and would suit better; their CSV links
  could not be found from here.


Beyond that, the list above is what has been built and, where a claim
here is checkable, checked — the numbers in it were re-measured rather than
remembered, which is how the score count turned out to be wrong by a factor of
five and the precache size out of date.

Worth doing when there is reason to:

- **Virtualise Browse** if it ever becomes a screen people scroll rather than
  search. It renders the first 300 matches today.
- **Fewer bytes on first load.** 780 kB (237 kB gzipped), of which
  @firebase/firestore and @firebase/auth are 473 kB. Browse, Progress, Tools and
  the optimiser load on demand, and re2js, which firestore hard-depends on for
  queries this app never writes, is aliased to `src/shims/re2js.ts`.
- **Name the Tatoeba author on the sentence reveal.** `public/tatoeba-authors.json`
  (built by `scripts/build-sentence-authors.mjs`, never by rebuilding a pack)
  maps each sentence id to its author; About links it today. Showing "by
  <user>" beside each sentence is a small change in `src/quizzes/definitions.tsx`.
- **An update cadence for the JMdict data.** About states the refresh
  procedure and the build date (7 October 2026); how often to run it is open.
- **Trace `data/Kanji.csv`.** Its source is unrecorded, which About says.
