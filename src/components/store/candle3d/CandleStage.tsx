'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Flame, Wind } from 'lucide-react'
import clsx from 'clsx'
import CandleArt from '../CandleArt'
import { formatPKR } from '@/lib/pricing'
import type { CandleScene } from './scene'

export type StageCandle = {
  slug: string
  name: string
  tagline: string
  notes: { top: string; middle: string; base: string }
  price: number
  hasSizes: boolean
  wax: string
  vessel: string
}

type Saver = Navigator & { connection?: { saveData?: boolean } }

/** Rests on each scent, then turns quickly to the next */
const settle = (steps: number) => {
  const whole = Math.floor(steps)
  const t = Math.min(Math.max((steps - whole - 0.25) / 0.5, 0), 1)
  return whole + t * t * (3 - 2 * t)
}

/**
 * A candle in 3D that turns through the scents as the page scrolls. The
 * section holds still on screen (see .stage-track) while the visitor scrolls
 * past one scent after another. Until the 3D loads, and where it is not
 * available or the visitor saves data, the drawn candle stands in. With
 * reduced motion nothing is pinned and the scent buttons do the switching.
 */
export default function CandleStage({ candles }: { candles: StageCandle[] }) {
  const [index, setIndex] = useState(0)
  const [lit, setLit] = useState(true)
  const [ready, setReady] = useState(false)
  const track = useRef<HTMLElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<CandleScene | null>(null)
  // What the visitor chose while the 3D candle was still loading
  const chosen = useRef({ index, lit })
  chosen.current = { index, lit }

  const candle = candles[index]
  const last = candles.length - 1

  /** How many pixels the section stays pinned for. 0 when it scrolls like any other. */
  const pinnedFor = () => {
    const el = track.current
    if (!el) return 0
    const length = el.offsetHeight - (el.firstElementChild as HTMLElement).offsetHeight
    return length > 50 ? length : 0
  }

  // The scroll position decides the scent and how far the candle has turned
  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const length = pinnedFor()
      if (!track.current || !length) return scene.current?.setArrival(1)
      const { top } = track.current.getBoundingClientRect()
      const steps = Math.min(Math.max(-top / length, 0), 1) * last
      const position = settle(steps)
      scene.current?.setPosition(position)
      scene.current?.setArrival(Math.min(Math.max(1 - top / window.innerHeight, 0), 1))
      setIndex(Math.round(position))
    }
    const onScroll = () => {
      frame ||= requestAnimationFrame(read)
    }
    read()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
    // Runs again once the 3D candle is ready, to put it where the page is
  }, [last, ready])

  useEffect(() => {
    const el = box.current
    if (!el || (navigator as Saver).connection?.saveData) return
    let gone = false
    let onScreen = false
    let started = false

    const start = async () => {
      try {
        const { createCandleScene } = await import('./scene')
        if (gone || !canvas.current) return
        const made = await createCandleScene(canvas.current, candles, {
          still: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          onTap: () => setLit(l => !l),
        })
        if (gone) return made.dispose()
        scene.current = made
        made.setLit(chosen.current.lit)
        made.setPosition(chosen.current.index)
        made.setActive(onScreen)
        setReady(true)
      } catch {
        // No WebGL: the drawn candle stays
      }
    }

    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || started) return
        started = true
        near.disconnect()
        start()
      },
      { rootMargin: '500px 0px' },
    )
    const visible = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      scene.current?.setActive(onScreen)
    })
    near.observe(el)
    visible.observe(el)
    return () => {
      gone = true
      near.disconnect()
      visible.disconnect()
      scene.current?.dispose()
      scene.current = null
    }
    // Runs once: later choices go to the scene from the handlers below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => scene.current?.setLit(lit), [lit])

  // On phones the buttons sit in a sideways row. Keep the current one in view.
  useEffect(() => {
    const button = row.current?.children[index] as HTMLElement | undefined
    if (!row.current || !button) return
    const middle = button.offsetLeft - row.current.offsetLeft - (row.current.clientWidth - button.offsetWidth) / 2
    row.current.scrollTo({ left: middle, behavior: 'smooth' })
  }, [index])

  const choose = (i: number) => {
    setLit(true)
    const length = pinnedFor()
    if (length && track.current) {
      // Scrolling there keeps the page and the candle in step
      const start = track.current.getBoundingClientRect().top + window.scrollY
      window.scrollTo({ top: start + (length * i) / last })
      return
    }
    setIndex(i)
    scene.current?.setPosition(i)
  }

  return (
    <section
      ref={track}
      aria-labelledby="stage-title"
      className="stage-track relative mt-20 bg-soot text-ivory lg:mt-28"
      style={{ '--steps': last } as React.CSSProperties}
    >
      <div className="stage-pin overflow-hidden">
        {/* The room dims when the candle is blown out */}
        <div
          aria-hidden
          className={clsx(
            'pointer-events-none absolute left-1/2 top-0 h-[36rem] w-[60rem] -translate-x-1/2 transition-opacity duration-1000 lg:left-[72%] lg:top-1/2 lg:h-[56rem] lg:w-[64rem] lg:-translate-y-1/2',
            lit ? 'opacity-100' : 'opacity-0',
          )}
          style={{ background: 'radial-gradient(closest-side, rgba(200,118,44,0.42), rgba(30,20,16,0) 100%)' }}
        />

        <div className="page relative flex h-full flex-col pb-6 pt-20 lg:grid lg:grid-cols-[1fr_1.05fr] lg:content-center lg:items-center lg:gap-x-12 lg:pb-8">
          <h2 id="stage-title" className="max-w-lg text-[1.75rem] sm:text-4xl lg:self-end lg:text-6xl">
            Light one before you choose
          </h2>

          <div className="relative flex min-h-0 flex-1 flex-col lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <div
              ref={box}
              className="relative mx-auto min-h-[13rem] w-full max-w-[36rem] flex-1 lg:h-[min(38rem,72svh)] lg:flex-none"
            >
              <CandleArt
                shape="jar"
                wax={candle.wax}
                vessel={candle.vessel}
                label={candle.name}
                lit={lit}
                className={clsx(
                  'absolute inset-0 m-auto h-3/4 w-auto transition-opacity duration-700',
                  ready && 'opacity-0',
                )}
              />
              <canvas
                ref={canvas}
                aria-hidden
                // Sideways drags turn the candle, up and down still scrolls the page
                className={clsx(
                  'stage-fade absolute inset-0 h-full w-full cursor-grab touch-pan-y transition-opacity duration-700 active:cursor-grabbing',
                  ready ? 'opacity-100' : 'pointer-events-none opacity-0',
                )}
              />
            </div>
            <div className="flex justify-center">
              <button type="button" onClick={() => setLit(l => !l)} className="btn-ghost-light min-h-11 px-5">
                {lit ? <Wind size={17} aria-hidden /> : <Flame size={17} aria-hidden />}
                {lit ? 'Blow it out' : 'Light it'}
              </button>
            </div>
          </div>

          <div className="mt-4 lg:mt-8 lg:self-start">
            <fieldset>
              <legend className="sr-only">Choose a scent</legend>
              <div
                ref={row}
                className="no-scroll -mx-5 flex gap-2 overflow-x-auto px-5 py-1 sm:mx-0 sm:flex-wrap sm:px-0"
              >
                {candles.map((c, i) => (
                  <label
                    key={c.slug}
                    className={clsx(
                      'flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-full border py-1 pl-2.5 pr-4 text-[0.95rem] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ember',
                      i === index ? 'border-ember text-ivory' : 'border-wax/25 text-wax/80 hover:border-wax/60',
                    )}
                  >
                    <input
                      type="radio"
                      name="stage-candle"
                      className="sr-only"
                      checked={i === index}
                      onChange={() => choose(i)}
                    />
                    <span
                      aria-hidden
                      className="h-6 w-6 rounded-full border border-wax/30"
                      style={{ backgroundColor: c.wax }}
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            </fieldset>

            <div key={candle.slug} className="fade-up mt-4 max-w-lg lg:mt-7">
              <p className="min-h-[2lh] font-display text-xl italic leading-snug lg:text-3xl">{candle.tagline}</p>
              <dl className="stage-notes mt-4 grid grid-cols-3 gap-4 border-t border-wax/20 pt-4 lg:mt-6 lg:pt-5">
                {(
                  [
                    ['First', candle.notes.top],
                    ['Heart', candle.notes.middle],
                    ['Lasting', candle.notes.base],
                  ] as const
                ).map(([stage, note]) => (
                  <div key={stage}>
                    <dt className="text-sm text-wax/70">{stage}</dt>
                    <dd className="mt-1 min-h-[2lh] text-[0.95rem] leading-snug">{note}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 lg:mt-7">
                <Link href={`/products/${candle.slug}`} className="btn-light">
                  View {candle.name}
                </Link>
                <p>
                  {candle.hasSizes && <span className="text-wax/75">From </span>}
                  {formatPKR(candle.price)}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
