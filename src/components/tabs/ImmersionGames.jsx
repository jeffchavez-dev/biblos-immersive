import { useEffect, useRef, useState } from 'react'
import './ImmersionGames.css'

const head = v => v.greek.split(',')[0].trim()
const src = v => `/vocab-images/${v.image}`

// A brief red shake on a wrong pairing, cleared automatically.
function useShake(ms) {
  const [wrong, setWrong] = useState([])
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const shake = keys => {
    setWrong(keys)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setWrong([]), ms)
  }
  return [wrong, shake]
}

// Report completion once, when `complete` first becomes true.
function useSolved(complete, solved, onSolved) {
  useEffect(() => {
    if (complete && !solved) onSolved()
  }, [complete, solved, onSolved])
}

export function MatchPairs({ card, vocabById, solved, onSolved }) {
  const [done, setDone] = useState([])
  const [sel, setSel] = useState(null) // { side, vid }
  const [wrong, shake] = useShake(500)
  useSolved(done.length === card.words.length, solved, onSolved)

  const pick = (side, vid) => {
    if (!sel || sel.side === side) return setSel({ side, vid })
    if (sel.vid === vid) setDone(d => [...d, vid])
    else shake([`${sel.side}${sel.vid}`, `${side}${vid}`])
    setSel(null)
  }
  const tile = (side, vid) => {
    const isDone = solved || done.includes(vid)
    const v = vocabById[vid]
    return (
      <button
        key={side + vid}
        className={`gm-tile ${isDone ? 'gm-tile--done' : ''} ${sel?.side === side && sel.vid === vid ? 'gm-tile--sel' : ''} ${wrong.includes(side + vid) ? 'gm-tile--wrong' : ''}`}
        disabled={isDone}
        onClick={() => pick(side, vid)}
        data-vid={vid}
        data-side={side}
      >
        {side === 'w' ? <span className="greek">{head(v)}</span> : <img src={src(v)} alt="" draggable={false} />}
      </button>
    )
  }
  return (
    <div className="gm-match">
      <div className="gm-col">{card.words.map(vid => tile('w', vid))}</div>
      <div className="gm-col">{card.pictures.map(vid => tile('p', vid))}</div>
    </div>
  )
}

export function Memory({ card, vocabById, solved, onSolved }) {
  const [done, setDone] = useState([])
  const [open, setOpen] = useState([]) // indexes of the face-up, unmatched tiles
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  useSolved(done.length === card.tiles.length / 2, solved, onSolved)

  const flip = i => {
    if (open.length === 2 || open.includes(i)) return
    const next = [...open, i]
    setOpen(next)
    if (next.length < 2) return
    const [a, b] = next.map(n => card.tiles[n])
    const match = a.vid === b.vid
    timer.current = setTimeout(() => {
      if (match) setDone(d => [...d, a.vid])
      setOpen([])
    }, match ? 450 : 1100)
  }
  return (
    <div className="gm-memory">
      {card.tiles.map((t, i) => {
        const isDone = solved || done.includes(t.vid)
        const up = isDone || open.includes(i)
        const v = vocabById[t.vid]
        return (
          <button
            key={i}
            className={`gm-tile ${isDone ? 'gm-tile--done' : ''} ${up ? '' : 'gm-tile--down'}`}
            disabled={isDone}
            onClick={() => flip(i)}
            aria-label={up ? head(v) : 'Hidden tile'}
            data-vid={t.vid}
            data-face={t.face}
          >
            {!up ? <span className="gm-back greek">β</span>
              : t.face === 'word' ? <span className="greek">{head(v)}</span>
              : <img src={src(v)} alt="" draggable={false} />}
          </button>
        )
      })}
    </div>
  )
}

export function MatchHalves({ card, solved, onSolved }) {
  const [done, setDone] = useState([])
  const [sel, setSel] = useState(null) // { side, i }
  const [wrong, shake] = useShake(500)
  useSolved(done.length === card.pairs.length, solved, onSolved)

  const pick = (side, i) => {
    if (!sel || sel.side === side) return setSel({ side, i })
    if (sel.i === i) setDone(d => [...d, i])
    else shake([sel.side + sel.i, side + i])
    setSel(null)
  }
  const cls = (side, i) =>
    `gm-half gm-half--${side} greek ${sel?.side === side && sel.i === i ? 'gm-half--sel' : ''} ${wrong.includes(side + i) ? 'gm-half--wrong' : ''}`
  const isDone = i => solved || done.includes(i)
  const loose = card.order.filter(i => !isDone(i))
  return (
    <div className="gm-halves">
      {card.pairs.map((p, i) => (
        <div className={`gm-row ${isDone(i) ? 'gm-row--done' : ''}`} key={i}>
          <button className={cls('l', i)} disabled={isDone(i)} onClick={() => pick('l', i)} data-i={i} data-side="l">{p.left}</button>
          <span className="gm-slot greek">{isDone(i) ? p.right : ''}</span>
        </div>
      ))}
      <div className="gm-loose">
        {loose.map(i => (
          <button key={i} className={cls('r', i)} onClick={() => pick('r', i)} data-i={i} data-side="r">{card.pairs[i].right}</button>
        ))}
      </div>
    </div>
  )
}

