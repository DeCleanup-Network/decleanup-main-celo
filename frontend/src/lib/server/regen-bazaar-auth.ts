import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'

const MIN_SECRET_LENGTH = 32

/**
 * `Authorization: Bearer <REGEN_BAZAAR_USES_SECRET>`.
 * With no secret configured, or one too short to be safe, nobody is authorized.
 */
export function isRegenBazaarRequest(request: Request): boolean {
  const secret = process.env.REGEN_BAZAAR_USES_SECRET?.trim() ?? ''
  if (secret.length < MIN_SECRET_LENGTH) return false
  const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')
  if (!match) return false
  // Equal-length digests: the comparison time says nothing about the secret or its length.
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(match[1]), digest(secret))
}
