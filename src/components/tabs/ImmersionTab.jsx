import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import GreekKeyboard from '../GreekKeyboard.jsx'
import './ImmersionTab.css'
import { MatchPairs, Memory, MatchHalves, WordSearch } from './ImmersionGames.jsx'
import { matchCard, memoryCard, halvesCard, searchCard } from './immersionGames.js'

// Greek-only immersion feed (Loquelo/Rosetta-style). No English is rendered in the
// lesson itself: words are taught with pictures and in-sentence context.
// Deck is derived from story.json + vocabulary.json + immersion.json (form → vocab id).
//
// Card types
//   meet   – a new word: picture, word, the story sentence it comes from
//   read   – a story sentence; tap a pictured word to see it
//   pick   – check with four choices (Greek→picture, picture→Greek, sentence→picture)
//   type   – write the Greek word for a picture
//   fill   – fill the missing word of a story sentence
//   speak  – placeholder (needs audio + speech recognition; flagged as coming later)
//   award / recap – end-of-part screens

const strip = s =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^α-ω]/g, '')

const imgSrc = v => `/vocab-images/${v.image}`
const head = v => v.greek.split(',')[0].trim()
const bare = t => t.replace(/[.,·;«»]/g, '')

const GAMES = { match: MatchPairs, memory: Memory, halves: MatchHalves, search: WordSearch }
const ANSWERABLE = new Set(['pick', 'type', 'fill', ...Object.keys(GAMES)])

// Card titles: Greek imperatives (+ an icon). Authored here, flagged for review.
const TITLES = {
  meet:   { icon: '🖼️', text: 'Μάθε' },
  read:   { icon: '📖', text: 'Ἀνάγνωθι' },
  pick:   { icon: '👆', text: 'Ἔκλεξον' },
  type:   { icon: '✏️', text: 'Γράψον' },
  fill:   { icon: '🧩', text: 'Πλήρωσον' },
  speak:  { icon: '🎤', text: 'Λέγε' },
  // Game names stay in English for now.
  match:  { icon: '🔗', text: 'Match the pairs', english: true },
  memory: { icon: '🧠', text: 'Memory', english: true },
  halves: { icon: '✂️', text: 'Match the halves', english: true },
  search: { icon: '🔎', text: 'Find the words', english: true },
  award:  { icon: '🏆', text: 'Εὖγε' },
  recap:  { icon: '🗣️', text: 'Δύνασαι λέγειν' },
}

// English meaning of each title, shown on hover only (the lesson itself stays Greek).
const TITLE_HELP = {
  meet: 'Learn', read: 'Read', pick: 'Choose', type: 'Write', fill: 'Fill in the blank',
  speak: 'Say it', award: 'Well done', recap: 'You can now say',
}
const LATER = 'available later'

// Temporary marker for features that are designed but not built yet (audio, speaking).
const SOON = 'Soon'

