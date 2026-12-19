import { formatUsdc } from '@/onchain-money'

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

export function shortHash(hash: string): string {
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`
}

/** USDC amount with at least two fraction digits, exact otherwise. */
export function fmtUsdc(raw: bigint): string {
  const exact = formatUsdc(raw)
  const [whole, fraction = ''] = exact.split('.')
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${withCommas}.${fraction.padEnd(2, '0')}`
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
})

export function fmtDateTime(unixSeconds: bigint | number): string {
  return DATE_FORMAT.format(new Date(Number(unixSeconds) * 1000))
}

/** "in 2d 3h" or "4h 10m ago". */
export function fmtRelative(targetSeconds: bigint | number, nowSeconds: number): string {
  const delta = Number(targetSeconds) - nowSeconds
  const abs = Math.abs(delta)
  const days = Math.floor(abs / 86400)
  const hours = Math.floor((abs % 86400) / 3600)
  const minutes = Math.floor((abs % 3600) / 60)
  let text: string
  if (days > 0) text = `${days}d ${hours}h`
  else if (hours > 0) text = `${hours}h ${minutes}m`
  else if (minutes > 0) text = `${minutes}m`
  else text = 'less than a minute'
  return delta >= 0 ? `in ${text}` : `${text} ago`
}

/** Value for a datetime-local input, in the browser's local zone. */
export function toLocalInputValue(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/** Only http(s) links are rendered as clickable. Everything else is shown as plain text. */
export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}
