import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Provider } from 'react-redux'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { products } from '@/data/products'
import { campaign } from '@/data/store'
import store from '@/store/store'

vi.mock('@/lib/catalog/server', () => ({ loadCatalog: async () => null }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  useRouter: () => ({ push: () => {} }),
}))

const savedProducts = [...products]
const savedCampaign = { ...campaign }

afterEach(() => {
  products.splice(0, products.length, ...savedProducts)
  Object.assign(campaign, savedCampaign)
})

const html = async (page: Promise<React.ReactElement>) =>
  renderToStaticMarkup(createElement(Provider, { store } as React.ComponentProps<typeof Provider>, await page))

const home = async () => html((await import('@/app/(store)/page')).default())
const about = async () => html((await import('@/app/(store)/about/page')).default())
const productPage = async (slug: string) =>
  html((await import('@/app/(store)/products/[slug]/page')).default({ params: Promise.resolve({ slug }) }))

describe('storefront pages with whatever the owner has saved', () => {
  it('leaves the sale out of the homepage when no sale is running', async () => {
    expect(await home()).toContain('Shop the sale')
    Object.assign(campaign, { name: '', description: '', endsAt: '' })
    const page = await home()
    expect(page).not.toContain('Shop the sale')
    expect(page).not.toContain('Invalid Date')
  })

  it('opens the homepage and about page when the featured candles are gone', async () => {
    const featured = ['the-evening-trio', 'desi-gulab', 'oud-majlis', 'chai-and-cardamom', 'kinnow-grove']
    products.splice(0, products.length, ...savedProducts.filter(p => !featured.includes(p.slug)))
    expect(await home()).toContain('Find your scent')
    expect(await about()).toContain('How it began')

    products.splice(0, products.length)
    expect(await home()).toContain('Find your scent')
    expect(await about()).toContain('How it began')
  })

  it('shows a new candle that has no photos and no reviews', async () => {
    const description = 'Soft </script><script>alert(1)</script> rose'
    products.push({ ...savedProducts[0], id: 'new', slug: 'new', images: [], rating: 0, reviewCount: 0, description })
    const page = await productPage('new')
    expect(page).toContain('Photos coming soon')
    expect(page).toContain('No reviews yet')
    expect(page).not.toContain('photo-undefined')
    expect(page).not.toContain('aggregateRating')
    // Saved text cannot break out of the structured data
    expect(page).not.toContain('<script>alert(1)')
    expect(await productPage(savedProducts[0].slug)).toContain('aggregateRating')
  })
})
