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

function buildSentences(paragraphs, forms) {
  const sentences = []
  for (const p of paragraphs) {
    let cur = []
    for (const w of p.words) {
      cur.push({ text: w.greek, vid: forms[strip(w.greek)] ?? null })
      if (/[.·;]»?$/.test(w.greek)) {
        sentences.push(cur)
        cur = []
      }
    }
    if (cur.length) sentences.push(cur)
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
  let pending = 0
  let n = 0
  const id = () => `c${n++}`
  for (const s of sentences) {
    const fresh = []
    for (const t of s) {
      if (t.vid && vocabById[t.vid]?.image && !known.includes(t.vid) && !fresh.includes(t.vid)) fresh.push(t.vid)
    }
    for (const vid of fresh) {
      deck.push({ id: id(), type: 'meet', vid, sentence: s })
      known.push(vid)
      pending++
    }
    deck.push({ id: id(), type: 'read', sentence: s })
    if (pending >= 2 && known.length >= 3) {
      deck.push({ id: id(), type: 'pick', vid: known[known.length - 1] })
      pending = 0
    }
  }
  for (const vid of shuffle(known)) deck.push({ id: id(), type: 'pick', vid, final: true })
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
    const sentences = buildSentences(partParagraphs(story, immersion.part), immersion.forms)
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

  const card = queue[idx]
  const done = idx >= queue.length

  const options = useMemo(() => {
    if (!card || card.type !== 'pick') return []
    const others = shuffle(built.known.filter(v => v !== card.vid)).slice(0, 2)
    return shuffle([card.vid, ...others])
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
  const [drag, setDrag] = useState(null)
  const start = useRef(null)
  const onDown = e => {
    if (locked || e.target.closest('button')) return
    start.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onMove = e => {
    if (!start.current) return
    setDrag({ dx: e.clientX - start.current.x, dy: Math.min(0, e.clientY - start.current.y) })
  }
  const onUp = () => {
    if (!start.current) return
    const { dx = 0, dy = 0 } = drag || {}
    start.current = null
    setDrag(null)
    if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy)) rate(dx > 0 ? 'easy' : 'hard')
    else if (dy < -90) rate('easy')
  }
  const rateRef = useRef(rate)
  rateRef.current = rate
  useEffect(() => {
    const onKey = e => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') rateRef.current('easy')
      else if (e.key === 'ArrowLeft') rateRef.current('hard')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const tilt = drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px) rotate(${drag.dx / 25}deg)`, transition: 'none', animation: 'none' } : undefined
  const hint = drag && Math.abs(drag.dx) > 50 ? (drag.dx > 0 ? 'easy' : 'hard') : null

  const pct = Math.round((Math.min(idx, queue.length) / queue.length) * 100)

  if (done) {
    return (
      <div className="imm">
        <div className="imm-card imm-card--end">
          <div className="imm-end-mark greek">Τέλος</div>
          <button className="imm-next" onClick={onRestart}>↻</button>
        </div>
      </div>
    )
  }

  return (
    <div className="imm">
      <div className="imm-progress" aria-hidden="true"><div className="imm-progress-bar" style={{ width: `${pct}%` }} /></div>

      <div
        className={`imm-card ${hint ? `imm-card--${hint}` : ''}`}
        key={card.id}
        style={tilt}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {hint && <div className={`imm-stamp imm-stamp--${hint}`} aria-hidden="true">{hint === 'easy' ? '✓' : '✗'}</div>}
        {card.type === 'meet' && (() => {
          const v = vocabById[card.vid]
          return (
            <>
              <div className="imm-image-wrap">
                <img className="imm-image" src={imgSrc(v)} alt="" />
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
                  <img className="imm-peek-img" src={imgSrc(vocabById[peek])} alt="" />
                  <span className="imm-peek-word greek">{head(vocabById[peek])}</span>
                </>
              )}
            </div>
            <button className="imm-next" onClick={advance} aria-label="Next">›</button>
          </>
        )}

        {card.type === 'pick' && (
          <>
            <div className="imm-lemma imm-lemma--prompt greek">{head(vocabById[card.vid])}</div>
            <div className="imm-options">
              {options.map(vid => {
                const state = picked == null ? '' : vid === card.vid ? 'imm-opt--right' : vid === picked ? 'imm-opt--wrong' : 'imm-opt--dim'
                return (
                  <button key={vid} className={`imm-opt ${state}`} onClick={() => choose(vid)}>
                    <img src={imgSrc(vocabById[vid])} alt="" />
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
      </div>
    </div>
  )
}
