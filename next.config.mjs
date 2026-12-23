/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  images: {
    // This allows Next.js to serve images from the local 'public' folder
    // You can also specify external domains if needed
    // domains: ['your-external-domain.com'],
    unoptimized: false, // Set to true if you want to skip image optimization
  },
  // Nothing here needs to be framed by another site or to use the camera, microphone or location
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
  // Checkout and online payment are retired: orders are placed on WhatsApp.
  // Old links (bookmarks, emails) land on the cart or the order tracker instead.
  async redirects() {
    return [
      { source: '/checkout/:path*', destination: '/cart', permanent: false },
      { source: '/order/:number/pay', destination: '/track-order?order=:number', permanent: false },
      { source: '/order/:number', destination: '/track-order?order=:number', permanent: false },
      { source: '/admin/payments', destination: '/admin/orders', permanent: false },
    ]
  },
}

export default nextConfig
