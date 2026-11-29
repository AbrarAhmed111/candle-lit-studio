'use client'

import { Provider } from 'react-redux'
import { ReactNode, useEffect } from 'react'
import store from './store'
import { hydrateCart } from './cart/CartSlice'
import { hydrateWishlist } from './wishlist/WishlistSlice'
import { isSupabaseConfigured } from '@/lib/supabase/config'

type ProvidersProps = {
  children: ReactNode
}

const CART_KEY = 'cls_cart'
const WISHLIST_KEY = 'cls_wishlist'

const read = (key: string) => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/** Live mode: joins the wishlist to the account */
async function syncWithAccount() {
  const { setWishlisted, syncWishlist } = await import('@/lib/actions/account')
  const { wishlist } = store.getState()

  const synced = await syncWishlist(wishlist.ids)
  if (!synced.ok || synced.data === null) return
  store.dispatch(hydrateWishlist(synced.data))

  // Later hearts and un-hearts go straight to the account
  let last = store.getState().wishlist.ids
  store.subscribe(() => {
    const ids = store.getState().wishlist.ids
    if (ids === last) return
    ids.filter(id => !last.includes(id)).forEach(id => setWishlisted(id, true))
    last.filter(id => !ids.includes(id)).forEach(id => setWishlisted(id, false))
    last = ids
  })
}

const Providers = ({ children }: ProvidersProps) => {
  // Guests keep their cart and wishlist between visits in localStorage
  useEffect(() => {
    store.dispatch(hydrateCart(read(CART_KEY)))
    store.dispatch(hydrateWishlist(read(WISHLIST_KEY)))

    const unsubscribe = store.subscribe(() => {
      const { cart, wishlist } = store.getState()
      try {
        window.localStorage.setItem(CART_KEY, JSON.stringify({ items: cart.items, couponCode: cart.couponCode }))
        window.localStorage.setItem(WISHLIST_KEY, JSON.stringify(wishlist.ids))
      } catch {
        // storage unavailable: the cart still works for this visit
      }
    })

    if (isSupabaseConfigured) syncWithAccount().catch(() => {})
    return unsubscribe
  }, [])

  return <Provider store={store}>{children}</Provider>
}

export default Providers
