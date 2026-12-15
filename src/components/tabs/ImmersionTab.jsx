import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import './ImmersionTab.css'

// Greek-only immersion feed (Loquelo-style). No English is rendered anywhere in
// this tab: words are taught with pictures and in-sentence context.
// Deck is derived from story.json + vocabulary.json + immersion.json (form → vocab id).

const strip = s =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^α-ω]/g, '')

const imgSrc = v => `/vocab-images/${v.image}`
const head = v => v.greek.split(',')[0].trim()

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
//   words   – the words to teach
//   neutral – words allowed in sentences but not taught (e.g. ἐστιν)
//   paragraphs – optional story paragraph ids to draw sentences from
// A sentence containing any other pictured word is left out, so learners never meet
// a word the deck has not taught.
function buildSentences(paragraphs, forms, deck) {
  const allowed = deck ? new Set(deck.words) : null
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

function buildDeck(sentences, vocabById) {
  const deck = []
  const known = []
  const counts = {} // times each word has been checked
  const recent = [] // last few checked words, to avoid back-to-back repeats
  const untested = []
  let n = 0
  let sinceCheck = 0
  let kindFlip = 0
  const id = () => `c${n++}`

  // A sentence can test a word only when that word is the sole pictured word in it.
  const sentenceFor = {}
  for (const s of sentences) {
    const pictured = [...new Set(s.filter(t => t.vid && vocabById[t.vid]?.image).map(t => t.vid))]
    if (pictured.length === 1 && !sentenceFor[pictured[0]]) sentenceFor[pictured[0]] = s
  }
  const REVIEW_KINDS = ['word', 'sent', 'img']

  const check = (vid, extra = {}) => {
    // New words are checked Greek → picture; reviews rotate through the other check types.
    let kind = 'img'
    if (counts[vid]) {
      // Next type in the rotation that this word can actually be tested with.
      for (let tries = 0; tries < REVIEW_KINDS.length; tries++) {
        const k = REVIEW_KINDS[kindFlip++ % REVIEW_KINDS.length]
        if (k !== 'sent' || sentenceFor[vid]) { kind = k; break }
      }
    }
    counts[vid] = (counts[vid] || 0) + 1
    recent.push(vid)
    if (recent.length > 4) recent.shift()
    deck.push({ id: id(), type: 'pick', kind, vid, sentence: kind === 'sent' ? sentenceFor[vid] : undefined, ...extra })
  }

  for (const s of sentences) {
    const fresh = []
    for (const t of s) {
      if (t.vid && vocabById[t.vid]?.image && !known.includes(t.vid) && !fresh.includes(t.vid)) fresh.push(t.vid)
    }
    for (const vid of fresh) {
      deck.push({ id: id(), type: 'meet', vid, sentence: s })
      known.push(vid)
      untested.push(vid)
    }
    deck.push({ id: id(), type: 'read', sentence: s })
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
  }
  // Short closing review: the words checked least so far.
  const closing = shuffle(known).sort((x, y) => (counts[x] || 0) - (counts[y] || 0)).slice(0, 10)
  for (const vid of closing) check(vid, { final: true })
  return { deck, known }
}

function Sentence({ tokens, highlight, onTap, activeVid }) {
  return (
    <p className="imm-sentence greek">
      {tokens.map((t, i) => {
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

// Tiny ref so Sentence can style only tappable (pictured) words.
const vocabHasImage = { current: null }

export default function ImmersionTab({ story, vocabulary, immersion, activePart }) {
  const part = immersion?.part
  const vocabById = useMemo(() => {
    const m = {}
    for (const v of vocabulary || []) m[v.id] = v
    vocabHasImage.current = Object.fromEntries(Object.values(m).map(v => [v.id, !!v.image]))
    return m
  }, [vocabulary])

  const built = useMemo(() => {
    if (!story || !immersion) return null
    const sentences = buildSentences(partParagraphs(story, immersion.part), immersion.forms, immersion.deck)
    return buildDeck(sentences, vocabById)
  }, [story, immersion, vocabById])

  const [run, setRun] = useState(0)
  if (!built || activePart !== part) {
    return <div className="imm-empty greek">{built ? 'Μέρος Αʹ μόνον.' : '—'}</div>
  }
  return <Feed key={run} built={built} vocabById={vocabById} onRestart={() => setRun(r => r + 1)} />
}

function Feed({ built, vocabById, onRestart }) {
  const [queue, setQueue] = useState(built.deck)
  const [idx, setIdx] = useState(0)
  const [peek, setPeek] = useState(null)
  const [picked, setPicked] = useState(null)
  const [score, setScore] = useState({ right: 0, total: 0 })

  const card = queue[idx]
  const done = idx >= queue.length

  const options = useMemo(() => {
    if (!card || card.type !== 'pick') return []
    const posOf = id => (vocabById[id]?.partOfSpeech || '').split(/[ (]/)[0]
    const others = shuffle(built.known.filter(v => v !== card.vid))
    // Prefer look-alikes of the same word class so the check is not trivial.
    const same = others.filter(v => posOf(v) === posOf(card.vid))
    const rest = others.filter(v => posOf(v) !== posOf(card.vid))
    return shuffle([card.vid, ...[...same, ...rest].slice(0, 3)])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id])

  const advance = () => {
    setPeek(null)
    setPicked(null)
    setIdx(i => i + 1)
  }

  const choose = vid => {
    if (picked != null) return
    setPicked(vid)
    if (/^c\d+$/.test(card.id)) setScore(sc => ({ right: sc.right + (vid === card.vid ? 1 : 0), total: sc.total + 1 }))
    if (vid !== card.vid) {
      // Missed words come back a few cards later.
      setQueue(q => {
        const next = [...q]
        next.splice(Math.min(idx + 4, next.length), 0, { ...card, id: `${card.id}r${idx}` })
        return next
      })
    }
  }

  // Swipe: up = next, right = easy (just go on), left = hard (comes back later).
  // Picture checks must be answered before they can be swiped away.
  const locked = card?.type === 'pick' && picked == null
  const requeue = () =>
    setQueue(q => {
      const next = [...q]
      next.splice(Math.min(idx + 4, next.length), 0, { ...card, id: `${card.id}h${idx}` })
      return next
    })
  const rate = dir => {
    if (!card || locked) return
    if (dir === 'hard' && !(card.type === 'pick' && picked !== card.vid)) requeue()
    advance()
  }
  // Back: return to the previous card. Answered checks are not re-opened.
  const back = () => {
    if (!card || locked || idx === 0 || queue[idx - 1].type === 'pick') return
    setPeek(null)
    setPicked(null)
    setIdx(i => i - 1)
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
          <button className="imm-next" onClick={onRestart}>↻</button>
        </div>
      </div>
    )
  }

  return (
    <div className="imm" ref={rootRef}>
      <div className="imm-progress" aria-hidden="true"><div className="imm-progress-bar" style={{ width: `${pct}%` }} /></div>

      <div
        className={`imm-card ${hint ? `imm-card--${hint}` : ''}`}
        key={card.id}
        style={tilt}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={onClickCapture}
        onDragStart={e => e.preventDefault()}
      >
        {hint && <div className={`imm-stamp imm-stamp--${hint}`} aria-hidden="true">{hint === 'easy' ? '✓' : '✗'}</div>}
        {card.type === 'meet' && (() => {
          const v = vocabById[card.vid]
          return (
            <>
              <div className="imm-image-wrap">
                <img className="imm-image" src={imgSrc(v)} alt="" draggable={false} />
              </div>
              <div className="imm-lemma greek">{head(v)}</div>
              <Sentence tokens={card.sentence} highlight={card.vid} />
              <button className="imm-next" onClick={advance} aria-label="Next">›</button>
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
            <button className="imm-next" onClick={advance} aria-label="Next">›</button>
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
                const state = picked == null ? '' : vid === card.vid ? 'imm-opt--right' : vid === picked ? 'imm-opt--wrong' : 'imm-opt--dim'
                return (
                  <button key={vid} className={`imm-opt ${card.kind === 'word' ? 'imm-opt--text greek' : ''} ${state}`} onClick={() => choose(vid)}>
                    {card.kind === 'word' ? head(vocabById[vid]) : <img src={imgSrc(vocabById[vid])} alt="" draggable={false} />}
                  </button>
                )
              })}
            </div>
            <div className={`imm-mark ${picked != null && picked !== card.vid ? 'imm-mark--wrong' : ''}`} aria-hidden="true">
              {picked != null && (picked === card.vid ? '✓' : '✗')}
            </div>
            {picked != null && <button className="imm-next" onClick={advance} aria-label="Next">›</button>}
          </>
        )}

        {idx === 0 && <div className="imm-hint" aria-hidden="true">‹ ✗ &nbsp;·&nbsp; ↑ &nbsp;·&nbsp; ✓ ›</div>}
      </div>
    </div>
  )
}
