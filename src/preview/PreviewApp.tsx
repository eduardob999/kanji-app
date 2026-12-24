import { useEffect, useRef, useState } from 'react';
import { AboutPanel } from '../components/AboutPanel';
import { WordListPanel } from '../components/WordListPanel';
import { AccountPanel } from '../components/AccountPanel';
import { BrowsePanel } from '../components/BrowsePanel';
import { InputMethodPanel } from '../components/InputMethodPanel';
import { ProgressPanel } from '../components/ProgressPanel';
import { useTheme } from '../hooks/useTheme';
import { useFitToBox } from '../hooks/useFitToBox';
import { AppearancePanel } from '../components/AppearancePanel';
import { SchedulerPanel } from '../components/SchedulerPanel';
import { SoundPanel } from '../components/SoundPanel';
import { SignInScreen } from '../components/SignInScreen';
import { SyncBadge } from '../components/SyncBadge';
import { AudioPanel } from '../quizzes/AudioPanel';
import { FillInPanel } from '../quizzes/FillInPanel';
import { KanjiWritingPanel } from '../quizzes/KanjiWritingPanel';
import { PracticePanel, RationNote } from '../quizzes/PracticePanel';
import { RoundRecap, type RoundResult } from '../quizzes/RoundRecap';
import { duesFrom } from '../domain/studyStats';
import { TabIcon } from '../components/TabIcon';
import { FixPanel } from '../quizzes/FixPanel';
import { VocabReadingPanel } from '../quizzes/VocabReadingPanel';
import { AnswerInput } from '../input/AnswerInput';
import { AHEAD_SUFFIX, BACKLOG_SUFFIX, EMPTY_SUFFIX, PLANDONE_SUFFIX, previewEntries, previewHistory, previewUser } from './fixtures';
import { EcoPreview } from './EcoPreview';
import { BackToNexo } from '../eco/BackToNexo';
import { StrokeOrder } from '../components/StrokeOrder';
import type { StudyItem } from '../domain/items';

/**
 * The answer inputs on their own.
 *
 * Handwriting and multiple choice only appear once chosen in a profile, which
 * the harness has no way to set — and they are the two most layout-sensitive
 * things in the app: a canvas that has to stay square and a candidate row that
 * wraps. Rendering them directly is the only way to look at them.
 */