// Cells on the straight line from a to b, or null if they are not in a straight line.
function line(a, b) {
  const dr = b.r - a.r
  const dc = b.c - a.c
  if (dr && dc && Math.abs(dr) !== Math.abs(dc)) return null
  const n = Math.max(Math.abs(dr), Math.abs(dc))
  return Array.from({ length: n + 1 }, (_, i) => ({ r: a.r + Math.sign(dr) * i, c: a.c + Math.sign(dc) * i }))
}

// Every placement of a word in the grid (used to re-show a solved board).
function locate(grid, letters) {
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid.length; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1]]) {
        const cells = [...letters].map((_, i) => ({ r: r + dr * i, c: c + dc * i }))
        if (cells.every(({ r, c }, i) => grid[r]?.[c] === letters[i])) return cells
      }
    }
  }
  return []
}

export function WordSearch({ card, vocabById, solved, onSolved }) {
  const [found, setFound] = useState([]) // { vid, cells }
  const [start, setStart] = useState(null)
  const [hover, setHover] = useState(null)
  const dragging = useRef(false)
  useSolved(found.length === card.list.length, solved, onSolved)

  const shown = solved ? card.list.map(w => ({ vid: w.vid, cells: locate(card.grid, w.letters) })) : found
  const marked = new Set(shown.flatMap(f => f.cells.map(x => `${x.r},${x.c}`)))
  const trail = new Set((start && hover ? line(start, hover) || [] : start ? [start] : []).map(x => `${x.r},${x.c}`))

  const cellAt = e => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-r]')
    return el ? { r: Number(el.dataset.r), c: Number(el.dataset.c) } : null
  }
  const attempt = (a, b) => {
    const cells = line(a, b)
    if (!cells) return false
    const text = cells.map(x => card.grid[x.r][x.c]).join('')
    const back = [...text].reverse().join('')
    const hit = card.list.find(w => (w.letters === text || w.letters === back) && !found.some(f => f.vid === w.vid))
    if (hit) setFound(f => [...f, { vid: hit.vid, cells }])
    return !!hit
  }
  // Drag across a word, or tap its first letter and then its last.
  const down = e => {
    e.stopPropagation() // a drag on the grid is not a card swipe
    if (solved) return
    const cell = cellAt(e)
    if (!cell) return
    if (start && (start.r !== cell.r || start.c !== cell.c)) {
      attempt(start, cell)
      setStart(null)
      setHover(null)
      return
    }
    dragging.current = true
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointer already released */ }
    setStart(cell)
    setHover(cell)
  }
  const move = e => {
    if (!dragging.current) return
    const cell = cellAt(e)
    if (cell) setHover(cell)
  }
  const up = e => {
    if (!dragging.current) return
    dragging.current = false
    const cell = cellAt(e) || hover
    if (start && cell && (cell.r !== start.r || cell.c !== start.c)) {
      attempt(start, cell)
      setStart(null)
      setHover(null)
    } // otherwise it was a tap: keep the first letter selected
  }
  return (
    <div className="gm-search">
      <div
        className="gm-grid"
        style={{ '--n': card.grid.length }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {card.grid.flatMap((row, r) =>
          row.map((ch, c) => (
            <span
              key={`${r},${c}`}
              data-r={r}
              data-c={c}
              className={`gm-cell greek ${marked.has(`${r},${c}`) ? 'gm-cell--found' : ''} ${trail.has(`${r},${c}`) ? 'gm-cell--trail' : ''}`}
            >
              {ch}
            </span>
          ))
        )}
      </div>
      <div className="gm-words">
        {card.list.map(w => (
          <span key={w.vid} className={`gm-word greek ${shown.some(f => f.vid === w.vid) ? 'gm-word--found' : ''}`}>
            {head(vocabById[w.vid])}
          </span>
        ))}
      </div>
    </div>
  )
}
