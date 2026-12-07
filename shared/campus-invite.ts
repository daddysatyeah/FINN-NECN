export const campusInviteTitle = 'FINN · NECN Lost & Found'
export const campusInviteText = 'Report a lost item or help return a found item at NECN.'
export const campusInviteApi = '/api/public/campus-invite'

export type CampusInvite = { kind: 'public' | 'local'; url: string } | { kind: 'unavailable' }

export function campusInvite(origin: URL): CampusInvite {
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return { kind: 'unavailable' }
  const { hostname, protocol } = origin
  if (['127.0.0.1', 'localhost', '[::1]'].includes(hostname) && ['http:', 'https:'].includes(protocol)) {
    return { kind: 'local', url: origin.href }
  }
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(hostname)
  if (protocol !== 'https:' || !domain || /\.(?:local|localhost|internal|invalid|test|example|arpa)$/i.test(hostname)) {
    return { kind: 'unavailable' }
  }
  return { kind: 'public', url: origin.href }
}
