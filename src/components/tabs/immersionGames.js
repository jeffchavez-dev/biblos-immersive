// Builds the card data for the Immersion games. Layouts (tile order, letter grid) are
// fixed when the deck is built, so going Back to a game shows the same board.

const GREEK_CAPS = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'
const ARTICLES = new Set(['ο', 'η', 'το', 'τον', 'την', 'τω', 'τη', 'του', 'της', 'οι', 'αι', 'τα', 'τους', 'τας', 'των', 'τοις', 'ταις'])

export const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^α-ω]/g, '')

// Match the pairs: words in one column, their pictures in the other.
export function matchCard(words, shuffle) {
  const vids = shuffle(words).slice(0, 4)
  return { type: 'match', words: shuffle(vids), pictures: shuffle(vids) }
}

// Memory: each word appears twice, once written and once as a picture.
export function memoryCard(words, shuffle) {
  const vids = shuffle(words).slice(0, 4)
  return { type: 'memory', tiles: shuffle(vids.flatMap(vid => [{ vid, face: 'word' }, { vid, face: 'picture' }])) }
}

// Words that cannot end a first half (article, preposition, conjunction) or start a
// second one (particles that lean on the word before them).
const LEANS_FORWARD = new Set([...ARTICLES, 'εν', 'εκ', 'εξ', 'προς', 'και', 'αλλα', 'ου', 'ουκ'])
const LEANS_BACK = new Set(['δε', 'ουν', 'γαρ', 'μεν'])

// Split a sentence before its last article ("ὁ γεωργὸς λαμβάνει | τὸν ἄρτον."),
// or else near the middle, never between words that belong together.
function splitSentence(tokens) {
  const texts = tokens.map(t => t.text.replace(/[«»]/g, ''))
  const small = w => LEANS_FORWARD.has(plain(w)) || LEANS_BACK.has(plain(w))
  const ok = i =>
    !LEANS_FORWARD.has(plain(texts[i - 1])) && !LEANS_BACK.has(plain(texts[i])) &&
    !texts.slice(0, i).every(small) // the first half needs at least one full word
  const positions = texts.map((_, i) => i).slice(1).filter(ok)
  if (!positions.length) return null
  const middle = Math.ceil(texts.length / 2)
  const at =
    [...positions].reverse().find(i => ARTICLES.has(plain(texts[i]))) ??
    positions.find(i => i >= middle) ??
    positions[positions.length - 1]
  return { left: texts.slice(0, at).join(' '), right: texts.slice(at).join(' ') }
}

// Match the halves: story sentences only. Sentences with this part's words come first.
export function halvesCard(sentences, words, shuffle) {
  const usable = sentences.filter(s => s.length >= 2 && s.length <= 7)
  const mine = s => s.some(t => words.includes(t.vid))
  const pairs = []
  for (const s of [...shuffle(usable.filter(mine)), ...shuffle(usable.filter(s => !mine(s)))]) {
    const p = splitSentence(s)
    if (!p || pairs.some(q => plain(q.left) === plain(p.left) || plain(q.right) === plain(p.right))) continue
    pairs.push(p)
    if (pairs.length === 4) break
  }
  if (pairs.length < 3) return null
  return { type: 'halves', pairs, order: shuffle(pairs.map((_, i) => i)) }
}

// Find the words: capitals without accents, reading right, down or diagonally down.
export function searchCard(words, vocabById, shuffle) {
  const list = words
    .map(vid => ({ vid, letters: plain(vocabById[vid].greek.split(',')[0]).toUpperCase() }))
    .filter(w => w.letters && w.letters.length <= 11)
  if (list.length < 3) return null
  const size = Math.max(9, ...list.map(w => w.letters.length))
  const directions = [[0, 1], [1, 0], [1, 1]]
  for (let attempt = 0; attempt < 30; attempt++) {
    const grid = Array.from({ length: size }, () => Array(size).fill(null))
    const placed = [...list].sort((a, b) => b.letters.length - a.letters.length).every(({ letters }) => {
      for (let tries = 0; tries < 200; tries++) {
        const [dr, dc] = directions[Math.floor(Math.random() * directions.length)]
        const r = Math.floor(Math.random() * (size - dr * (letters.length - 1)))
        const c = Math.floor(Math.random() * (size - dc * (letters.length - 1)))
        const fits = [...letters].every((ch, i) => [null, ch].includes(grid[r + dr * i][c + dc * i]))
        if (!fits) continue
        ;[...letters].forEach((ch, i) => { grid[r + dr * i][c + dc * i] = ch })
        return true
      }
      return false
    })
    if (!placed) continue
    const filled = grid.map(row => row.map(ch => ch || GREEK_CAPS[Math.floor(Math.random() * GREEK_CAPS.length)]))
    return { type: 'search', grid: filled, list: shuffle(list) }
  }
  return null
}
