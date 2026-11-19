import Image from 'next/image'
import clsx from 'clsx'
import logo from '../../../public/brand/easypaisa.png'

/**
 * The official Easypaisa logo (public/brand/easypaisa.png, from
 * easypaisa.com.pk via Wikimedia Commons). Its proportions are fixed: set the
 * height only. It is dark on transparent, so on dark backgrounds pass `chip`
 * to put it on a white tile with clear space around it.
 */
export default function EasypaisaLogo({
  height = 20,
  chip = false,
  className,
  decorative = false,
}: {
  /** Height in pixels. The width follows the logo's own proportions. */
  height?: number
  chip?: boolean
  className?: string
  /** True when "Easypaisa" is already written next to it */
  decorative?: boolean
}) {
  const width = Math.round((height * logo.width) / logo.height)
  const img = (
    <Image
      src={logo}
      alt={decorative ? '' : 'Easypaisa'}
      width={width}
      height={height}
      sizes={`${width}px`}
      className={clsx('shrink-0 select-none', !chip && className)}
      style={{ width, height }}
    />
  )
  if (!chip) return img
  return (
    <span
      className={clsx('inline-flex shrink-0 items-center rounded-md bg-white', className)}
      style={{ padding: `${Math.round(height * 0.35)}px ${Math.round(height * 0.5)}px` }}
    >
      {img}
    </span>
  )
}
