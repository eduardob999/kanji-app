/**
 * One word, two spellings in the lists.
 *
 * The word lists hold some words twice, once from each source, differing only in
 * the kana left outside the kanji: 終る in N5 and 終わる in N1. A writing
 * question shows the reading and the meaning, so nothing on screen says which
 * of the two is wanted, and marking the other one wrong stores a lapse for a
 * word that was known.
 *
 * Written out by hand rather than derived. The rule "same reading, same kanji"
 * also pairs 後ろ with 後 and 御手洗い with 御手洗, which the lists hold as
 * different words. `corpus.test.ts` checks every row against the lists, so a
 * row that no longer matches an entry fails there.
 */

/** Both spellings are in use: either answers the other. */
export const SAME_WORD: readonly (readonly [reading: string, a: string, b: string])[] = [
  ['くもり', '曇り', '曇'],
  ['おわる', '終る', '終わる'],
  ['まがる', '曲る', '曲がる'],
  ['わかる', '分かる', '分る'],
  ['まんなか', '真中', '真ん中'],
  ['おとす', '落す', '落とす'],
  ['ひきだす', '引き出す', '引出す'],
  ['きまる', '決る', '決まる'],
  ['おこす', '起す', '起こす'],
  ['あつまる', '集る', '集まる'],
  ['こたえ', '答', '答え'],
  ['むかう', '向かう', '向う'],
  ['みまい', '見舞い', '見舞'],
  ['しはらい', '支払', '支払い'],
  ['まつり', '祭', '祭り'],
  ['かかり', '係', '係り'],
  ['あらわれ', '現れ', '現われ'],
  ['ある', '或', '或る'],
  ['あらわれる', '現れる', '現われる'],
  ['つり', '釣', '釣り'],
  ['としより', '年寄', '年寄り'],
  ['とりひき', '取引', '取り引き'],
  ['おさえる', '押える', '押さえる'],
  ['うかぶ', '浮ぶ', '浮かぶ'],
  ['うけとり', '受取', '受け取り'],
  ['はがす', '剥す', '剥がす'],
  ['うちあわせ', '打合せ', '打ち合わせ'],
  ['しめきり', '締切', '締め切り'],
  ['しりあい', '知合い', '知り合い'],
  ['はたして', '果して', '果たして'],
  ['ものおき', '物置', '物置き'],
  ['のりかえ', '乗換', '乗り換え'],
  ['かわる', '代る', '代わる'],
  ['くみあわせ', '組合せ', '組み合わせ'],
  ['さび', '錆', '錆び'],
  ['ひきわけ', '引分け', '引き分け'],
  ['はみがき', '歯磨き', '歯磨'],
  ['でいりぐち', '出入口', '出入り口'],
  ['はなしあい', '話合い', '話し合い'],
  ['つきあう', '付合う', '付き合う'],
  ['にわか', '俄', '俄か'],
  ['わりざん', '割算', '割り算'],
  ['かきとり', '書取', '書き取り'],
  ['ぼっちゃん', '坊っちゃん', '坊ちゃん'],
  ['うれゆき', '売行き', '売れ行き'],
  ['つるす', '吊す', '吊るす'],
  ['とらえる', '捕える', '捕らえる'],
  ['わりびき', '割引', '割引き'],
];

/**
 * The list's spelling is not one to write: 明い for 明るい. Where that entry is
 * asked, the usual spelling is right. Where the usual one is asked, the odd one
 * stays wrong.
 */
export const USUAL_SPELLING: readonly (readonly [reading: string, listed: string, usual: string])[] = [
  ['あかるい', '明い', '明るい'],
  ['おちる', '落る', '落ちる'],
  ['たのしむ', '楽む', '楽しむ'],
  ['おわり', '終', '終わり'],
  // 上る and 下る are のぼる and くだる everywhere else.
  ['あがる', '上る', '上がる'],
  ['さがる', '下る', '下がる'],
  ['ひきうける', '引受る', '引き受ける'],
];

const others = new Map<string, string>();
const key = (word: string, reading: string) => `${word}|${reading}`;
for (const [reading, a, b] of SAME_WORD) {
  others.set(key(a, reading), b);
  others.set(key(b, reading), a);
}
for (const [reading, listed, usual] of USUAL_SPELLING) others.set(key(listed, reading), usual);

/** The other spelling that answers this word too, or null. */
export function otherSpelling(word: string, reading: string): string | null {
  return others.get(key(word, reading)) ?? null;
}
