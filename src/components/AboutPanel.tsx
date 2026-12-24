import { persistenceStatus } from '../firebase';
import { AppMark } from './AppMark';

/**
 * Where everything in the app came from.
 *
 * Two jobs. The first is an obligation: Tatoeba is CC-BY, Kanji Canvas is MIT
 * with a required backlink, and KanjiVG is CC-BY-SA. `LICENSES.md` satisfies
 * the letter of that for anyone reading the repository, but the people using
 * the app are the ones looking at the sentences and the stroke recognition, and
 * they never see the repository.
 *
 * The second is to say plainly what the app knows about you and where it is
 * kept, which is a fair thing to be able to find without reading source code.
 */

const REPO = 'https://github.com/eduardob999/kanji-app';

/** From `node scripts/build-sentence-authors.mjs`, which prints it. */
const TATOEBA_CONTRIBUTORS = 378;

interface CreditProps {
  what: string;
  href: string;
  name: string;
  licence: string;
  children: React.ReactNode;
}

function Credit({ what, href, name, licence, children }: CreditProps) {
  return (
    <li className="credit">
      <p className="credit__what">{what}</p>
      <p className="credit__who">
        <a href={href} rel="noreferrer">
          {name}
        </a>
        <span className="credit__licence">{licence}</span>
      </p>
      <p className="credit__note">{children}</p>
    </li>
  );
}

export function AboutPanel() {
  return (
    <section className="card">
      <div className="about__head">
        <AppMark size={64} />
        <div>
          <h1 className="card__title">Kanjiba</h1>
          <p className="about__version">
            version {__APP_VERSION__} · <a href={REPO} rel="noreferrer">source</a>
          </p>
        </div>
      </div>

      <p className="card__body">
        JLPT kanji and vocabulary, scheduled so that each item comes back just before you would
        have forgotten it. It replaces a command-line app of the same idea, and keeps its data.
      </p>

      <h2 className="card__subtitle">Built on</h2>
      <ul className="credits">
        <Credit
          what="Example sentences"
          href="https://tatoeba.org"
          name="Tatoeba"
          licence="CC-BY 2.0 FR"
        >
          Every sentence in the fill-in and listening quizzes. Each keeps its Tatoeba id, so the
          quiz can link back to the contributor who wrote it.
        </Credit>

        <Credit
          what="Handwriting recognition"
          href="https://github.com/asdfjkl/kanjicanvas"
          name="Kanji Canvas"
          licence="MIT"
        >
          © 2019–2024 Dominik Klein; © 2020 Seth Clydesdale. Recognises a drawn character without
          caring about stroke order, and runs entirely on your device.
        </Credit>

        <Credit
          what="Stroke data"
          href="https://kanjivg.tagaini.net/"
          name="KanjiVG"
          licence="CC BY-SA 3.0"
        >
          © Ulrich Apel. Kanji Canvas's reference patterns derive from it, and the 205 characters
          it does not cover, mostly the kanji that turn up in names, are generated here from
          KanjiVG directly. The stroke figures, the parts of each kanji and the look-alike list come
          from it too. The patterns shipped here carry the same terms.
        </Credit>

        <Credit
          what="Scheduling"
          href="https://github.com/open-spaced-repetition"
          name="FSRS"
          licence="open source"
        >
          A model of forgetting, rather than a rule of thumb. It starts from published averages and
          fits itself to you. See <strong>Tools → Scheduler</strong>.
        </Credit>

        <Credit
          what="How common a word is"
          href="https://www.edrdg.org/jmdict/j_jmdict.html"
          name="JMdict"
          licence="CC BY-SA 4.0"
        >
          © Electronic Dictionary Research and Development Group. Its frequency tags decide which
          words are taught first and which turn up least.
        </Credit>

        <Credit
          what="Kanji and vocabulary lists"
          href="https://github.com/eduardob999/kanji-practice-app"
          name="kanji-practice-app"
          licence="predecessor"
        >
          2,211 kanji and 7,218 words, carried over unchanged from the command-line app this one
          replaces, plus 339 everyday words added since.
        </Credit>

        <Credit
          what="JLPT vocabulary levels"
          href="https://github.com/Bluskyo/JLPT_Vocabulary"
          name="Jonathan Waller's JLPT lists"
          licence="CC BY"
        >
          The words and the level each belongs to match the JLPT resource lists Jonathan Waller
          published at tanos.co.uk.
        </Credit>
      </ul>

      <p className="card__hint">
        Full notices in <a href={`${REPO}/blob/main/LICENSES.md`} rel="noreferrer">LICENSES.md</a>.
      </p>

      <h2 className="card__subtitle">Sources and licences</h2>
      <dl className="eco-sources">
        <dt>Tatoeba contributors</dt>
        <dd>
          Two in three quiz sentences have a named author, {TATOEBA_CONTRIBUTORS} Tatoeba members in
          all, and every sentence links to its page. The{' '}
          <a href={`${REPO}/blob/main/public/tatoeba-authors.json`} rel="noreferrer">
            list of authors by sentence
          </a>{' '}
          covers every sentence that has one; the rest are unowned on Tatoeba.
        </dd>
        <dt>JMdict data and how it is kept current</dt>
        <dd>
          The commonness tiers, the meanings of the 338 added words and the archaic-word filter
          come from JMdict (the copy in jamdict-data 1.5) and were built on 7 October 2026. To
          refresh them: take the current JMdict release from the EDRDG, run{' '}
          <code>scripts/build-commonness.py</code> and <code>scripts/build-bank.py</code> against
          it, review the changed rows, and rebuild the decks. The JMdict data stays under CC BY-SA
          4.0; no copyright is claimed over it.
        </dd>
        <dt>Kanji list</dt>
        <dd>
          The 2,211 kanji with their readings and meanings came over from the predecessor app, and
          where that list came from originally is not recorded.
        </dd>
        <dt>JLPT</dt>
        <dd>
          Levels are used only to group material. Kanjiba is not affiliated with or endorsed by the
          Japan Foundation or JEES, and contains no JLPT test questions.
        </dd>
      </dl>

      <h2 className="card__subtitle">Your data</h2>
      <dl className="datalist">
        <div className="datalist__row">
          <dt>Stored</dt>
          <dd>Firestore, under your Google account</dd>
        </div>
        <div className="datalist__row">
          <dt>On this device</dt>
          <dd>
            {persistenceStatus === 'persistent' ? 'IndexedDB, shared across tabs' : 'in memory only'}
          </dd>
        </div>
        <div className="datalist__row">
          <dt>Shared with</dt>
          <dd>Nexo and Guitar Practice Companion</dd>
        </div>
      </dl>
      <p className="card__hint">
        Kept: your name, email, review history, settings and memory notes. Nothing is sent anywhere
        but Firebase. The last few wrong answers to each word stay on this device, for the
        comparisons under Sticking points. The Firebase project is shared with{' '}
        <a href="https://github.com/eduardob999/GHAPP" rel="noreferrer">
          Guitar Practice Companion
        </a>{' '}
        so that one sign-in covers both, because they are the same browser origin. The two apps write to
        separate collections and neither can overwrite the other’s. Nexo, on the same origin, shares
        the sign-in too, and Kanjiba keeps one small summary for it (how much is due, today’s count
        and your streak) so Nexo can show it without reading your history.
      </p>
      <p className="card__hint">
        Speech happens on your device through the browser’s own voice; no audio is recorded or
        sent. Handwriting is recognised on your device too.
      </p>
    </section>
  );
}
