import { NextResponse, type NextRequest } from 'next/server'
import { unsubscribe } from '@/lib/unsubscribe'

// Gmail, Yahoo and others post here when someone presses their own
// Unsubscribe button (the List-Unsubscribe header, RFC 8058).
export async function POST(request: NextRequest) {
  try {
    const found = await unsubscribe(request.nextUrl.searchParams.get('token'))
    return NextResponse.json({ ok: found }, { status: found ? 200 : 404 })
  } catch (error) {
    console.error('[unsubscribe]', error)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
