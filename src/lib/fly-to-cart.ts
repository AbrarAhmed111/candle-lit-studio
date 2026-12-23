/**
 * Sends a small copy of the product photo in an arc to the cart button, so
 * the customer sees where the candle went. Decoration only: it does nothing
 * with reduced motion, or when the photo or the cart button is off screen.
 */
export function flyToCart(photo: HTMLImageElement | null | undefined) {
  const cart = document.querySelector('[data-cart-button]')
  if (!photo || !cart || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const from = photo.getBoundingClientRect()
  const to = cart.getBoundingClientRect()
  if (!from.width || !to.width || from.bottom < 0 || from.top > window.innerHeight) return

  const width = Math.min(from.width, 150)
  const height = width * 1.25
  const startX = from.left + from.width / 2 - width / 2
  // A tall photo may be mostly scrolled away: start from the part in view
  const top = Math.max(from.top, 0)
  const startY = (top + Math.min(from.bottom, window.innerHeight)) / 2 - height / 2
  const x = to.left + to.width / 2 - (startX + width / 2)
  const y = to.top + to.height / 2 - (startY + height / 2)

  // Two layers with different easing bend the straight line into an arc
  const track = document.createElement('div')
  track.setAttribute('aria-hidden', 'true')
  track.style.cssText = `position:fixed;left:${startX}px;top:${startY}px;width:${width}px;height:${height}px;z-index:55;pointer-events:none;perspective:700px`
  const card = document.createElement('img')
  card.src = photo.currentSrc || photo.src
  card.alt = ''
  card.style.cssText =
    'width:100%;height:100%;object-fit:cover;border-radius:999px 999px 4px 4px;box-shadow:0 24px 40px -18px rgba(46,31,23,.6)'
  track.append(card)
  document.body.append(track)

  const timing = { duration: 780, fill: 'forwards' } as const
  track.animate([{ transform: 'none' }, { transform: `translateX(${x}px)` }], { ...timing, easing: 'ease-in' })
  const flight = card.animate(
    [
      { transform: 'none', opacity: 1 },
      { opacity: 1, offset: 0.8 },
      { transform: `translateY(${y}px) rotateY(320deg) rotateZ(12deg) scale(.12)`, opacity: 0.2 },
    ],
    { ...timing, easing: 'cubic-bezier(.3,.1,.3,1)' },
  )
  const land = () => track.remove()
  flight.onfinish = () => {
    land()
    cart.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], {
      duration: 320,
      easing: 'ease-out',
    })
  }
  flight.oncancel = land
}