function InputPreview({ method }: { method: 'handwriting' | 'choice' }) {
  const [value, setValue] = useState('');
  // The same fitting QuizFrame does, so the candidate row squeezing the
  // prompt looks here the way it looks in a real question.
  const promptRef = useRef<HTMLDivElement>(null);
  useFitToBox(promptRef, method);
  return (
    <section className="card quiz">
      <div className="quiz__prompt" ref={promptRef}>
        <p className="quiz__readings" lang="ja">
          ド・ト・つち
        </p>
        <p className="quiz__gloss">soil; earth; ground; Turkey</p>
      </div>
      <div className="quiz__dock">
        <AnswerInput
          method={method}
          value={value}
          onChange={setValue}
          onSubmit={() => {}}
          disabled={false}
          placeholder="The character"
          {...(method === 'choice' ? { choices: ['土', '士', '工', '干'] } : {})}
        />
        {/* The real dock's action row, so the two layout-sensitive inputs are
            checked against it rather than against a lone Check button. */}
        <div className="quiz__actions">
          <button type="button" className="button button--ghost button--small">
            I don’t know
          </button>
          <button type="button" className="button button--primary button--block">
            Check
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * The kanji-writing reveal with a fixed character.
 *
 * The real reveal (the writing screen, then "I don't know") shows whichever
 * kanji the planner picks, which is fine for checking it works and useless for
 * comparing frames of the animation. This one is always 漢, 13 strokes.
 */
function StrokePreview() {
  const promptRef = useRef<HTMLDivElement>(null);
  useFitToBox(promptRef, 'strokes');
  return (
    <section className="card quiz">
      <div className="quiz__prompt" ref={promptRef}>
        <p className="quiz__readings" lang="ja">
          カン
        </p>
        <p className="quiz__gloss">Sino-; China</p>
      </div>
      <p className="verdict verdict--wrong" role="status">
        漢
      </p>
      <div className="quiz__reveal">
        <StrokeOrder character="漢" />
      </div>
    </section>
  );
}

/**
 * The recap with a made-up round: reaching the real one means answering every
 * question. Real corpus entries, including the longest readings and meaning in
 * it, because the misses list is where a long entry lands.
 */
function RecapPreview({ misses }: { misses: number }) {
  const items: StudyItem[] = [
    { id: '憂鬱|ゆううつ', word: '憂鬱', reading: 'ゆううつ', meaning: 'depression; melancholy; dejection; gloom' },
    { id: '代', kanji: '代', readings: ['ダイ', 'タイ', 'か.わる', 'かわ.る', 'か.わり', '-が.わり', 'か.える', 'よ', 'しろ'], meaning: 'substitute; change; convert; replace; period; age; counter for decades of ages, eras, etc.; generation; charge; rate; fee' },
    { id: '誕生日|たんじょうび', word: '誕生日', reading: 'たんじょうび', meaning: 'birthday' },
    { id: '土', kanji: '土', readings: ['ド', 'ト', 'つち'], meaning: 'soil; earth; ground; Turkey' },
  ];
  const results: RoundResult[] = Array.from({ length: 15 }, (_, i) => {
    const item = items[i % items.length]!;
    const kanji = 'kanji' in item;
    return {
      question: {
        quiz: kanji ? 'kanji-writing' : i % 8 < 4 ? 'vocab-reading' : 'fill-in',
        mode: kanji ? 'kanji' : 'vocab-reading',
        level: '3',
        item: { ...item, id: `${item.id}${i < 4 ? '' : i}` },
        state: null,
        overdueDays: 0,
      },
      correct: i >= misses,
      given: i % 2 === 0 ? 'ゆうつ' : '',
      elapsedMs: 9_000 + i * 700,
    };
  });
  return (
    <RoundRecap
      results={results}
      dues={duesFrom(previewEntries(), undefined)}
      history={previewHistory()}
      note={<RationNote offered={15} right={15 - misses} wrong={misses} appetite={8} />}
      onAgain={() => {}}
      onDrill={() => {}}
    />
  );
}

/**
 * A way to look at every screen without signing in.
 *
 * The app is behind Google auth, so a headless browser sees the splash and
 * nothing else — which means layout can only be checked by holding a phone.
 * This route renders the real panels, with the real stylesheet, at whatever
 * viewport the browser is set to.
 *
 * Dev only. `main.tsx` gates on `import.meta.env.DEV`, which is a compile-time
 * constant, so none of this reaches a production bundle.
 *
 * Firestore is not configured here and its reads fail rather than hang — the
 * storage layer already falls back to an empty snapshot for exactly that case.
 * An empty review history is a real state worth checking anyway: it is what a
 * new account sees, and unseen items still produce questions, so the quiz
 * screens populate.
 */

const SCREENS = {
  practice: ['Practice', () => <PracticePanel user={previewUser} />],
  'practice-silent': ['Practice (silent)', () => <PracticePanel user={previewUser} silent />],
  sync: [
    'Sync states',
    () => (
      /*
       * All three at once, because in the app each appears only in a condition
       * the harness cannot create: "syncing" needs a write in flight, "synced"
       * needs a server round trip, and this build has no Firestore at all. Two
       * of the three had therefore never been measured, and the amber one was
       * under AA in the light theme.
       */
      <section className="card">
        <h1 className="card__title">Sync</h1>
        <div className="quiz__afterthoughts">
          <span className="topbar__status">offline</span>
          <span className="topbar__status topbar__status--pending">saving</span>
        </div>
        <div className="quiz__afterthoughts">
          <SyncBadge online fromCache={false} hasPendingWrites />
          <SyncBadge online fromCache hasPendingWrites={false} />
          <SyncBadge online={false} fromCache hasPendingWrites={false} />
          <SyncBadge online fromCache={false} hasPendingWrites={false} />
        </div>
      </section>
    ),
  ],
  summary: [
    'Session done',
    () => <RecapPreview misses={2} />,
  ],
  'summary-clean': ['Session done, nothing missed', () => <RecapPreview misses={0} />],
  'summary-rough': ['Session done, many missed', () => <RecapPreview misses={8} />],
  reading: ['Vocab reading', () => <VocabReadingPanel user={previewUser} />],
  writing: ['Kanji writing', () => <KanjiWritingPanel user={previewUser} />],
  fill: ['Fill in the blank', () => <FillInPanel user={previewUser} />],
  fix: ['Sticking points', () => <FixPanel user={previewUser} />],
  audio: ['Listening', () => <AudioPanel user={previewUser} />],
  browse: ['Browse', () => <BrowsePanel user={previewUser} />],
  progress: ['Progress', () => <ProgressPanel user={previewUser} />],
  scheduler: ['Scheduler', () => <SchedulerPanel user={previewUser} />],
  input: ['Input method', () => <InputMethodPanel user={previewUser} />],
  appearance: ['Appearance', () => <AppearancePanel user={previewUser} />],
  sound: ['Sound', () => <SoundPanel user={previewUser} />],
  account: ['Account', () => <AccountPanel user={previewUser} />],
  suggest: ['Send a word list', () => <WordListPanel />],
  about: ['About', () => <AboutPanel />],
  eco: ['Nexo summary', () => <EcoPreview />],
  strokes: ['Stroke order', () => <StrokePreview />],
  handwriting: ['Handwriting input', () => <InputPreview method="handwriting" />],
  choice: ['Multiple choice input', () => <InputPreview method="choice" />],
  signin: ['Sign in', () => <SignInScreen />],
} as const satisfies Record<string, readonly [string, () => React.ReactNode]>;

type ScreenKey = keyof typeof SCREENS;

/** Which tab is lit, where it is not Study. */
const TAB_OF: Partial<Record<ScreenKey, string>> = {
  browse: 'Browse',
  progress: 'Progress',
  scheduler: 'Tools',
  input: 'Tools',
  appearance: 'Tools',
  sound: 'Tools',
  account: 'Tools',
  suggest: 'Tools',
  about: 'Tools',
};

/** Screens the app shows without the shell around them. */
const BARE = new Set<ScreenKey>(['signin']);

function screenFromHash(): ScreenKey | null {
  const raw = window.location.hash.replace(/^#\/preview\/?/, '').replace(/\?.*$/, '').trim();
  // `practice-empty` is `practice` rendered against a brand-new account and
  // `practice-ahead` is the same screen with the queue cleared; the storage
  // layer reads the suffix, so all this has to do is find the screen.
  const suffix = [EMPTY_SUFFIX, AHEAD_SUFFIX, BACKLOG_SUFFIX, PLANDONE_SUFFIX].find((end) => raw.endsWith(end));
  const key = suffix ? raw.slice(0, -suffix.length) : raw;
  return key in SCREENS ? (key as ScreenKey) : null;
}

export function PreviewApp() {
  const [screen, setScreen] = useState<ScreenKey | null>(screenFromHash);

  /*
   * `?bare=1` drops the harness's own furniture.
   *
   * The status chip is here so the audit can measure a header carrying one, as
   * the real app's header does most of the time. It is also the one thing in
   * these screenshots that is not the app, which starts to matter when the
   * screenshots are the deliverable: a picture of Kanjiba for somebody deciding
   * whether to install it should not have the word "saving" pinned to it.
   */
  const bare = new URLSearchParams(window.location.search).has('bare');
  // The harness paints itself the same way the app does — at the default hue,
  // so a screenshot is of the app's own blue arriving through the same path the
  // learner's choice will.
  useTheme(undefined, undefined);

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (!screen) {
    return (
      <main className="screen">
        <div className="content">
          <section className="card">
            <h1 className="card__title">Preview</h1>
            <p className="card__body">
              Every screen, without signing in. Dev builds only.
            </p>
            <ul className="menu">
              {(Object.keys(SCREENS) as ScreenKey[]).map((key) => (
                <li key={key}>
                  <a className="menu__item" href={`#/preview/${key}`}>
                    <span className="menu__title">{SCREENS[key][0]}</span>
                    <span className="menu__chevron" aria-hidden="true">
                      →
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
    );
  }

  const [, render] = SCREENS[screen];

  /*
   * Screens that are their own screen.
   *
   * Sign-in renders `<main class="screen screen--centred">` itself, because in
   * the app it *is* the whole page: there is no shell before you are signed in,
   * no tab bar, no header. Wrapping it in the shell here nests a 100dvh screen
   * inside another one, under a header, above a tab bar — a page 173px taller
   * than the window at every width, which the audit then reported as a layout
   * failure on a screen that has none.
   *
   * The harness must be exactly as hard on a layout as the app is. This file
   * already carries that lesson once, about a header chip that wrapped: "a
   * harness that is harder on the layout than the app is not testing the app".
   */
  if (BARE.has(screen)) return render();

  // The same shell chrome the real app puts around a panel, so what is
  // screenshotted includes the padding and the tab bar that a panel actually
  // sits between.
  return (
    <div className="screen">
      <header className="topbar">
        <span className="topbar__where">{SCREENS[screen][0]}</span>
        <BackToNexo />
        {/*
          One chip, because the real header shows at most one — and rendering
          both wrapped the header onto a second line at 360px, which took
          eleven pixels off the handwriting screen and failed the audit. A
          harness that is harder on the layout than the app is not testing the
          app. The other state is measured on the Sync screen instead.
        */}
        {bare ? null : <span className="topbar__status topbar__status--pending">saving</span>}
      </header>
      <main className="content" id="main">
        {render()}
      </main>
      <nav className="tabbar" aria-label="Sections">
        {['Study', 'Browse', 'Progress', 'Tools'].map((label) => (
          <button key={label} type="button" className={`tabbar__tab${label === (TAB_OF[screen] ?? 'Study') ? ' tabbar__tab--active' : ''}`}>
            <TabIcon section={label.toLowerCase()} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