function partParagraphs(story, part) {
  const out = []
  let current = 'A'
  for (const p of story.paragraphs) {
    if (p.label) {
      if (p.label.includes('Βʹ') || /\(Part B/.test(p.label)) current = 'B'
      else if (p.label.includes('Αʹ') || /\(Part A/.test(p.label)) current = 'A'
    }
    if (current === part) out.push(p)
  }
  return out
}

// `deck` (optional, from immersion.json) limits a run to a chosen set of vocab ids:
//   words      – the words to teach
//   known      – words assumed already known (earlier parts): allowed in sentences,
//                shown in recaps/checks as wrong answers, but never taught here
//   neutral    – words allowed in sentences but not taught (e.g. ἐστιν)
//   paragraphs – optional story paragraph ids to draw sentences from
//   avoidPairs – pairs of words whose pictures are too alike to appear as each other's wrong answer
//   partSize   – words per part (default 5)
// A sentence containing any other pictured word is left out, so learners never meet
// a word the deck has not taught.
function buildSentences(paragraphs, forms, deck) {
  const allowed = deck ? new Set([...deck.words, ...(deck.known || [])]) : null
  const neutral = new Set(deck?.neutral || [])
  const sentences = []
  const keep = cur => {
    if (cur.length && !cur.some(t => t.blocked)) sentences.push(cur)
  }
  for (const p of paragraphs) {
    if (deck?.paragraphs && !deck.paragraphs.includes(p.id)) continue
    let cur = []
    for (const w of p.words) {
      let vid = forms[strip(w.greek)] ?? null
      let blocked = false
      if (allowed && vid != null) {
        if (neutral.has(vid)) vid = null
        else if (!allowed.has(vid)) { vid = null; blocked = true }
      }
      cur.push({ text: w.greek, vid, blocked })
      if (/[.·;]»?$/.test(w.greek)) {
        keep(cur)
        cur = []
      }
    }
    keep(cur)
  }
  return sentences
}

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function buildDeck(sentences, vocabById, deckCfg) {
  const PART_SIZE = deckCfg?.partSize || 5
  const base = deckCfg?.known || [] // assumed known before this deck
  const taught = deckCfg ? new Set(deckCfg.words) : null
  const deck = []
  const known = []
  const counts = {} // times each word has been checked
  const recent = [] // last few checked words, to avoid back-to-back repeats
  const untested = []
  let n = 0
  let sinceCheck = 0
  let kindFlip = 0
  let partStart = 0
  let readsInPart = 0
  let partIndex = 0
  const seen = [] // sentences read so far, for the halves game
  const id = () => `c${n++}`

  // For each taught word, the simplest sentence that contains it (fewest pictured words,
  // then shortest). Other words in that sentence are kept out of the wrong answers, so
  // the answer stays unique.
  const sentenceFor = {}
  const formOf = {}
  const pictured = s => [...new Set(s.filter(t => t.vid && vocabById[t.vid]?.image).map(t => t.vid))]
  for (const s of sentences) {
    for (const vid of pictured(s)) {
      if (taught && !taught.has(vid)) continue
      const best = sentenceFor[vid]
      if (!best || pictured(s).length < pictured(best).length || (pictured(s).length === pictured(best).length && s.length < best.length)) {
        sentenceFor[vid] = s
        formOf[vid] = bare(s.find(t => t.vid === vid).text)
      }
    }
  }
  const REVIEW_KINDS = ['word', 'sent', 'img']

  // Only words already met can appear as wrong answers, so each card carries a snapshot.
  const check = (vid, extra = {}) => {
    // New words are checked Greek → picture; reviews rotate through the other check types.
    let kind = 'img'
    if (counts[vid]) {
      for (let tries = 0; tries < REVIEW_KINDS.length; tries++) {
        const k = REVIEW_KINDS[kindFlip++ % REVIEW_KINDS.length]
        if (k !== 'sent' || sentenceFor[vid]) { kind = k; break }
      }
    }
    counts[vid] = (counts[vid] || 0) + 1
    recent.push(vid)
    if (recent.length > 4) recent.shift()
    deck.push({ id: id(), type: 'pick', kind, vid, pool: [...base, ...known], sentence: kind === 'sent' ? sentenceFor[vid] : undefined, ...extra })
  }

  // End of a part: consolidate its words, write/fill, speaking placeholder, award, recap.
  const closePart = () => {
    const words = known.slice(partStart)
    if (!words.length) return
    for (const vid of shuffle(words).sort((a, b) => (counts[a] || 0) - (counts[b] || 0))) check(vid, { final: true })
    for (const vid of shuffle(words).slice(0, 2)) deck.push({ id: id(), type: 'type', vid })
    for (const vid of shuffle(words.filter(v => sentenceFor[v])).slice(0, 2)) {
      deck.push({ id: id(), type: 'fill', vid, sentence: sentenceFor[vid], pool: [...base, ...known] })
    }
    const games = partIndex++ % 2 === 0
      ? [matchCard(words, shuffle), memoryCard(words, shuffle)]
      : [halvesCard(seen, words, shuffle) || matchCard(words, shuffle), searchCard(words, vocabById, shuffle) || memoryCard(words, shuffle)]
    games.forEach((game, i) => deck.push({ id: `g${n++}-${i}`, ...game }))
    deck.push({ id: id(), type: 'speak', vid: words[words.length - 1] })
    deck.push({ id: id(), type: 'award', n: readsInPart })
    deck.push({ id: id(), type: 'recap', vids: [...words] })
    partStart = known.length
    readsInPart = 0
  }

  // Every word this deck will teach, in order of first appearance. The last part is
  // closed after the final sentence, so sentences after its last new word still play.
  const totalWords = new Set(
    sentences.flat().filter(t => t.vid && vocabById[t.vid]?.image && !base.includes(t.vid) && (!taught || taught.has(t.vid))).map(t => t.vid)
  ).size

  for (const s of sentences) {
    const fresh = []
    for (const t of s) {
      if (t.vid && vocabById[t.vid]?.image && !base.includes(t.vid) && !known.includes(t.vid) && !fresh.includes(t.vid)) fresh.push(t.vid)
    }
    for (const vid of fresh) {
      deck.push({ id: id(), type: 'meet', vid, sentence: s })
      known.push(vid)
      untested.push(vid)
    }
    deck.push({ id: id(), type: 'read', sentence: s })
    seen.push(s)
    readsInPart++
    sinceCheck++
    if (known.length >= 4 && (untested.length >= 2 || sinceCheck >= 3)) {
      let vid = untested.shift()
      if (vid == null) {
        const pool = known.filter(v => !recent.includes(v))
        const least = Math.min(...pool.map(v => counts[v] || 0))
        const cand = pool.filter(v => (counts[v] || 0) === least)
        vid = cand[Math.floor(Math.random() * cand.length)]
      }
      check(vid)
      sinceCheck = 0
    }
    if (known.length - partStart >= PART_SIZE && known.length < totalWords) closePart()
  }
  closePart()
  return { deck, formOf, avoid: deckCfg?.avoidPairs || [] }
}

// Tiny ref so Sentence can style only tappable (pictured) words.
const vocabHasImage = { current: null }

function Sentence({ tokens, highlight, onTap, activeVid, blank, filled }) {
  return (
    <p className="imm-sentence greek">
      {tokens.map((t, i) => {
        if (blank != null && t.vid === blank) {
          const lead = t.text.match(/^[«]+/)?.[0] || ''
          const tail = t.text.match(/[.,·;»]+$/)?.[0] || ''
          return (
            <Fragment key={i}>
              {lead}<span className={`imm-blank ${filled ? 'imm-blank--filled' : ''}`}>{filled || ' '}</span>{tail}{' '}
            </Fragment>
          )
        }
        const cls = [
          'imm-word',
          onTap && t.vid && vocabHasImage.current?.[t.vid] ? 'imm-word--tap' : '',
          highlight && t.vid === highlight ? 'imm-word--hl' : '',
          activeVid && t.vid === activeVid ? 'imm-word--active' : '',
        ].join(' ')
        return (
          <Fragment key={i}>
            {onTap && t.vid ? (
              <button className={cls} onClick={() => onTap(t.vid)}>{t.text}</button>
            ) : (
              <span className={cls}>{t.text}</span>
            )}{' '}
          </Fragment>
        )
      })}
    </p>
  )
}

function Title({ type }) {
  const t = TITLES[type]
  return (
    <div className="imm-title" title={TITLE_HELP[type]}>
      <span className="imm-title-icon">{t.icon}</span>
      <span className={t.english ? undefined : 'greek'}>{t.text}</span>
    </div>
  )
}

// Audio is designed but not built yet: no Koine recordings exist. Disabled on purpose.
function AudioRow() {
  return (
    <div className="imm-audio">
      <button className="imm-audio-btn" disabled aria-label="Listen" title={`Listen — ${LATER}`}>🔊</button>
      <button className="imm-audio-btn" disabled aria-label="Listen slowly" title={`Listen slowly — ${LATER}`}>🐢</button>
      <span className="imm-soon" title="Coming soon: audio is not recorded yet">{SOON}</span>
    </div>
  )
}

export default function ImmersionTab({ story, vocabulary, immersion, activePart }) {
  const cfg = immersion?.parts?.[activePart]
  const vocabById = useMemo(() => {
    const m = {}
    for (const v of vocabulary || []) m[v.id] = v
    vocabHasImage.current = Object.fromEntries(Object.values(m).map(v => [v.id, !!v.image]))
    return m
  }, [vocabulary])

  const built = useMemo(() => {
    if (!story || !cfg) return null
    const sentences = buildSentences(partParagraphs(story, activePart), cfg.forms, cfg.deck)
    return buildDeck(sentences, vocabById, cfg.deck)
  }, [story, cfg, activePart, vocabById])

  const [run, setRun] = useState(0)
  if (!built) return <div className="imm-empty greek">—</div>
  return <Feed key={`${activePart}-${run}`} built={built} vocabById={vocabById} onRestart={() => setRun(r => r + 1)} />
}

function Feed({ built, vocabById, onRestart }) {
  const [queue, setQueue] = useState(built.deck)
  const [idx, setIdx] = useState(0)
  const [peek, setPeek] = useState(null)
  const [picked, setPicked] = useState(null) // chosen option (pick / fill)
  const [typed, setTyped] = useState('')
  const [result, setResult] = useState(null) // null | 'right' | 'wrong' for answerable cards
  const [score, setScore] = useState({ right: 0, total: 0 })

  const card = queue[idx]
  const done = idx >= queue.length

  // Wrong answers only come from words the learner has already met, preferring the
  // same word class so the check is not trivial.
  const options = useMemo(() => {
    if (!card || (card.type !== 'pick' && card.type !== 'fill')) return []
    const posOf = id => (vocabById[id]?.partOfSpeech || '').split(/[ (]/)[0]
    // Fill-in choices are written forms, so only words that have one can be offered.
    const inSentence = new Set(card.type === 'fill' || card.kind === 'sent' ? (card.sentence || []).map(t => t.vid) : [])
    const lookalike = new Set(built.avoid.filter(pr => pr.includes(card.vid)).flat())
    const others = shuffle(
      card.pool.filter(v =>
        v !== card.vid &&
        !inSentence.has(v) &&
        !lookalike.has(v) &&
        // Fill-in choices are written forms, so only words that have one can be offered.
        (card.type !== 'fill' || built.formOf[v])
      )
    )
    const same = others.filter(v => posOf(v) === posOf(card.vid))
    const rest = others.filter(v => posOf(v) !== posOf(card.vid))
    const n = card.type === 'fill' ? 2 : 3
    return shuffle([card.vid, ...[...same, ...rest].slice(0, n)])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id])

  // Answers are remembered per card, so going back reopens a card exactly as it was
  // left (answered, not re-scored) and going forward again does not ask twice.
  const saved = useRef({})
  useEffect(() => {
    if (card && result != null) saved.current[card.id] = { picked, typed, result }
  }, [card, result, picked, typed])
  const goTo = n => {
    const s = saved.current[queue[n]?.id]
    setPeek(null)
    setPicked(s ? s.picked : null)
    setTyped(s ? s.typed : '')
    setResult(s ? s.result : null)
    setIdx(n)
  }
  const advance = () => goTo(idx + 1)

  const requeueAt = (offset, tag) =>
    setQueue(q => {
      const next = [...q]
      next.splice(Math.min(idx + offset, next.length), 0, { ...card, id: `${card.id}${tag}${idx}` })
      return next
    })

  // Record an answer. Missed cards come back a few cards later.
  const settle = right => {
    setResult(right ? 'right' : 'wrong')
    if (/^c\d+$/.test(card.id)) setScore(sc => ({ right: sc.right + (right ? 1 : 0), total: sc.total + 1 }))
    if (!right) requeueAt(4, 'r')
  }
  const choose = key => {
    if (result != null) return
    setPicked(key)
    settle(key === card.vid)
  }
  const submitTyped = () => {
    if (result != null || !typed.trim()) return
    const t = strip(typed)
    settle(t === strip(head(vocabById[card.vid])) || t === strip(built.formOf[card.vid] || ''))
  }
  const onKbKey = k => {
    if (result != null) return
    setTyped(t => (k === '⌫' ? Array.from(t).slice(0, -1).join('') : t + k))
  }

  // Swipe: up = next, right = easy (just go on), left = hard (comes back later).
  // Answerable cards must be answered before they can be swiped away.
  const locked = !!card && ANSWERABLE.has(card.type) && result == null
  const rate = dir => {
    if (!card || locked) return
    if (dir === 'hard' && result !== 'wrong' && !GAMES[card.type] && !saved.current[`${card.id}~h`]) {
      saved.current[`${card.id}~h`] = true
      requeueAt(4, 'h')
    }
    advance()
  }
  // Back: return to the previous card (answered cards reopen as they were left).
  const back = () => {
    if (idx === 0) return
    goTo(idx - 1)
  }
  const [drag, setDrag] = useState(null)
  const gesture = useRef(null) // { x, y, moving, dx, dy }
  const justDragged = useRef(false)
  const onDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    gesture.current = { x: e.clientX, y: e.clientY, moving: false, dx: 0, dy: 0 }
  }
  const onMove = e => {
    const g = gesture.current
    if (!g || locked) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    if (!g.moving && Math.hypot(dx, dy) < 10) return
    if (!g.moving) {
      g.moving = true
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    g.dx = dx
    g.dy = dy
    setDrag({ dx: g.dx, dy: g.dy })
  }
  const onUp = () => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    setDrag(null)
    if (!g.moving) return
    justDragged.current = true
    setTimeout(() => { justDragged.current = false }, 0)
    if (Math.abs(g.dx) > 80 && Math.abs(g.dx) >= Math.abs(g.dy)) rate(g.dx > 0 ? 'easy' : 'hard')
    else if (g.dy < -80) rate('easy')
    else if (g.dy > 80) back()
  }
  // A drag that starts on a word or picture must not also count as a tap on it.
  const onClickCapture = e => {
    if (justDragged.current) { e.stopPropagation(); e.preventDefault() }
  }
  const rateRef = useRef(rate)
  rateRef.current = rate
  const backRef = useRef(back)
  backRef.current = back
  const rootRef = useRef(null)
  useEffect(() => {
    const onKey = e => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      if (e.target.matches?.('input, textarea')) return // typing, not swiping
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') rateRef.current('easy')
      else if (e.key === 'ArrowLeft') rateRef.current('hard')
      else if (e.key === 'ArrowUp') backRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Trackpad / mouse-wheel "swipe": scroll down = next, scroll up = back.
  // One gesture moves one card; trackpad momentum is ignored until the wheel goes quiet.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    let acc = 0
    let spent = false
    let quiet = null
    const onWheel = e => {
      // Only while this tab is on screen and the pointer is over the chapter area.
      if (!el.offsetParent || !e.target.closest?.('.tab-content')) return
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return // horizontal scroll: leave alone
      e.preventDefault()
      clearTimeout(quiet)
      quiet = setTimeout(() => { acc = 0; spent = false }, 160)
      if (spent) return
      acc += e.deltaY
      if (Math.abs(acc) > 45) {
        spent = true
        if (acc > 0) rateRef.current('easy')
        else backRef.current()
      }
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => { window.removeEventListener('wheel', onWheel); clearTimeout(quiet) }
  }, [])
  const tilt = drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px) rotate(${drag.dx / 25}deg)`, transition: 'none', animation: 'none' } : undefined
  const hint = drag && Math.abs(drag.dx) > 50 ? (drag.dx > 0 ? 'easy' : 'hard') : null

  const pct = Math.round((Math.min(idx, queue.length) / queue.length) * 100)

  if (done) {
    return (
      <div className="imm">
        <div className="imm-card imm-card--end">
          <div className="imm-end-mark greek">Τέλος</div>
          {score.total > 0 && <div className="imm-score">{score.right} / {score.total}</div>}
          <button className="imm-next" onClick={onRestart} aria-label="Start again" title="Start again">↻</button>
          <button className="imm-back" onClick={back} aria-label="Back" title="Back">‹</button>
        </div>
      </div>
    )
  }

  const next = <button className="imm-next" onClick={advance} aria-label="Next" title="Next">›</button>
  const mark = (
    <div className={`imm-mark ${result === 'wrong' ? 'imm-mark--wrong' : ''}`} aria-hidden="true">
      {result != null && (result === 'right' ? '✓' : '✗')}
    </div>
  )

  return (
    <div className="imm" ref={rootRef}>
      <div className="imm-progress-row">
        <div className="imm-progress" aria-hidden="true"><div className="imm-progress-bar" style={{ width: `${pct}%` }} /></div>
        <span className="imm-pct" title="Progress">{pct}%</span>
      </div>

      <div
        className={`imm-card imm-card--${card.type} ${hint ? `imm-card--${hint}` : ''}`}
        key={card.id}
        style={tilt}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={onClickCapture}
        onDragStart={e => e.preventDefault()}
      >
        <button className="imm-back" onClick={back} disabled={idx === 0} aria-label="Back" title="Back">‹</button>
        {hint && <div className={`imm-stamp imm-stamp--${hint}`} aria-hidden="true">{hint === 'easy' ? '✓' : '✗'}</div>}
        <Title type={card.type === 'speak' ? 'speak' : card.type} />

        {card.type === 'meet' && (() => {
          const v = vocabById[card.vid]
          return (
            <>
              <div className="imm-image-wrap">
                <img className="imm-image" src={imgSrc(v)} alt="" draggable={false} />
              </div>
              <div className="imm-lemma greek">{head(v)}</div>
              <AudioRow />
              <Sentence tokens={card.sentence} highlight={card.vid} />
              {next}
            </>
          )
        })()}

        {card.type === 'read' && (
          <>
            <Sentence tokens={card.sentence} onTap={vid => setPeek(p => (p === vid ? null : vid))} activeVid={peek} />
            <div className="imm-peek">
              {peek && vocabById[peek]?.image && (
                <>
                  <img className="imm-peek-img" src={imgSrc(vocabById[peek])} alt="" draggable={false} />
                  <span className="imm-peek-word greek">{head(vocabById[peek])}</span>
                </>
              )}
            </div>
            <AudioRow />
            {next}
          </>
        )}

        {card.type === 'pick' && (
          <>
            {card.kind === 'word' ? (
              <div className="imm-image-wrap imm-image-wrap--sm">
                <img className="imm-image" src={imgSrc(vocabById[card.vid])} alt="" draggable={false} />
              </div>
            ) : card.kind === 'sent' ? (
              <Sentence tokens={card.sentence} />
            ) : (
              <div className="imm-lemma imm-lemma--prompt greek">{head(vocabById[card.vid])}</div>
            )}
            <div className={`imm-options ${card.kind === 'word' ? 'imm-options--words' : ''}`}>
              {options.map(vid => {
                const state = result == null ? '' : vid === card.vid ? 'imm-opt--right' : vid === picked ? 'imm-opt--wrong' : 'imm-opt--dim'
                return (
                  <button key={vid} className={`imm-opt ${card.kind === 'word' ? 'imm-opt--text greek' : ''} ${state}`} onClick={() => choose(vid)}>
                    {card.kind === 'word' ? head(vocabById[vid]) : <img src={imgSrc(vocabById[vid])} alt="" draggable={false} />}
                  </button>
                )
              })}
            </div>
            {mark}
            {result != null && next}
          </>
        )}

        {card.type === 'fill' && (
          <>
            <div className="imm-image-wrap imm-image-wrap--xs">
              <img className="imm-image" src={imgSrc(vocabById[card.vid])} alt="" draggable={false} />
            </div>
            <Sentence tokens={card.sentence} blank={card.vid} filled={result != null ? built.formOf[card.vid] : null} />
            <div className="imm-options imm-options--words imm-options--fill">
              {options.map(vid => {
                const state = result == null ? '' : vid === card.vid ? 'imm-opt--right' : vid === picked ? 'imm-opt--wrong' : 'imm-opt--dim'
                return (
                  <button key={vid} className={`imm-opt imm-opt--text greek ${state}`} onClick={() => choose(vid)}>
                    {built.formOf[vid]}
                  </button>
                )
              })}
            </div>
            {mark}
            {result != null && next}
          </>
        )}

        {card.type === 'type' && (
          <>
            <div className="imm-image-wrap imm-image-wrap--xs">
              <img className="imm-image" src={imgSrc(vocabById[card.vid])} alt="" draggable={false} />
            </div>
            <input
              className={`imm-input greek ${result ? `imm-input--${result}` : ''}`}
              value={typed}
              onChange={e => result == null && setTyped(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') submitTyped() }}
              inputMode="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Answer"
              placeholder="…"
              readOnly={result != null}
            />
            {result === 'wrong' && <div className="imm-correct greek">{head(vocabById[card.vid])}</div>}
            {result == null ? (
              <>
                <GreekKeyboard onKey={onKbKey} />
                <button className="imm-submit" onClick={submitTyped} disabled={!typed.trim()} aria-label="Check" title="Check answer">✓</button>
              </>
            ) : (
              <>
                {mark}
                {next}
              </>
            )}
          </>
        )}

        {card.type === 'speak' && (() => {
          const v = vocabById[card.vid]
          return (
            <>
              <div className="imm-image-wrap imm-image-wrap--sm">
                <img className="imm-image" src={imgSrc(v)} alt="" draggable={false} />
              </div>
              <div className="imm-lemma greek">{head(v)}</div>
              <div className="imm-mic-wrap">
                <button className="imm-mic" disabled aria-label="Speak" title={`Speak — ${LATER}`}>🎤</button>
                <span className="imm-soon" title="Coming soon: speaking practice is not built yet">{SOON}</span>
              </div>
              {next}
            </>
          )
        })()}

        {card.type === 'award' && (
          <>
            <div className="imm-award">
              <div className="imm-award-icon">📖</div>
              <div className="imm-award-n">{card.n}</div>
            </div>
            {next}
          </>
        )}

        {GAMES[card.type] && (() => {
          const Game = GAMES[card.type]
          return (
            <>
              <Game card={card} vocabById={vocabById} solved={result != null} onSolved={() => setResult('right')} />
              {result != null ? next : <button className="imm-skip" onClick={advance} title="Leave this game and go on">Skip</button>}
            </>
          )
        })()}

        {card.type === 'recap' && (
          <>
            <div className="imm-recap">
              {card.vids.map(vid => (
                <div className="imm-tile" key={vid}>
                  <img src={imgSrc(vocabById[vid])} alt="" draggable={false} />
                  <span className="greek">{head(vocabById[vid])}</span>
                </div>
              ))}
            </div>
            {next}
          </>
        )}

        {idx === 0 && <div className="imm-hint" title="Swipe left: show it again later · Swipe up: next · Swipe right: got it · Swipe down: back">‹ ✗ &nbsp;·&nbsp; ↑ &nbsp;·&nbsp; ✓ ›</div>}
      </div>
    </div>
  )
}
